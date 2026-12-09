---
name: painel
description: Projeta e implementa painéis e KPIs da PLN Central (carteira, vendas por canal, margem, giro de estoque, produção, contas a pagar e a receber, fluxo de caixa), com ficha de cada indicador, dados pré-agregados de baixo custo, reconciliação e layout minimalista. Use ao criar ou alterar dashboards, relatórios gerenciais ou indicadores.
argument-hint: "[tema do painel]"
---

# Painel: $ARGUMENTS

## 1. Decisões que o painel apoia
Liste de 3 a 5 decisões (ex.: "o que produzir ou repor esta semana?"). Indicador que não apoia decisão sai.

## 2. Ficha de cada KPI
| Campo | Exemplo |
|---|---|
| Nome | Saldo a faturar |
| Fórmula | vendido − faturado − cancelado (confirmar com a origem) |
| Fonte e dono | posição da carteira (ERP da fábrica) |
| Eixo de tempo | mês de entrega do pedido |
| Filtros | empresa, grupo econômico, coleção, período |
| Comparação | posição anterior, mesmo período do ano anterior, meta |
| Valores estimados | quantos e quanto (ex.: linhas com valor imputado) |
| Dono | quem age quando o indicador piora |

Registre as fichas na spec. Fórmula ambígua que muda valor financeiro vira pergunta ao Zé, com a sua recomendação.

## 3. Estratégia de dados (custo)
- Operacional (posição atual, mês corrente): documentos de resumo gravados na importação ou por Function (ex.: `resumos/{empresaId}_{posicaoId}`); a tela lê poucos documentos.
- Histórico e analítico pesado: exportação para BigQuery e consultas lá; nunca varrer coleções no cliente.
- Documente: leituras por abertura, frequência de atualização e atraso aceitável.
- Reconciliação: teste que compara o resumo com a soma das linhas num cenário conhecido.

## 4. Layout
KPIs (4 a 6) → tendência → composição ou ranking → tabela detalhada com drill-down e exportação CSV. Filtros globais numa linha no topo, refletidos na URL; conteúdo principal acima da dobra. Siga `.claude/rules/frontend-ui.md`.

## 5. Estados e confiança
Cada bloco com loading, vazio e erro próprios; data da posição e idade do dado visíveis, com alerta acima do limite; dado parcial ou estimado sinalizado. Nunca zero no lugar de erro.

## 6. Entrega
Fichas dos KPIs, estimativa de custo, telas em 375 px e 1440 px, testes de reconciliação e `/revisar` com `auditor-dados` e `designer-ui`.
