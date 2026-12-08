import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import SYSTEM_PROMPT from "../../prompts/system-prompt.md";
import { z } from "zod";
import { AnalyzeRequest, CoinAnalysis } from "./schema";
import { bmcWebhook } from "./bmc-webhook";
import {
  type User,
  APP_IDLE_MINUTES,
  WEB_IDLE_MINUTES,
  checkLogin,
  clearedCookie,
  createSession,
  deleteSession,
  deleteUserSessions,
  findUserByEmail,
  hashPassword,
  normalizeEmail,
  passwordProblem,
  sessionCookie,
  tokenFromRequest,
  userFromToken,
  validEmail,
} from "./auth";

export { ScanCounter } from "./scan-counter";

const MAX_BODY_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // per image, decoded
const MAX_OUTPUT_TOKENS = 8000; // measured scans used 686-981

type Ctx = { request: Request; env: Env; ctx: ExecutionContext; url: URL };

// The website's static files (public/) are served by Cloudflare before this code runs.
// Everything under /api/ and /health lands here.
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const c: Ctx = { request, env, ctx, url };
    const path = url.pathname;
    const method = request.method;

    try {
      if (path === "/health" && method === "GET") return json({ ok: true });
      if (!path.startsWith("/api/")) return json({ error: "not_found" }, 404);

      // Buy Me a Coffee calls this from its own servers, so it is checked by signature, not by origin.
      if (path === "/api/bmc-webhook" && method === "POST") return await bmcWebhook(request, env, ctx);

      // Cookie-authenticated writes must come from this site (blocks cross-site form posts).
      if (method !== "GET" && !sameOrigin(c)) return json({ error: "bad_origin" }, 403);

      if (path === "/api/register" && method === "POST") return await register(c);
      if (path === "/api/login" && method === "POST") return await login(c);
      if (path === "/api/logout" && method === "POST") return await logout(c);
      if (path === "/api/me" && method === "GET") return await me(c);
      if (path === "/api/account/delete" && method === "POST") return await deleteAccount(c);
      if (path === "/api/analyze" && method === "POST") return await analyze(c);
      if (path === "/api/refine" && method === "POST") return await refine(c);
      if (path === "/api/spot" && method === "GET") return await spot(c);
      if (path === "/api/market" && method === "GET") return await market(c);
      if (path === "/api/fx" && method === "GET") return await fx(c);
      if (path === "/api/admin/users" && method === "GET") return await adminList(c);
      const m = path.match(/^\/api\/admin\/users\/(\d+)\/(approve|reject|disable|reset-password|set-tier)$/);
      if (m && method === "POST") return await adminAction(c, Number(m[1]), m[2]);

      return json({ error: "not_found" }, 404);
    } catch (error) {
      console.error("unhandled", String(error));
      return json({ error: "server_error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

// ---------- accounts ----------

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function register({ request, env, ctx, url }: Ctx): Promise<Response> {
  const body = await readJson(request);
  const email = normalizeEmail(String(body?.email ?? ""));
  const password = String(body?.password ?? "");
  if (!validEmail(email)) return json({ error: "bad_email", message: "Enter a valid email address." }, 400);
  const problem = passwordProblem(password);
  if (problem) return json({ error: "bad_password", message: problem }, 400);

  if (await findUserByEmail(env.DB, email)) {
    return json({ error: "email_taken", message: "An account with that email already exists." }, 409);
  }
  const { hash, salt } = await hashPassword(password);
  await env.DB.prepare("INSERT INTO users (email, password_hash, password_salt) VALUES (?, ?, ?)")
    .bind(email, hash, salt)
    .run();

  ctx.waitUntil(notifyNewSignup(env, email, url.origin));
  return json({ status: "pending", message: "Account created. You can sign in once it is approved." }, 201);
}

async function notifyNewSignup(env: Env, email: string, origin: string): Promise<void> {
  try {
    await env.NOTIFY.send({
      from: { name: "Majors Mint", email: env.NOTIFY_FROM },
      to: env.NOTIFY_TO,
      subject: "Majors Mint: new sign-up waiting for approval",
      text: `${email} signed up for Majors Mint and is waiting for approval.\n\nApprove or reject it here: ${origin}/admin`,
    });
  } catch (error) {
    console.error("notify_failed", String(error));
  }
}

async function login({ request, env }: Ctx): Promise<Response> {
  const body = await readJson(request);
  const email = normalizeEmail(String(body?.email ?? ""));
  const password = String(body?.password ?? "");
  const user = await checkLogin(env.DB, email, password);
  if (!user) return json({ error: "bad_login", message: "Wrong email or password." }, 401);
  if (user.status !== "approved") return json({ error: user.status, message: statusMessage(user.status) }, 403);

  // The iPhone app asks for a session with the longer 1-hour idle timeout.
  const fromApp = body?.client === "ios";
  const token = await createSession(env.DB, user.id, fromApp ? APP_IDLE_MINUTES : WEB_IDLE_MINUTES);
  return json({ token, user: publicUser(user) }, 200, { "set-cookie": sessionCookie(token) });
}

function statusMessage(status: string): string {
  if (status === "pending") return "Your account is waiting for approval.";
  if (status === "rejected") return "This account was not approved.";
  return "This account is turned off.";
}

async function logout({ request, env }: Ctx): Promise<Response> {
  const t = tokenFromRequest(request);
  if (t) await deleteSession(env.DB, t.token);
  return json({ ok: true }, 200, { "set-cookie": clearedCookie() });
}

async function currentUser({ request, env, url }: Ctx): Promise<User | null> {
  const t = tokenFromRequest(request);
  if (!t) return null;
  // ?passive=1: the page's once-a-minute "still signed in?" check, which does not count as activity.
  const user = await userFromToken(env.DB, t.token, url.searchParams.get("passive") !== "1");
  return user && user.status === "approved" ? user : null;
}

async function me(c: Ctx): Promise<Response> {
  const user = await currentUser(c);
  if (!user) return json({ error: "unauthorized" }, 401);
  return json({ user: publicUser(user), plan: await planStatus(c.env, user) });
}

function publicUser(user: User) {
  return { id: user.id, email: user.email, is_admin: user.is_admin === 1, tier: user.tier };
}

// ---------- plans: Free 3 scans per 24 hours, Premium 50 (owner, 2026-12-06) ----------
// Premium is switched on by the admin. The admin account gets the Premium limit.

const WINDOW_MS = 24 * 60 * 60 * 1000;

function scanLimit(env: Env, user: User): number {
  return user.tier === "premium" || user.is_admin === 1 ? Number(env.PREMIUM_SCANS_PER_24H) : Number(env.FREE_SCANS_PER_24H);
}

async function planStatus(env: Env, user: User) {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const rows = await env.DB.prepare("SELECT at FROM scans WHERE user_id = ? AND at > ? AND kind = 'scan' ORDER BY at ASC")
    .bind(user.id, since)
    .all<{ at: string }>();
  const used = rows.results.length;
  const limit = scanLimit(env, user);
  // When the limit is used up, the next scan frees up 24 hours after the oldest scan in the window.
  const next_scan_at =
    used >= limit && rows.results.length
      ? new Date(Date.parse(rows.results[used - limit].at) + WINDOW_MS).toISOString()
      : null;
  return { tier: user.is_admin === 1 && user.tier !== "premium" ? "premium" : user.tier, limit, used, left: Math.max(0, limit - used), next_scan_at };
}

// Delete your own account (Settings). Needs the password again. Removes the account, its sessions and its
// scan records. The admin account cannot delete itself, so the site always keeps an admin.
async function deleteAccount(c: Ctx): Promise<Response> {
  const user = await currentUser(c);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (user.is_admin === 1) {
    return json({ error: "admin_account", message: "The admin account can't be deleted from here." }, 400);
  }
  const body = await readJson(c.request);
  const checked = await checkLogin(c.env.DB, user.email, String(body?.password ?? ""));
  if (!checked || checked.id !== user.id) return json({ error: "bad_password", message: "That password is not right." }, 401);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
    c.env.DB.prepare("DELETE FROM scans WHERE user_id = ?").bind(user.id),
    c.env.DB.prepare("DELETE FROM users WHERE id = ?").bind(user.id),
  ]);
  console.log(`account_deleted user=${user.id}`);
  return json({ ok: true }, 200, { "set-cookie": clearedCookie() });
}

// ---------- admin ----------

// Admin actions need the admin account AND the admin key (Cloudflare secret ADMIN_KEY, set by the owner), sent by the
// admin page in the x-admin-key header. With no key set, admin actions are refused.
async function requireAdmin(c: Ctx): Promise<User | Response> {
  const user = await currentUser(c);
  if (!user) return json({ error: "unauthorized" }, 401);
  if (user.is_admin !== 1) return json({ error: "forbidden" }, 403);
  if (!c.env.ADMIN_KEY) return json({ error: "admin_key_not_set", message: "The admin key has not been set up yet." }, 403);
  const given = c.request.headers.get("x-admin-key") ?? "";
  if (!given || !(await sameSecret(given, c.env.ADMIN_KEY))) {
    return json({ error: "bad_admin_key", message: "Enter the admin key." }, 403);
  }
  return user;
}

// Constant-time comparison of two secrets (hash both so lengths match).
async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(x, y);
}

