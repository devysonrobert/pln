declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    PLN_FISCAL_VAULT_KEY_V1?: string;
    PLN_FISCAL_BRIDGE_URL?: string;
    PLN_FISCAL_BRIDGE_KEY_V1?: string;
    PLN_FISCAL_ACTIVATION_PRIVATE_KEY_V1?: string;
    PLN_FISCAL_ACTIVATION_PUBLIC_KEY_V1?: string;
    CF_ACCESS_TEAM_DOMAIN?: string;
    CF_ACCESS_AUD?: string;
    PLN_OWNER_MAP?: string;
  }
}
