# Majors Mint

By Majors Coin Labs, a product of RevTech Dynamics LLC. Live at https://majorsmint.com (www redirects there;
the workers.dev address is off).
(formerly "Vision Coin").

Coin analyzer: photograph the front and back of a coin, get identification, metal content, die varieties worth
checking, a rough grade and a rough value. Coins are read by Claude (Anthropic). Results are estimates, not appraisals.

## Layout
- `prompts/system-prompt.md`: the system prompt (bundled into the Worker as text).
- `worker/`: one Cloudflare Worker that serves both the website and the API.
  - `worker/public/`: the website (sign in, create account, scan, results, history; `admin.html` for approvals).
  - `worker/src/`: the API. `index.ts` (routes), `auth.ts` (accounts, passwords, sessions), `schema.ts` (the JSON
    the model returns, `CoinAnalysis`; clients decode exactly these fields), `scan-counter.ts` (daily limit).
  - `worker/schema.sql`: the accounts database (Cloudflare D1).
- `scripts/analyze.sh`: signs in and sends one coin from the command line; saves the result in `test-results/`.
- `ios/`: SwiftUI iPhone app (iOS 17+). Generate the Xcode project with `cd ios && xcodegen generate`.

## Plans (owner, 2026-12-06)
Every account is **Free** (3 scans per rolling 24 hours) or **Premium** (50 per rolling 24 hours). The admin
switches Premium on by hand on `/admin` (no payments; the iPhone app will use App Store purchases later). The
admin account gets the Premium limit. Each scan is recorded in the `scans` table; a scan whose Anthropic call
fails is removed, so it does not count. The site-wide `DAILY_SCAN_LIMIT` (100 per UTC day) stays as a safety
limit for the bill. Settings: `FREE_SCANS_PER_24H`, `PREMIUM_SCANS_PER_24H` in `worker/wrangler.toml`.
Database change: `worker/migrations-0002-tiers.sql` (applied to the live database 2026-12-06).

## Security (matches revtechdynamics.com, plus app headers)
Cloudflare zone majorsmint.com: Always Use HTTPS, minimum TLS 1.2, HSTS 30 days with nosniff, firewall rule
"Block TECHOFF SRV scanners" (same as RevTech), www -> bare domain 301. Site: `worker/public/_headers`
(content security policy, no framing, no referrer, nosniff, camera only for this site), the same headers on API
responses, `robots.txt` (keeps out /api and /admin), `/.well-known/security.txt` (admin@revtechdynamics.com,
expires 2027-12-06).

## Admin key
Admin actions (`/api/admin/*`, used by `/admin`) need the admin account signed in AND the admin key, a Cloudflare
secret the owner sets: `npx wrangler secret put ADMIN_KEY`. The admin page asks for it and keeps it only for that browser
tab (sessionStorage), sending it as `x-admin-key`. With no key set, admin actions are refused.

## Accounts
Anyone can create an account on the website; it starts as **pending** and cannot scan. The admin approves, rejects
or turns off accounts on `/admin`, and sets a new password for anyone who forgets theirs (no self-service reset
yet). The first admin is made by hand after signing up:
```
cd worker
npx wrangler d1 execute vision-coin --remote --command "UPDATE users SET status='approved', is_admin=1 WHERE email='<admin email>'"
```
Passwords: PBKDF2-SHA256, 100,000 iterations, random salt. Sessions: random tokens, stored only as SHA-256 hashes,
ending after 30 minutes with no activity (each signed-in request resets the 30 minutes). The website uses an HttpOnly cookie; the iPhone app will send `Authorization: Bearer <token>` from
`/api/login`. Turning off an account or resetting its password signs it out everywhere.

New sign-up email to the admin: built but not switched on. It needs a `[[send_email]]` binding named `NOTIFY` on
a domain with Cloudflare Email Routing, plus `NOTIFY_FROM` and `NOTIFY_TO` (see `worker/wrangler.toml`).

Approval email to the member: when the admin approves an account, the `MAILER` binding sends "Your Majors
Mint account is approved" from majorsmint@revtechdynamics.com (replies go to founder@revtechdynamics.com). The
admin page says whether it was sent; a failed email does not undo the approval.

## API
| Method and path | Who | What |
|---|---|---|
| `POST /api/register` `{email, password}` | anyone | creates a pending account |
| `POST /api/login` `{email, password}` | approved accounts | returns `{token, user}` and sets the cookie |
| `POST /api/logout` | signed in | ends the session |
| `GET /api/me` | signed in | `{user, daily_scan_limit}` |
| `POST /api/analyze` | signed in | scans one coin (below) |
| `GET /api/spot` | signed in | live gold and silver prices, USD per troy ounce |
| `GET /api/fx` | signed in | US dollar exchange rates for GBP, JPY, PHP, MXN, CAD |
| `GET /api/market` | signed in | past year of daily average prices and 30-day open/high/low/close, gold and silver |
| `GET /api/admin/users` | admin | all accounts, pending first |
| `POST /api/admin/users/:id/approve` (or `reject`, `disable`) | admin | changes an account's status |
| `POST /api/admin/users/:id/reset-password` `{password}` | admin | sets a new password |