async function adminList(c: Ctx): Promise<Response> {
  const admin = await requireAdmin(c);
  if (admin instanceof Response) return admin;
  const { results } = await c.env.DB.prepare(
    `SELECT id, email, status, is_admin, tier, created_at, decided_at,
            (SELECT COUNT(*) FROM scans s WHERE s.user_id = users.id AND s.at > ? AND s.kind = 'scan') AS scans_24h FROM users
     ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC`,
  )
    .bind(new Date(Date.now() - WINDOW_MS).toISOString())
    .all();
  return json({ users: results });
}

async function adminAction(c: Ctx, userId: number, action: string): Promise<Response> {
  const admin = await requireAdmin(c);
  if (admin instanceof Response) return admin;
  if (userId === admin.id && action !== "reset-password" && action !== "set-tier") {
    return json({ error: "not_on_yourself", message: "You can't change your own account's status." }, 400);
  }
  const target = await c.env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(userId).first();
  if (!target) return json({ error: "not_found" }, 404);

  if (action === "reset-password") {
    const body = await readJson(c.request);
    const password = String(body?.password ?? "");
    const problem = passwordProblem(password);
    if (problem) return json({ error: "bad_password", message: problem }, 400);
    const { hash, salt } = await hashPassword(password);
    await c.env.DB.prepare("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?")
      .bind(hash, salt, userId)
      .run();
    await deleteUserSessions(c.env.DB, userId); // sign them out everywhere
    return json({ ok: true });
  }

  if (action === "set-tier") {
    const body = await readJson(c.request);
    const tier = body?.tier;
    if (tier !== "free" && tier !== "premium") return json({ error: "bad_tier" }, 400);
    await c.env.DB.prepare("UPDATE users SET tier = ? WHERE id = ?").bind(tier, userId).run();
    return json({ ok: true, tier });
  }

  const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "disabled";
  await c.env.DB.prepare("UPDATE users SET status = ?, decided_at = datetime('now') WHERE id = ?")
    .bind(status, userId)
    .run();
  if (status !== "approved") await deleteUserSessions(c.env.DB, userId);

  // Tell the person they can sign in. A failed email does not undo the approval.
  let emailed: boolean | undefined;
  if (status === "approved") {
    const row = await c.env.DB.prepare("SELECT email FROM users WHERE id = ?").bind(userId).first<{ email: string }>();
    emailed = row ? await sendApprovalEmail(c.env, row.email, c.url.origin) : false;
  }
  return json({ ok: true, status, emailed });
}

