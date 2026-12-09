---
paths:
  - "**/financeiro/**"
  - "**/estoque/**"
  - "**/pedidos/**"
  - "**/vendas/**"
  - "**/carteira/**"
  - "**/compras/**"
  - "**/producao/**"
  - "**/faturamento/**"
  - "**/precificacao/**"
  - "**/custos/**"
  - "**/comissoes/**"
  - "**/posicoes/**"
  - "**/importac*/**"
  - "**/{money,dinheiro,moeda}*"
  - "lib/{finance,receivables,sales,portfolio,dashboard}-*"
  - "components/{finance,receivables,sales,portfolio,dashboard}/**"
  - "app/api/{finance,receivables,sales,portfolio,dashboard}/**"
  - "db/**"
  - "drizzle/**"
---

# Núcleo do ERP — dinheiro, carteira, estoque, pedidos, financeiro

## Dinheiro e números
- Tipos de marca: `Cents`, `Bps`, `Qty1000` (ex.: `type Cents = number & { readonly __brand: 'Cents' }`). Conversões só pelas funções de `packages/shared` (ex.: `parseBRL('1.234,56')` → `123456`).
- Proibido `parseFloat`/`Number()` em texto monetário digitado: a vírgula decimal quebra em silêncio (`parseFloat('1.234,56') === 1.234`).
- Proibido `Math.round` espalhado: use a função de arredondamento do projeto (modo definido e testado).
- Exibição: `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })`.
- Rateio com resíduo: R$ 100,00 em 3 parcelas = 33,34 + 33,33 + 33,33. Todo rateio tem teste.
- Totais somam centavos inteiros, nunca valores formatados ou floats.

## Posições, importações e dados de origem externa
- Fluxo: receber (upload ou integração) → parse → validação por linha (Zod) → prévia com erros → confirmação → gravação idempotente em lotes → relatório.
- Cada carga cria `posicoes/{id}` imutável: data de referência, origem, nome e hash do arquivo, linhas lidas, válidas, rejeitadas e imputadas, `importadoPor`, `importadoEm`. Reimportar o mesmo arquivo não duplica.
- Valor imputado (ex.: quantidade × preço quando o valor falta) é marcado na linha (`imputado: true` + motivo) e somado à parte no relatório; indicadores mostram quanto é estimado.
- Dado de origem externa não é editado na Central; ajuste local vive em camada separada e auditável.
- Na importação, calcule e grave os resumos que as telas usam (ex.: mês × empresa × grupo × coleção). A tela lê os resumos; as linhas só aparecem na tabela paginada.
- Reconciliação obrigatória: totais do resumo = soma das linhas da posição = totais informados pela origem, quando houver.
- XML de NF-e de compra: a chave de acesso é a chave de idempotência.

## Carteira
- O saldo a faturar tem fórmula escrita na ficha do indicador (em geral, vendido − faturado − cancelado/cortes). Se a origem não informa cancelamentos, a tela diz isso.
- Cada indicador declara o eixo de tempo (mês de entrega do pedido × mês de emissão da nota); eixos diferentes não se misturam no mesmo total sem aviso.

## Estoque (livro-razão)
- Movimentos imutáveis: `tipo`, `sku`/`materialId`, `qtd` com sinal, situação/local, `origem`, `refDoc`, `idempotencyKey`.
- Saldo materializado por SKU e local, atualizado na mesma transação do movimento; saldo negativo só com regra explícita.
- Reserva de pedido em transação: duas vendas não levam a mesma última peça.
- Remessa e retorno de facção movem entre "próprio" e "em poder de terceiros"; perdas e defeitos são movimentos com motivo.

## Pedidos e faturamento
- Máquina de estados única (confirmar os estados reais antes de criar); transições validadas no servidor.
- Snapshot de preço, desconto, cliente, condição e tributação no pedido.
- Faturamento parcial e devolução geram documentos vinculados; pedido faturado não é editado.

## Financeiro
- Título → parcelas → baixas. Baixa parcial e estorno vinculados; valor baixado não é editado.
- Juros, multa, desconto e tarifas em campos ou lançamentos separados.
- Competência × caixa; período fechado só reabre com registro de quem reabriu e por quê.
- Conciliação (banco, marketplace): chave → regra → manual; divergência visível, nunca ajuste silencioso.

## Controles administrativos
- Alçadas configuráveis: desconto, cancelamento, estorno, ajuste de estoque e pagamento acima do limite exigem aprovação registrada de papel superior.
- Segregação de funções: quem lança um pagamento não o aprova.
- Trilha de auditoria (`auditoria/{id}`) com antes e depois, autor e data para preço, limite de crédito, dados bancários, papéis e parâmetros fiscais.
- Relatórios de exceção: lançamentos fora do padrão, estornos, ajustes manuais e alterações retroativas.
- Todo KPI tem ficha (fórmula, filtros, fonte, eixo de tempo) e bate com a soma dos documentos de origem.
