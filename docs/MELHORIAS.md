# Backlog de melhorias

> Mantido pelo Claude (`/auditar-existente` e seção **Onde melhorar** dos relatórios). Prioridade: impacto × esforço, com riscos de dados e de segurança primeiro. Status: Aberto, Em andamento, Feito, Descartado, A verificar.

## Comercial › Carteira (análise da captura de tela de 09/12/2026; confirmar no código)

| ID | Onde | Problema (evidência) | Impacto | Esforço | Recomendação | Status |
|---|---|---|---|---|---|---|
| M-001 | Carteira, cartões de KPI | O saldo a faturar é exatamente vendido − faturado: R$ 36.846.383,65 − R$ 28.904.862,45 = R$ 7.941.521,20, e 1.607.842 − 1.276.217 = 331.625 peças. Ou cancelamentos e cortes não são abatidos, ou o "vendido" já vem líquido deles, e a tela não diz qual. | Alto, se o saldo estiver superestimado (produção e caixa) | P para confirmar; M para modelar | Confirmar a definição com a origem. Se existir cancelado, modelar e exibir saldo = vendido − faturado − cancelado, com ficha do indicador e teste de reconciliação | Aberto |
| M-002 | Carteira, bloco da posição | Posição de 11/11/2026 exibida em 09/12/2026 (28 dias) sem alerta de idade | Alto (decisão com dado velho) | P | "Posição de 11/11/2026 · há 28 dias", com alerta acima do limite; sincronização automática quando houver integração direta | Aberto |
| M-003 | Carteira, cartão Vendidos | O valor vendido é calculado como quantidade × preço unitário quando falta no CSV, sem mostrar quantas linhas nem quanto foi estimado | Médio a alto | P | Marcar as linhas imputadas na importação; mostrar "inclui R$ X estimados em N linhas"; relatório da importação | Aberto |
| M-004 | Carteira, cartão Faturados | O faturado é distribuído pelo mês de entrega do pedido, não pelo mês da nota, e diverge do que o financeiro e o fiscal enxergam | Médio | M | Alternar o eixo (mês de entrega × mês de faturamento), com o eixo escrito no cartão | Aberto |
| M-005 | Carteira, aba SALDOS | "SALDOS (Sobras)" e "Saldo a faturar" usam a mesma palavra com sentidos diferentes; sobras modeladas como coleção | Médio | P (rótulo) a M (modelo) | Renomear para "Sobras"; atributo próprio (ex.: `tipoCarteira`) em vez de coleção fictícia; opção "Tudo" | Aberto |
| M-006 | Carteira, layout | Posição, abas e filtros ocupam quase metade da altura; na janela de 1290 × 1015 px nada aparece abaixo dos KPIs | Médio | P | Filtros numa linha com chips e "Mais filtros"; posição compacta no cabeçalho; tendência e tabela acima da dobra | Aberto |
| M-007 | Carteira, KPIs | Cifras em milhões com centavos, sem comparação (posição anterior, meta) e sem % faturado (78,45% do valor; 79,37% das peças) | Médio | P | "R$ 36,8 mi" com o exato no tooltip; % faturado; variação contra a posição anterior; preço médio por peça (R$ 22,92 no vendido) | Aberto |
| M-008 | Carteira, ações | "Importar CSV" é a ação principal (botão preto) de uma tela de consulta; "Atualizar" não diz se recarrega a tela ou busca nova posição; ícone sem rótulo ao lado do seletor | Médio | P | Importação numa área administrativa restrita por papel; rótulos explícitos; ação principal = analisar ou exportar | Aberto |
| M-009 | Identidade do produto | Janela "PLN Referências — Acervo e Catálogos", menu "ERP PLN · Gestão têxtil" e projeto "PLN Central de Gestão" | Baixo | P | Nome único no título, manifest, menu e login | Aberto |
| M-010 | Carteira, custo e desempenho | (09/12: verificado. Não há Firestore; no D1, aberturas repetidas passaram a vir do `read_cache`, ADR 0001. Resta a 1ª leitura do dia, ver M-013.) Se as ~38 mil linhas da posição forem lidas a cada abertura, custo e lentidão crescem com o uso | A verificar | M | Pré-agregar por posição (mês × empresa × grupo × coleção) na importação; linhas só na tabela paginada | A verificar |
| M-011 | Carteira, acessibilidade | Textos auxiliares em cinza-claro (notas dos cartões, avisos) podem ficar abaixo do contraste AA | Baixo | P | Medir o contraste e ajustar o token de texto secundário | A verificar |
| M-012 | Menu lateral | Grupo e item ativos destacados ao mesmo tempo (fundo, borda e barra) | Baixo | P | Destacar só o item ativo | Aberto |

## Custo de leitura e escrita do D1 (medição de 09/12/2026, `scripts/measure-d1-reads.mjs`)

| ID | Onde | Problema (evidência) | Impacto | Esforço | Recomendação | Status |
|---|---|---|---|---|---|---|
| M-013 | `lib/dashboard-store.ts` `commercialOverview` | 1ª leitura do dia do painel gerencial lê ≈ 322 mil linhas: CTE materializada de ≈ 31 mil linhas relida por 5 agregações; a data de hoje entra na chave só por causa de `lateBalanceCents` | Médio (≈ 6% do limite Free por dia e por filtro novo) | M | Separar o saldo atrasado numa consulta própria e cachear o resto por posição; ou cubo por posição gerado na importação | Aberto |
| M-014 | Importação da carteira (`portfolio_rows`) | 38,5 mil linhas geram ≈ 231 mil escritas (tabela + 4 índices; antes 270 mil com 5). No plano Free (100 mil/dia) uma importação completa não cabe | Alto no Free | M | Workers Paid; ou reavaliar `portfolio_rows_facets_cover` e `portfolio_rows_owner_reference` com medição de leitura | Aberto |
| M-015 | `lib/catalog-store.ts` `getStats` (Início) | ≈ 24 mil linhas por abertura (conta produtos, fotos e produtos sem foto), sem cache porque o acervo muda | Baixo a médio | P | Contadores materializados atualizados na mesma escrita de produto/foto, ou cache curto com versão do acervo | Aberto |
