import { DurableObject } from "cloudflare:workers";

// Holds each day's scan count. Durable Object storage calls are serialized, so two scans arriving
// at once cannot both slip under the limit.
export class ScanCounter extends DurableObject {
  async reserve(day: string, limit: number): Promise<{ allowed: boolean; used: number }> {
    const key = `scans:${day}`;
    const used = (await this.ctx.storage.get<number>(key)) ?? 0;
    if (used >= limit) return { allowed: false, used };
    await this.ctx.storage.put(key, used + 1);
    return { allowed: true, used: used + 1 };
  }

  // One shared copy of the gold and silver prices for the whole site, refreshed at most every maxAgeMs,
  // so every browser and the iPhone app see the same numbers at the same time.
  async spotPrices(maxAgeMs: number): Promise<SpotPrices> {
    const cached = await this.ctx.storage.get<{ data: SpotPrices; fetchedAt: number }>("spot");
    if (cached && Date.now() - cached.fetchedAt < maxAgeMs) return cached.data;
    try {
      const data = await fetchSpotPrices();
      await this.ctx.storage.put("spot", { data, fetchedAt: Date.now() });
      return data;
    } catch (error) {
      if (cached) return cached.data; // source is down: keep showing the last good prices
      throw error;
    }
  }

  // Price history and 30-day open/high/low/close for gold and silver, from gold-api.com's keyed endpoints
  // (free tier: 10 requests an hour, shared). One refresh is 4 requests; refreshed at most every maxAgeMs.
  async marketHistory(apiKey: string, maxAgeMs: number): Promise<MarketHistory> {
    const cached = await this.ctx.storage.get<MarketHistory>("market-v2");
    const usable = (m?: MarketHistory) => !!m && m.gold.daily.length > 1 && m.silver.daily.length > 1;
    if (cached && usable(cached) && Date.now() - Date.parse(cached.fetched_at) < maxAgeMs) return cached;
    try {
      const data = await fetchMarketHistory(apiKey);
      if (!usable(data)) throw new Error("gold-api history came back empty");
      await this.ctx.storage.put("market-v2", data);
      return data;
    } catch (error) {
      if (usable(cached)) return cached!; // keep the last good copy if gold-api.com is down or over its limit
      throw error;
    }
  }

  // US dollar exchange rates from Frankfurter (European Central Bank rates, free, no key; the same source as
  // the owner's Convrt app). One shared copy for the site; refreshed at most every maxAgeMs.
  async fxRates(maxAgeMs: number): Promise<FxRates> {
    const cached = await this.ctx.storage.get<FxRates>("fx-v2");
    if (cached && Date.now() - Date.parse(cached.fetched_at) < maxAgeMs) return cached;
    try {
      const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=USD&symbols=${FX_CURRENCIES.join(",")}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`frankfurter ${res.status}`);
      const body = (await res.json()) as { date?: string; rates?: Record<string, number> };
      const rates: Record<string, number> = { USD: 1 };
      for (const c of FX_CURRENCIES) {
        const r = body.rates?.[c];
        if (typeof r !== "number" || r <= 0) throw new Error(`frankfurter missing ${c}`);
        rates[c] = r;
      }
      const data: FxRates = { base: "USD", rates, rate_date: body.date ?? null, fetched_at: new Date().toISOString(), source: "Frankfurter (European Central Bank)" };
      await this.ctx.storage.put("fx-v2", data);
      return data;
    } catch (error) {
      if (cached) return cached;
      throw error;
    }
  }

  // Give a scan back when the Anthropic call failed before Claude answered.
  async release(day: string): Promise<number> {
    const key = `scans:${day}`;
    const used = Math.max(0, ((await this.ctx.storage.get<number>(key)) ?? 0) - 1);
    await this.ctx.storage.put(key, used);
    return used;
  }
}

export interface SpotPrices {
  gold_usd_oz: number;
  silver_usd_oz: number;
  updated_at: string;
  source: string;
}

// Live gold and silver prices in US dollars per troy ounce from gold-api.com (free, no key).
async function fetchSpotPrices(): Promise<SpotPrices> {
  const [gold, silver] = await Promise.all(
    ["XAU", "XAG"].map(async (symbol) => {
      const res = await fetch(`https://api.gold-api.com/price/${symbol}`, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`${symbol} ${res.status}`);
      const data = (await res.json()) as { price?: number; updatedAt?: string };
      if (typeof data.price !== "number" || data.price <= 0) throw new Error(`${symbol} bad price`);
      return data as { price: number; updatedAt?: string };
    }),
  );
  return {
    gold_usd_oz: gold.price,
    silver_usd_oz: silver.price,
    updated_at: gold.updatedAt ?? new Date().toISOString(),
    source: "gold-api.com",
  };
}

