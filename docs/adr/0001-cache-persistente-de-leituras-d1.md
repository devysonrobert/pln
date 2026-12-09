# 0001 — Cache persistente de leituras no D1 (read_cache)

- Status: Aceita
- Data: 2026-12-09
- Decisores: Zé, Claude

## Contexto
Em 09/12/2026 o Worker `pln` passou a responder 503 (`service_limit`): o D1 `pln-db` leu 16,58 mi de linhas e gravou 268 mil em 24 h (limites do plano Free: 5 mi e 100 mil) com só 1.288 consultas. Medição em base sintética no volume real (`scripts/measure-d1-reads.mjs`) mostrou que cada abertura do Início lia ≈ 750 mil linhas: painel gerencial (`/api/dashboard` facets + overview, ≈ 322 mil cada), Carteira simples (`/api/receivables?section=summary`, ≈ 85 mil) e `/api/stats` (≈ 24 mil). O cache em memória existente (60 s a 5 min) quase nunca acerta, porque cada requisição pode cair num isolate novo. As 268 mil escritas batem com uma importação de carteira (38,5 mil linhas × tabela + 5 índices).

## Opções consideradas
1. **Cache persistente por posição imutável (tabela `read_cache` no D1)**: a carteira concluída e a base/seleção concluídas não mudam; o resultado de uma consulta depende só dos ids delas, dos filtros e da data. Guarda o JSON do resultado; acerto = 1 linha lida. Totais idênticos por construção. Sem binding nem serviço novo.
2. **Agregados materializados na importação (cubo por posição)**: elimina também a 1ª leitura, mas exige modelar cada indicador (contagens distintas de pedidos e grupos não somam), aumenta as escritas da importação (que já estouram o Free) e cria outra fonte a reconciliar.
3. **Workers KV / Cache API**: KV é outro binding com limite de 1.000 escritas/dia no Free; a Cache API não funciona em `*.workers.dev`.

## Decisão
Opção 1. `lib/read-cache.ts` (`persistentRead`) atrás do cache em memória em: painel gerencial (overview, facets e linhas), Carteira (summary, facets, ranking, linhas) e Carteira simples (summary, facets, matrix, titles). A chave é SHA-256 de `[versão, namespace, ids das posições, filtros, data de referência e dia corrente]`; o `owner_id` faz parte da chave primária. Falha do cache nunca quebra a leitura. Junto, a migração 0020 remove `portfolio_rows_owner_period`, prefixo exato de `portfolio_rows_analytics_cover` (−38,5 mil escritas por importação, leituras iguais).

## Consequências
- Positivas: aberturas repetidas do Início caem de ≈ 750 mil para ≈ 24 mil linhas (o que sobra é `/api/stats`, mutável); totais idênticos aos de antes em 21 rotas medidas.
- Negativas aceitas: a 1ª leitura de cada posição/filtro/dia continua cara (≈ 322 mil no overview); cada acerto falho grava 1 linha; resultados com mais de 1 MB não são guardados.
- Custos recorrentes: nenhum serviço novo. Linhas antigas expiram em 3 dias e são limpas em ~1/16 das gravações.
- O que revisar, e quando: se a 1ª leitura do dia ainda pesar, partir para a opção 2 (cubo) só para o overview comercial. Ao mudar o formato de qualquer resultado guardado, incrementar `READ_CACHE_VERSION`. Importar a carteira inteira (≈ 231 mil escritas) continua acima do limite diário de 100 mil escritas do plano Free.
