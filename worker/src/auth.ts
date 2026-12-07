// Accounts, passwords and sessions. Passwords use PBKDF2-SHA256 (100,000 iterations, the Workers maximum).
// Sessions are random 32-byte tokens; only their SHA-256 is stored. A session ends after 30 minutes with no
// activity (owner, 2026-12-06): every signed-in request pushes the end time back. The website sends the token in an
// HttpOnly cookie; the iPhone app sends it as "Authorization: Bearer <token>".

const PBKDF2_ITERATIONS = 100_000;
// Idle timeout per session: website 30 minutes, iPhone app 60 minutes (owner, 2026-12-06).
export const WEB_IDLE_MINUTES = 30;
export const APP_IDLE_MINUTES = 60;
// Only write the new end time when at least this much of the 30 minutes has passed, to save database writes.
const SESSION_TOUCH_AFTER_MS = 60 * 1000;
export const SESSION_COOKIE = "vc_session";

export type UserStatus = "pending" | "approved" | "rejected" | "disabled";

export type Tier = "free" | "premium";

export interface User {
  id: number;
  email: string;
  status: UserStatus;
  is_admin: number;
  tier: Tier;
}

interface UserRow extends User {
  password_hash: string;
  password_salt: string;
}

const enc = new TextEncoder();

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function derive(password: string, salt: Uint8Array): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, key, 256);
}

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { hash: toB64(await derive(password, salt)), salt: toB64(salt) };
}

async function verifyPassword(password: string, hash: string, salt: string): Promise<boolean> {
  const actual = await derive(password, fromB64(salt));
  const expected = fromB64(hash);
  if (expected.byteLength !== actual.byteLength) return false;
  return crypto.subtle.timingSafeEqual(actual, expected);
}

async function sha256(text: string): Promise<string> {
  return toB64(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function passwordProblem(password: string): string | null {
  if (password.length < 10) return "Password must be at least 10 characters.";
  if (password.length > 200) return "Password is too long.";
  return null;
}

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
  return db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first<UserRow>();
}

// Hash even when the user does not exist, so response time does not reveal which emails have accounts.
const DUMMY_SALT = toB64(new Uint8Array(16));
const DUMMY_HASH = toB64(new Uint8Array(32));

export async function checkLogin(db: D1Database, email: string, password: string): Promise<User | null> {
  const row = await findUserByEmail(db, email);
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH, row?.password_salt ?? DUMMY_SALT);
  if (!row || !ok) return null;
  return { id: row.id, email: row.email, status: row.status, is_admin: row.is_admin, tier: row.tier };
}

export async function createSession(db: D1Database, userId: number, idleMinutes = WEB_IDLE_MINUTES): Promise<string> {
  const token = toB64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, (c) =>
    c === "+" ? "-" : c === "/" ? "_" : "",
  );
  const expires = new Date(Date.now() + idleMinutes * 60_000).toISOString();
  await db
    .prepare("INSERT INTO sessions (token_hash, user_id, expires_at, idle_minutes) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), userId, expires, idleMinutes)
    .run();
  return token;
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
}

export async function deleteUserSessions(db: D1Database, userId: number): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}

export function tokenFromRequest(request: Request): { token: string; via: "bearer" | "cookie" } | null {
  const header = request.headers.get("authorization") ?? "";
  if (header.startsWith("Bearer ") && header.length > 7) return { token: header.slice(7), via: "bearer" };
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE && rest.length) return { token: rest.join("="), via: "cookie" };
  }
  return null;
}

// touch = false for background checks, which must not count as activity.
export async function userFromToken(db: D1Database, token: string, touch = true): Promise<User | null> {
  const tokenHash = await sha256(token);
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT u.id, u.email, u.status, u.is_admin, u.tier, s.expires_at, s.idle_minutes FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .bind(tokenHash, new Date(now).toISOString())
    .first<User & { expires_at: string; idle_minutes: number }>();
  if (!row) return null;
  // Activity: push the end of the session back to 30 minutes from now.
  const idleMs = (row.idle_minutes || WEB_IDLE_MINUTES) * 60_000;
  if (touch && Date.parse(row.expires_at) - now < idleMs - SESSION_TOUCH_AFTER_MS) {
    await db
      .prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
      .bind(new Date(now + idleMs).toISOString(), tokenHash)
      .run();
  }
  return { id: row.id, email: row.email, status: row.status, is_admin: row.is_admin, tier: row.tier };
}

export function sessionCookie(token: string): string {
  // The browser may keep the cookie a day; the server ends the session after 30 idle minutes regardless.
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=86400`;
}

export function clearedCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
