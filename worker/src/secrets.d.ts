// Values not in wrangler.toml, so `wrangler types` cannot see them.
interface Env {
  ANTHROPIC_API_KEY: string; // secret
  ADMIN_KEY?: string; // secret, second lock on the admin page (set by the owner)
  GOLD_API_KEY?: string; // secret, gold-api.com free key for price history (optional)
  BMC_WEBHOOK_SECRET?: string; // secret, Buy Me a Coffee webhook signing secret (optional)
}
