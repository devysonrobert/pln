# Estrutura padrão de módulo

Adapte os caminhos ao repositório real e mantenha as camadas.

```text
packages/shared/src/<modulo>/
  schemas.ts        # Zod: entidades, comandos (entradas) e eventos
  tipos.ts          # tipos derivados (z.infer) e tipos de marca
  regras.ts         # funções puras: cálculos, validações, indicadores
  estados.ts        # tabela de transições permitidas
  regras.test.ts

functions/src/<modulo>/
  comandos.ts       # callables/HTTP: autenticação → papel → empresa → validação → transação
  gatilhos.ts       # triggers idempotentes (event.id ou chave de negócio)
  repositorio.ts    # único lugar com caminhos de coleção
  *.test.ts         # integração no emulador

apps/web/src/modulos/<modulo>/
  api.ts            # hooks do TanStack Query (chaves de cache centralizadas)
  ListaPagina.tsx   # filtros na URL, paginação, ações em lote
  DetalhePagina.tsx
  Formulario.tsx    # React Hook Form + schema compartilhado
  componentes/

firestore.rules         # bloco do módulo + testes em tests/rules/<modulo>.test.ts
firestore.indexes.json  # índices das consultas do módulo
docs/ARQUITETURA.md     # seção do módulo
```

Módulo que consome dado do ERP da fábrica ganha também `integracoes/<origem>/` com o adaptador para o contrato canônico.

## Campos padrão de documento de negócio
`empresaId`, `status`, `schemaVersion`, `origem`, `createdAt`, `updatedAt`, `createdBy`, `updatedBy` (+ `idempotencyKey` quando criado por evento externo; + `origemId` e `origemVersao` quando espelha outro sistema).

## Checklist do módulo
- [ ] Nenhum valor monetário fora de centavos inteiros
- [ ] Toda escrita em mais de um documento em transação ou lote
- [ ] Toda escrita por evento externo com chave de idempotência
- [ ] Dono de cada dado registrado no mapa de sistemas
- [ ] Rules: deny por padrão, papel + empresa, campos sensíveis só via Functions, com testes
- [ ] Índices declarados para todas as consultas
- [ ] Telas com loading, vazio, erro, sucesso e idade do dado, em 375 px e 1440 px
- [ ] Documentação e ADR atualizados
