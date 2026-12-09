---
paths:
  - "firestore.rules"
  - "firestore.indexes.json"
  - "storage.rules"
  - "firebase.json"
  - ".firebaserc"
  - "functions/**"
  - "**/firebase/**"
  - "**/repositories/**"
  - "**/repositorios/**"
  - "**/*.repo.ts"
  - "**/*{Repository,repository,repositorio}*.ts"
  - "services/sefaz-bridge/**"
---

# Firebase — Firestore, Security Rules e Cloud Functions

## Modelagem (consulta primeiro)
- Modele a partir das telas e consultas. Para cada consulta nova: filtros, ordenação, paginação e índice.
- Documento pequeno e estável (limite de 1 MiB); array que cresce sem limite vira subcoleção.
- Denormalização com dono da verdade definido e sincronização idempotente por Function.
- IDs determinísticos quando há chave natural (chave da NF-e, `ml_{orderId}`, ID da origem); auto-ID nos demais.
- Numeração sequencial humana (pedido nº) por contador por empresa, em transação. É um documento quente: confirme na doc o limite atual de escrita sustentada por documento e use outra estratégia se o volume chegar perto.

## Custo (cada leitura é cobrada)
- Proibido listener sem `limit` ou sem cleanup; um listener por consulta; nada de `onSnapshot` em coleção inteira.
- Paginação por cursor (`startAfter`), nunca por offset.
- Agregações `count()`/`sum()`/`average()` no servidor quando bastam. Painéis leem documentos de resumo pré-calculados por Function ou na importação, nunca varrem coleções no cliente.
- Campos grandes não consultados (textos longos, blobs, arrays) com isenção de índice de campo único.
- Toda proposta que cria consulta ou listener traz a estimativa de leituras por abertura de tela.

## Security Rules
- Deny por padrão; funções auxiliares (`isSignedIn()`, `hasRole()`, `sameEmpresa()`).
- Validação de schema nas escritas: `keys().hasOnly([...])`, tipos e `diff().affectedKeys()` para restringir campos alteráveis.
- Campos de auditoria, valores financeiros, saldos, movimentos e posições importadas: o cliente não escreve; só Functions (Admin SDK).
- Toda alteração de Rules vem com teste no emulador (`@firebase/rules-unit-testing`) cobrindo o permitido e o negado.
- O relatório lista as Rules alteradas e os índices necessários em `firestore.indexes.json`; índices sobem antes do código que os usa.

## Cloud Functions (2ª geração)
- Região `southamerica-east1`, a mesma do banco. Confirme a localização do Firestore, que não muda depois de criado.
- Handlers de evento idempotentes (`event.id` ou chave de negócio); `retry` só com idempotência garantida.
- Segredos via `defineSecret`; nunca `functions.config()` (descontinuado).
- Callable/HTTP: validar autenticação, papel, `empresaId` e payload (Zod) no início; erros tipados (`HttpsError`).
- `minInstances` acima de zero só com justificativa de custo; timeout e memória explícitos em jobs pesados.
- Trabalho longo ou em lote vai para Cloud Tasks, Pub/Sub ou Cloud Run, nunca dentro do request do usuário.
- Logs estruturados com `empresaId` e `requestId`, sem dados pessoais nem segredos.

## Ambientes
- Projetos separados (dev, staging, prod) com aliases em `.firebaserc`; desenvolvimento e testes no Emulator Suite.
- Produção com backups agendados e PITR habilitados; deploy só via `/checklist-deploy`.