`POST /api/analyze` body:
```json
{ "front": { "media_type": "image/jpeg", "data": "<base64>" },
  "back":  { "media_type": "image/jpeg", "data": "<base64>" } }
```
Clients resize to about 1500 px on the long edge first. Limits: 15 MB body, 5 MB per photo.
200 response: `{ analysis, model, usage, cost_usd_estimate, scans_today, daily_scan_limit }`.
Errors: 401 `unauthorized`, 400 `bad_request`, 413 `photo(s)_too_large`, 429 `daily_limit_reached`,
503 `busy_try_again`, 502 `analysis_failed` / `declined` / `incomplete_result`.

Writes signed in by cookie must come from the site itself (`Origin` check), which blocks cross-site posts.

Melt value is computed in the client: `weight_g x fineness x spot price per gram`. `GET /api/spot` (signed in)
returns live gold and silver prices per troy ounce from gold-api.com (free, no key; its terms and limits not
checked). One shared copy for the whole site, held in the Durable Object, refreshed at most every 15 minutes;
if the source is down, the last good prices are kept.

Price history (`/api/market`) uses gold-api.com's keyed endpoints (`GOLD_API_KEY` secret, free account; free tier
10 requests an hour shared between history and open/high/low/close). One refresh is 4 requests (history and
30-day OHLC, gold and silver), done at most every 6 hours and kept in the Durable Object; if a refresh fails, the
last good copy is kept. Without the key the page says price history is not switched on. The user can type over them; if the source is down, they type them in.

## Currencies
Settings can show money in US dollars (default), British pounds, Japanese yen, Philippine pesos, Mexican pesos or
Canadian dollars.
Everything is worked out in US dollars and converted in the browser using `GET /api/fx`: rates from Frankfurter
(European Central Bank, free, no key; the same source as the Convrt app), one shared copy in the Durable Object,
refreshed at most every 6 hours (about 4 calls a day). Price charts stay in US dollars unless "Charts in my
currency" is on; older days then use today's rate, so they are approximate. No extra gold-api.com calls: live
prices stay one shared copy per 15 minutes, history 4 requests per 6 hours (free tier allows 10 an hour).

Currency options idea: credit to my wonderful niece, Faythe. Thanks, Faythe!

## Settings (`worker/wrangler.toml` `[vars]`)
`MODEL` (claude-opus-5-5), `EFFORT` (medium), `DAILY_SCAN_LIMIT` (100), list prices per million tokens (for the
per-scan cost estimate).

Hard daily limit of 100 scans (one scan = one coin, front and back), shared by all accounts, counted in a Durable
Object so scans running at once cannot pass it. Resets at midnight UTC (7 pm Eastern, 8 pm during daylight saving
time). About $4 a day at the measured cost if all 100 are used. A scan whose Anthropic call fails is given back.
Claude's answer is capped at 8,000 tokens (measured answers: under 1,000), so one scan cannot cost more than
about $0.21.

Secret, never in files that get committed:
```
cd worker
npx wrangler secret put ANTHROPIC_API_KEY
```
For local dev it goes in `worker/.dev.vars` (gitignored).

## Model choice and cost (tested 2026-12-06, 4 ordinary US coins)
Claude Opus 5.5: about $0.04 per scan (5,823 input tokens, 700-1,000 output), all 4 coins identified correctly.
Claude Haiku 5.5: about $0.0015 per scan, but misread one quarter's mint mark and could not read its date.
Opus 5.5 is the model used.

## Local test
```
cd worker
npx wrangler d1 execute vision-coin --local --file schema.sql    # once
npx wrangler dev                                                 # http://localhost:8787
```
Create an account on the page, approve it with the `UPDATE` command above using `--local` instead of `--remote`,
then sign in. Or from the command line: `scripts/analyze.sh test-photos/coin1-front.jpg test-photos/coin1-back.jpg`.
Each scan is one paid Opus 5.5 call.

## Privacy
Photos go only to the Worker and on to Anthropic; they are never stored. The server stores accounts (email,
password hash, status), sessions and the daily count, and logs only token counts and the account id. Scan history
and metal prices stay in the browser (localStorage). No analytics or trackers. Cloudflare Workers observability is
off.

---

© 2026 RevTech Dynamics LLC. All rights reserved.