async function sendApprovalEmail(env: Env, to: string, origin: string): Promise<boolean> {
  const text = `Good news: your Majors Mint account has been approved.

You can sign in now and start scanning coins:
${origin}/

Sign in with the email and password you used to create the account.

Majors Mint by RevTech Dynamics LLC`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#1d1d1b">
<p><strong>Good news: your Majors Mint account has been approved.</strong></p>
<p>You can sign in now and start scanning coins.</p>
<p><a href="${origin}/" style="display:inline-block;padding:12px 22px;border-radius:10px;background:#007FDA;color:#ffffff;text-decoration:none;font-weight:600">Open Majors Mint</a></p>
<p>Sign in with the email and password you used to create the account.</p>
<p style="color:#5c5a55;font-size:13px">Majors Mint by RevTech Dynamics LLC</p>
</div>`;
  try {
    await env.MAILER.send({
      from: { name: "Majors Mint", email: env.NOTIFY_FROM },
      to,
      replyTo: env.NOTIFY_TO,
      subject: "Your Majors Mint account is approved",
      text,
      html,
    });
    return true;
  } catch (error) {
    console.error("approval_email_failed", String(error));
    return false;
  }
}

// ---------- scanning ----------

async function analyze(c: Ctx): Promise<Response> {
  const { request, env } = c;
  const user = await currentUser(c);
  if (!user) return json({ error: "unauthorized" }, 401);

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return json({ error: "photos_too_large" }, 413);

  let body: AnalyzeRequest;
  try {
    body = AnalyzeRequest.parse(await request.json());
  } catch {
    return json({ error: "bad_request", detail: "Expected { front: {media_type, data}, back: {media_type, data} }" }, 400);
  }
  for (const side of [body.front, body.back]) {
    if (base64Bytes(side.data) > MAX_IMAGE_BYTES) return json({ error: "photo_too_large" }, 413);
  }

  // 1. This account's 24-hour limit (Free 3, Premium 50). Record the scan first, then count, so two scans sent
  //    at the same moment cannot both slip under the limit; take it back if over.
  const now = new Date().toISOString();
  const inserted = await env.DB.prepare("INSERT INTO scans (user_id, at) VALUES (?, ?) RETURNING id")
    .bind(user.id, now)
    .first<{ id: number }>();
  const scanId = inserted!.id;
  const undoScan = () => env.DB.prepare("DELETE FROM scans WHERE id = ?").bind(scanId).run();
  const plan = await planStatus(env, user);
  if (plan.used > plan.limit) {
    await undoScan();
    const after = await planStatus(env, user);
    return json({ error: "plan_limit_reached", plan: after }, 429);
  }

  // 2. The site-wide daily safety limit, shared by every account (protects the bill).
  const limit = Number(env.DAILY_SCAN_LIMIT);
  const day = now.slice(0, 10); // UTC day
  const counter = env.SCAN_COUNTER.get(env.SCAN_COUNTER.idFromName("global"));
  const slot = await counter.reserve(day, limit);
  if (!slot.allowed) {
    await undoScan();
    return json({ error: "daily_limit_reached", daily_scan_limit: limit }, 429);
  }

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });

  let response;
  try {
    response = await client.messages.parse({
      model: env.MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      // The instructions are the same for every scan, so they are cached (5 minutes). Scans close together
      // read them at 0.05x the input price; the photos come after and are never cached.
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      output_config: {
        effort: env.EFFORT as "low" | "medium" | "high" | "xhigh" | "max",
        format: zodOutputFormat(CoinAnalysis),
      },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Front (obverse):" },
            { type: "image", source: { type: "base64", media_type: body.front.media_type, data: body.front.data } },
            { type: "text", text: "Back (reverse):" },
            { type: "image", source: { type: "base64", media_type: body.back.media_type, data: body.back.data } },
            { type: "text", text: "Analyze this coin." },
          ],
        },
      ],
    });
  } catch (error) {
    await counter.release(day);
    await undoScan(); // a failed call does not use up the account's scans
    if (error instanceof Anthropic.RateLimitError) return json({ error: "busy_try_again" }, 503);
    if (error instanceof Anthropic.APIError) {
      console.error(`anthropic_error status=${error.status} ${error.message}`);
      return json({ error: "analysis_failed", status: error.status }, 502);
    }
    console.error("analysis_failed", String(error));
    return json({ error: "analysis_failed" }, 502);
  }

  const usage = {
    input_tokens: response.usage.input_tokens,
    cache_write_tokens: response.usage.cache_creation_input_tokens ?? 0,
    cache_read_tokens: response.usage.cache_read_input_tokens ?? 0,
    output_tokens: response.usage.output_tokens,
  };
  const inPrice = Number(env.INPUT_USD_PER_MTOK);
  // Cache writes cost 1.25x input; cache reads 0.05x on Opus 5.5 (Anthropic prompt caching pricing).
  const cost_usd_estimate =
    (usage.input_tokens * inPrice +
      usage.cache_write_tokens * inPrice * 1.25 +
      usage.cache_read_tokens * inPrice * 0.05 +
      usage.output_tokens * Number(env.OUTPUT_USD_PER_MTOK)) /
    1_000_000;
  // Token counts and user id only. Photos and results are never logged or stored.
  console.log(
    `scan user=${user.id} model=${response.model} in=${usage.input_tokens} cache_write=${usage.cache_write_tokens} cache_read=${usage.cache_read_tokens} out=${usage.output_tokens} usd=${cost_usd_estimate.toFixed(4)}`,
  );

  const meta = {
    model: response.model,
    usage,
    cost_usd_estimate,
    scans_today: slot.used,
    daily_scan_limit: limit,
    plan: { ...plan, left: Math.max(0, plan.limit - plan.used) },
  };

  if (response.stop_reason === "refusal") {
    return json({ error: "declined", detail: response.stop_details?.explanation ?? null, ...meta }, 502);
  }
  if (response.stop_reason === "max_tokens" || !response.parsed_output) {
    return json({ error: "incomplete_result", stop_reason: response.stop_reason, ...meta }, 502);
  }
  return json({ analysis: response.parsed_output, ...meta });
}

// ---------- "Enter date or mint mark" ----------
// When the photos didn't show the date or mint mark, the person can type them in. Claude re-works the earlier
// result for that exact coin from text only (no photos): about 1 cent, not counted as a scan, 10 per 24 hours.

const REFINE_LIMIT_PER_24H = 10;
const MINT_MARKS = new Set(["none", "P", "D", "S", "W", "O", "CC", "C", "D", "M"]);

const RefineRequest = z.object({
  analysis: CoinAnalysis,
  year: z.number().int().min(1700).max(new Date().getUTCFullYear() + 1).nullable(),
  mint_mark: z.string().max(4).nullable(),
});

async function refine(c: Ctx): Promise<Response> {
  const { request, env } = c;
  const user = await currentUser(c);
  if (!user) return json({ error: "unauthorized" }, 401);

  // The earlier result comes from the browser or app; cap its size so nobody can pad the request (and the bill).
  const raw = await request.text();
  if (raw.length > 20_000) return json({ error: "bad_request", message: "That result is too large to update." }, 413);
  let body: z.infer<typeof RefineRequest>;
  try {
    body = RefineRequest.parse(JSON.parse(raw));
  } catch {
    return json({ error: "bad_request", message: "Enter a year between 1700 and next year, and a mint mark from the list." }, 400);
  }
  // Only known mint marks, or up to 3 letters for anything else; no free text reaches the model.
  const mint = body.mint_mark?.trim().toUpperCase() === "NONE" ? "none" : body.mint_mark?.trim().toUpperCase() ?? null;
  if (mint && mint !== "none" && !MINT_MARKS.has(mint) && !/^[A-Z]{1,3}$/.test(mint)) {
    return json({ error: "bad_mint_mark", message: "Mint mark should be a letter or two, like D, S, P, W, O or CC." }, 400);
  }
  if (body.year == null && mint == null) return json({ error: "nothing_entered", message: "Enter a year or a mint mark." }, 400);

  // Own limit: record first, then count, so two at once cannot both slip through.
  const now = new Date().toISOString();
  const row = await env.DB.prepare("INSERT INTO scans (user_id, at, kind) VALUES (?, ?, 'refine') RETURNING id")
    .bind(user.id, now)
    .first<{ id: number }>();
  const undo = () => env.DB.prepare("DELETE FROM scans WHERE id = ?").bind(row!.id).run();
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM scans WHERE user_id = ? AND at > ? AND kind = 'refine'")
    .bind(user.id, since)
    .first<{ n: number }>();
  if ((used?.n ?? 0) > REFINE_LIMIT_PER_24H) {
    await undo();
    return json({ error: "refine_limit_reached", message: `You can update results ${REFINE_LIMIT_PER_24H} times per 24 hours. Try again later.` }, 429);
  }

  const entered = [
    body.year != null ? `year ${body.year}` : null,
    mint != null ? (mint === "none" ? "no mint mark" : `mint mark ${mint}`) : null,
  ].filter(Boolean).join(" and ");

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  let response;
  try {
    response = await client.messages.parse({
      model: env.MODEL,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      output_config: {
        effort: env.EFFORT as "low" | "medium" | "high" | "xhigh" | "max",
        format: zodOutputFormat(CoinAnalysis),
      },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text:
                "There are no photos this time. Below is your earlier analysis of this coin from its photos, in which the " +
                "date and/or mint mark could not be read.\n\n" +
                JSON.stringify(body.analysis) +
                `\n\nThe owner checked the coin in hand and reports: ${entered}. Treat that as correct. Re-work the analysis for ` +
                "that exact coin: set the year and mint mark to the owner's values, and update the composition (some years " +
                "changed metal), the varieties to check for that date and mint, and the value range and notes. Keep the " +
                "estimated grade, grade notes, errors spotted and photo quality issues from the earlier analysis, because " +
                "they came from the photos. Set retake_advice to null unless the photos still need retaking for other " +
                "reasons. For each variety, visible_in_photo should stay \"unclear\" unless the earlier analysis saw it.",
            },
          ],
        },
      ],
    });
  } catch (error) {
    await undo();
    if (error instanceof Anthropic.RateLimitError) return json({ error: "busy_try_again" }, 503);
    console.error("refine_failed", String(error));
    return json({ error: "analysis_failed" }, 502);
  }

  console.log(
    `refine user=${user.id} in=${response.usage.input_tokens} cache_read=${response.usage.cache_read_input_tokens ?? 0} out=${response.usage.output_tokens}`,
  );
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens" || !response.parsed_output) {
    return json({ error: "incomplete_result" }, 502);
  }
  return json({
    analysis: response.parsed_output,
    entered: { year: body.year != null, mint_mark: mint != null },
    refines_left: Math.max(0, REFINE_LIMIT_PER_24H - (used?.n ?? 0)),
  });
}

// ---------- metal prices ----------

// One shared copy for the whole site (held in the same Durable Object as the scan count), refreshed at most
// every 15 minutes.
const SPOT_MAX_AGE_MS = 15 * 60 * 1000;

async function spot(c: Ctx): Promise<Response> {
  if (!(await currentUser(c))) return json({ error: "unauthorized" }, 401);
  const counter = c.env.SCAN_COUNTER.get(c.env.SCAN_COUNTER.idFromName("global"));
  try {
    return json(await counter.spotPrices(SPOT_MAX_AGE_MS));
  } catch (error) {
    console.error("spot_failed", String(error));
    return json({ error: "spot_unavailable" }, 502);
  }
}

// Gold and silver price history (past year, daily average) and 30-day open/high/low/close.
// gold-api.com's free key allows 10 requests an hour; one refresh uses 4, so refresh at most every 6 hours.
const MARKET_MAX_AGE_MS = 6 * 60 * 60 * 1000;

async function market(c: Ctx): Promise<Response> {
  if (!(await currentUser(c))) return json({ error: "unauthorized" }, 401);
  if (!c.env.GOLD_API_KEY) return json({ error: "history_not_set_up" }, 503);
  const counter = c.env.SCAN_COUNTER.get(c.env.SCAN_COUNTER.idFromName("global"));
  try {
    return json(await counter.marketHistory(c.env.GOLD_API_KEY, MARKET_MAX_AGE_MS));
  } catch (error) {
    console.error("market_failed", String(error));
    return json({ error: "history_unavailable" }, 502);
  }
}

// Exchange rates. The European Central Bank publishes once a working day, so refresh at most every 6 hours
// (about 4 calls a day to Frankfurter, shared by everyone).
const FX_MAX_AGE_MS = 6 * 60 * 60 * 1000;

async function fx(c: Ctx): Promise<Response> {
  if (!(await currentUser(c))) return json({ error: "unauthorized" }, 401);
  const counter = c.env.SCAN_COUNTER.get(c.env.SCAN_COUNTER.idFromName("global"));
  try {
    return json(await counter.fxRates(FX_MAX_AGE_MS));
  } catch (error) {
    console.error("fx_failed", String(error));
    return json({ error: "fx_unavailable" }, 502);
  }
}

// ---------- helpers ----------

function sameOrigin({ request, url }: Ctx): boolean {
  const t = tokenFromRequest(request);
  if (t?.via === "bearer") return true; // the iPhone app; browsers can't add this header cross-site without CORS
  const origin = request.headers.get("origin");
  return !origin || origin === url.origin;
}

function base64Bytes(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

// Same security headers as the static files (public/_headers), on every API response.
const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...SECURITY_HEADERS, ...headers },
  });
}
