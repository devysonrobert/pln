---
paths:
  - "workers/**"
  - "**/wrangler.{toml,json,jsonc}"
  - "services/**"
  - "**/Dockerfile"
  - "**/cloudbuild.{yaml,yml}"
  - "worker/**"
  - "vite.config.ts"
---

# Cloudflare Workers e Cloud Run

## Workers
- Neste repositório o Worker `pln` é o próprio back-end do app (vinext + D1 + R2), não só a borda: consistência forte vem do D1 (`db.batch()` atômico, chaves únicas). KV não é usado para saldo.
- Sem estado; segredos via `wrangler secret`; `compatibility_date` explícita.
- KV é eventualmente consistente: nunca para saldo, estoque ou numeração. Consistência forte → Durable Objects ou o back-end principal.
- Bons usos: borda de webhooks (validar, responder rápido, enfileirar), cache de catálogo público, redirecionamentos, proteção de endpoints.
- Respeite os limites de CPU e tempo do plano; trabalho pesado vai para fila.

## Cloud Run
- Contêiner sem estado em `southamerica-east1`, usuário não-root, imagem mínima.
- `min-instances` acima de zero só com justificativa de custo; concorrência e timeout explícitos.
- Segredos via Secret Manager; conta de serviço com papéis mínimos.
- Endpoints internos sem acesso público (IAM ou token de serviço).
- Health check, logs estruturados e encerramento gracioso (SIGTERM).
