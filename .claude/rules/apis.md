---
paths:
  - "functions/**"
  - "services/**"
  - "workers/**"
  - "**/api/**"
  - "**/http/**"
  - "**/routes/**"
  - "**/rotas/**"
---

# APIs (internas e para parceiros)

- Contrato primeiro: schema Zod de entrada e saída; OpenAPI gerado a partir dele quando a API for consumida fora do painel (ex.: pelo ERP da fábrica).
- Versão no caminho (`/v1/...`); mudança incompatível só em nova versão, com prazo de convivência combinado.
- Autenticação: no app (`app/api/**`), Cloudflare Access + `getActor`/`PLN_OWNER_MAP` (`lib/access-auth.ts`, `lib/catalog-auth.ts`); na ponte fiscal, chave de serviço. ID token do Firebase só se um serviço novo for Firebase. Autorização por papel e `empresaId` no início do handler.
- POST/PUT que criam ou movimentam algo aceitam `Idempotency-Key` e devolvem o mesmo resultado na repetição.
- Erros em formato único `{ codigo, mensagem, detalhes?, requestId }`, com status HTTP correto (400 validação, 401/403 acesso, 404, 409 conflito de estado, 422 regra de negócio, 429, 5xx).
- Listagens com paginação por cursor e `limit` máximo; filtros validados; nunca devolver uma coleção inteira.
- Endpoints públicos com limite de taxa e de tamanho de payload; CORS restrito às origens conhecidas.
- Logs com `requestId`, sem dados pessoais nem segredos; latência e taxa de erro monitoradas.