export interface MetalHistory {
  daily: { day: string; price: number }[]; // daily average, oldest first, USD per troy ounce
  ohlc_30d: { open: number; high: number; low: number; close: number; change_percent: number } | null;
}

export interface MarketHistory {
  gold: MetalHistory;
  silver: MetalHistory;
  fetched_at: string;
  source: string;
}

const HISTORY_DAYS = 365;

async function goldApi(apiKey: string, path: string): Promise<unknown> {
  const res = await fetch(`https://api.gold-api.com${path}`, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`gold-api ${path.split("?")[0]} ${res.status}`);
  return res.json();
}

async function fetchMetal(apiKey: string, symbol: "XAU" | "XAG"): Promise<MetalHistory> {
  const end = Math.floor(Date.now() / 1000);
  const start = end - HISTORY_DAYS * 86_400;
  const monthAgo = end - 30 * 86_400;
  const [rows, ohlc] = await Promise.all([
    goldApi(apiKey, `/history?symbol=${symbol}&startTimestamp=${start}&endTimestamp=${end}&groupBy=day&aggregation=avg&orderBy=asc`),
    goldApi(apiKey, `/ohlc/${symbol}?startTimestamp=${monthAgo}&endTimestamp=${end}`),
  ]);
  // Log the shape (field names and types only, no prices) so format changes can be diagnosed.
  console.log(`gold-api ${symbol} shapes: history=${shape(rows)} ohlc=${shape(ohlc)}`);

  const list = Array.isArray(rows)
    ? rows
    : (Object.values((rows ?? {}) as Record<string, unknown>).find(Array.isArray) as unknown[] | undefined) ?? [];
  const daily = list
    .map((raw) => {
      const r = raw as Record<string, unknown>;
      const priceKey = Object.keys(r).find((k) => k.endsWith("_price") || k === "price");
      return { day: toDay(r.day ?? r.date ?? r.timestamp), price: Number(priceKey ? r[priceKey] : NaN) };
    })
    .filter((r) => r.day && Number.isFinite(r.price) && r.price > 0)
    .sort((a, b) => a.day.localeCompare(b.day));
  const o = (ohlc ?? {}) as Record<string, unknown>;
  const num = (v: unknown) => (v == null || v === "" ? NaN : Number(v));
  const ohlc_30d = [o.open, o.high, o.low, o.close].every((v) => Number.isFinite(num(v)))
    ? {
        open: num(o.open),
        high: num(o.high),
        low: num(o.low),
        close: num(o.close),
        change_percent: Number.isFinite(num(o.openCloseChangePercent))
          ? num(o.openCloseChangePercent)
          : ((num(o.close) - num(o.open)) / num(o.open)) * 100,
      }
    : null;
  return { daily, ohlc_30d };
}

async function fetchMarketHistory(apiKey: string): Promise<MarketHistory> {
  const [gold, silver] = await Promise.all([fetchMetal(apiKey, "XAU"), fetchMetal(apiKey, "XAG")]);
  return { gold, silver, fetched_at: new Date().toISOString(), source: "gold-api.com" };
}

// "2026-12-06", "2026-12-06 00:00:00", "2026-12-06T00:00:00Z" or a Unix timestamp -> "2026-12-06".
function toDay(v: unknown): string {
  if (typeof v === "number") return new Date(v * (v < 1e12 ? 1000 : 1)).toISOString().slice(0, 10);
  const s = String(v ?? "");
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const t = Date.parse(s);
  return Number.isNaN(t) ? "" : new Date(t).toISOString().slice(0, 10);
}

// Field names and value types of an API reply, for logs. No values.
function shape(v: unknown): string {
  if (Array.isArray(v)) return `array(${v.length})[${v.length ? shape(v[0]) : ""}]`;
  if (v && typeof v === "object") {
    return "{" + Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}:${Array.isArray(x) ? `array(${x.length})` : typeof x}`).join(",") + "}";
  }
  return typeof v;
}

// Currencies offered in Settings (owner, 2026-12-06). US dollars is the base.
export const FX_CURRENCIES = ["GBP", "JPY", "PHP", "MXN", "CAD"];

export interface FxRates {
  base: "USD";
  rates: Record<string, number>; // units of each currency per 1 US dollar
  rate_date: string | null;
  fetched_at: string;
  source: string;
}
