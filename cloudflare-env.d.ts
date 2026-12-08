declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    PLN_PUBLIC_ACERVO_OWNER_ID?: string;
    PLN_PUBLIC_ACERVO_READ_KEY?: string;
    PLN_FISCAL_VAULT_KEY_V1?: string;
    PLN_FISCAL_BRIDGE_URL?: string;
    PLN_FISCAL_BRIDGE_KEY_V1?: string;
    PLN_FISCAL_ACTIVATION_PRIVATE_KEY_V1?: string;
    PLN_FISCAL_ACTIVATION_PUBLIC_KEY_V1?: string;
  }
}
