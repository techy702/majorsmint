// Buy Me a Coffee webhook: POST /api/bmc-webhook.
// Buy Me a Coffee signs each request: header x-signature-sha256 = hex HMAC-SHA256 of the raw body,
// keyed with the webhook's signing secret (secret BMC_WEBHOOK_SECRET). Spec:
// https://cdn.buymeacoffee.com/assets/integrations/bmc-webhooks-openapi.json
// For now this only emails the site owner (NOTIFY_TO). It does not change any Majors Mint account.

const MAX_BODY_BYTES = 64 * 1024;

type BmcEvent = {
  event_id?: number;
  type?: string;
  live_mode?: boolean;
  attempt?: number;
  data?: Record<string, unknown>;
};

const EVENT_LABELS: Record<string, string> = {
  "membership.started": "New membership",
  "membership.updated": "Membership changed",
  "membership.cancelled": "Membership cancelled",
  "membership.paused": "Membership paused",
  "recurring_donation.started": "New monthly support",
  "recurring_donation.updated": "Monthly support changed",
  "recurring_donation.cancelled": "Monthly support cancelled",
  "donation.created": "New one-time support",
  "donation.refunded": "One-time support refunded",
};

export async function bmcWebhook(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const secret = env.BMC_WEBHOOK_SECRET;
  if (!secret) {
    console.error("bmc_webhook_no_secret");
    return plain("not configured", 503);
  }

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return plain("too large", 413);
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > MAX_BODY_BYTES) return plain("too large", 413);

  const signature = (request.headers.get("x-signature-sha256") ?? "").trim().toLowerCase();
  if (!(await validSignature(raw, secret, signature))) return plain("bad signature", 401);

  let event: BmcEvent;
  try {
    event = JSON.parse(new TextDecoder().decode(raw)) as BmcEvent;
  } catch {
    return plain("bad json", 400);
  }

  const type = String(event.type ?? "");
  const label = EVENT_LABELS[type];
  // Acknowledge everything that is signed, so Buy Me a Coffee does not retry; only listed types send email.
  if (label) ctx.waitUntil(notifyOwner(env, label, type, event));
  return plain("ok", 200);
}

async function validSignature(raw: Uint8Array, secret: string, signature: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, raw));
  const given = new Uint8Array(32);
  for (let i = 0; i < 32; i++) given[i] = parseInt(signature.slice(i * 2, i * 2 + 2), 16);
  return crypto.subtle.timingSafeEqual(mac, given);
}

async function notifyOwner(env: Env, label: string, type: string, event: BmcEvent): Promise<void> {
  const d = event.data ?? {};
  const field = (k: string) => (d[k] === undefined || d[k] === null || d[k] === "" ? "" : String(d[k]));
  const when = (k: string) => {
    const n = Number(d[k]);
    return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString().slice(0, 10) : "";
  };
  const amount = [field("amount"), field("currency")].filter(Boolean).join(" ");
  const per = field("duration_type") ? ` per ${field("duration_type")}` : "";

  const lines = [
    `${label} on Buy Me a Coffee${event.live_mode === false ? " (TEST EVENT from the dashboard)" : ""}.`,
    "",
    `Supporter: ${field("supporter_name") || "(no name)"}${field("supporter_email") ? ` <${field("supporter_email")}>` : ""}`,
    field("membership_level_name") ? `Level: ${field("membership_level_name")}` : null,
    amount ? `Amount: ${amount}${per}` : null,
    field("status") ? `Status: ${field("status")}` : null,
    when("current_period_end") ? `Current period ends: ${when("current_period_end")}` : null,
    field("support_note") ? `Note: ${field("support_note")}` : null,
    "",
    `Event: ${type}, attempt ${event.attempt ?? 1}`,
    "This email is only a notice. No Majors Mint account was changed.",
  ].filter((line): line is string => line !== null);

  try {
    await env.NOTIFY.send({
      from: { name: "Majors Mint", email: env.NOTIFY_FROM },
      to: env.NOTIFY_TO,
      subject: `Majors Mint: ${label.toLowerCase()}${event.live_mode === false ? " (test)" : ""}`,
      text: lines.join("\n"),
    });
  } catch (error) {
    console.error("bmc_notify_failed", String(error));
  }
}

function plain(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
