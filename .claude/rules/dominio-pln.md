# Domínio PLN — contexto de negócio

<!-- Sempre carregado (sem `paths`). Corrija aqui o que divergir da operação real. -->

## Empresa, canais e sistemas
- PLN (PLANE WEAR): confecção de moda masculina em São Paulo; pode operar com mais de uma empresa (CNPJ).
- Canais: atacado B2B (lojistas, redes, representantes), Mercado Livre e Shopee.
- Sistemas: a Central concentra a gestão; parte dos dados vem do ERP que a fábrica está desenvolvendo (hoje por arquivo CSV, depois por integração direta). Dono de cada dado: mapa em `docs/ARQUITETURA.md`.

## Produto
- **Referência**: o modelo (ex.: camisa X), com coleção, NCM, ficha técnica e fotos.
- **SKU**: referência + cor + tamanho; unidade de estoque e de venda.
- **Grade**: tamanhos e proporção (ex.: P/M/G/GG = 1/2/2/1); o atacado costuma vender por grade ou pack fechado.
- **Ficha técnica**: materiais da peça (tecidos com consumo por peça; aviamentos como botões, zíperes, etiquetas, tags e embalagem), operações e custos.
- **Coleção/estação**: agrupador comercial e de planejamento.

## Comercial e carteira
- **Carteira**: pedidos vendidos ainda por entregar ou faturar. A tela Carteira mostra vendido, faturado e saldo a faturar por mês de entrega, em peças e em valor.
- **Posição**: fotografia da carteira numa data, carregada de arquivo (hoje CSV) ou da integração; a tela permite escolher a posição.
- **SALDOS (sobras)**: coleção tratada à parte, fora dos indicadores da Carteira.
- Filtros por empresa e por grupo econômico: confirmar no código a definição exata de cada um.
- Atacado: tabela de preço por cliente ou canal, pedido mínimo, condição de pagamento (ex.: 30/60/90), comissão de representante, romaneio de expedição.
- Marketplaces: anúncio e variação vinculados ao SKU; comissão, frete e tarifas reduzem o líquido; repasses são conciliados com os pedidos.
- Preço e margem por canal: custo (ficha técnica + mão de obra + facção + rateios) → tributos → taxas do canal → margem de contribuição.

## Produção
- **OP (ordem de produção)**: referência + grade + quantidades + etapas (corte, costura, acabamento, passadoria, embalagem).
- **Enfesto e corte**: tecido estendido em camadas e cortado pelo risco/encaixe; aproveitamento e perda pesam no custo.
- **Facção**: oficina terceirizada de costura. Gera remessa e retorno de industrialização, com tratamento fiscal próprio; o estoque fica "em poder de terceiros" enquanto está lá.
- **Lote/banho de tingimento**: a cor varia entre banhos do mesmo tecido; rastrear para não misturar na mesma OP.

## Estoque
- Situações: disponível, reservado, em produção, em facção (poder de terceiros), em trânsito, avariado.
- Matéria-prima (tecido em m ou kg; aviamentos em un.) separada de produto acabado.
- Inventário e ajuste sempre com motivo e usuário.

## Financeiro
- Títulos a pagar e a receber → parcelas → baixas (inclusive parcial), com juros, multa e desconto separados.
- Competência (DRE gerencial) ≠ caixa (fluxo de caixa); período fechado bloqueia lançamento retroativo.
- Conciliação bancária e de marketplace.

## Fiscal
- NF-e modelo 55: vendas B2B, remessas e retornos de facção, devoluções. XML de compra (DF-e) alimenta matéria-prima e contas a pagar.
- Regime, CFOP, CST/CSOSN, NCM e alíquotas são parametrizados e validados pelo contador; o sistema aplica, não decide.
- Quem emite cada nota (Central ou ERP da fábrica) segue o mapa de sistemas. Reforma Tributária (IBS/CBS) em transição: ver `.claude/rules/fiscal-nfe.md`.

## Pessoas e acesso
- Contas criadas pelo administrador. Papéis sugeridos: admin, financeiro, comercial, produção, expedição, leitura (confirmar os reais).
