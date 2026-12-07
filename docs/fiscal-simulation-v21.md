# Faturamento de teste — núcleo local v21

## O que foi implementado

O núcleo de `lib/fiscal-simulation.ts` faz cálculos determinísticos a partir dos valores digitados, sem banco, chamadas de rede, certificado, emissão de XML, SEFAZ ou lançamento financeiro. A interface pode utilizá-lo inteiramente no navegador. Não modifica cadastro fiscal, documentos importados, títulos, carteira ou quaisquer saldos.

O perfil de teste é **Lucro Real declarado pelo usuário**, separado de **CRT 3 — Regime Normal**. Um não é deduzido do outro. Os códigos fiscais são metadados para comparação e preparação; validação de formato não representa validação fiscal, consulta cadastral ou confirmação do enquadramento. O leiaute oficial usado como referência conceitual é o [MOC NF-e/NFC-e](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/Leiaute.html).

## Contrato puro

- `simulateFiscalDocument(input)` retorna `FiscalSimulationResult` ou lança `FiscalSimulationError` com `message` e `issues[{path,message}]`.
- `createFiscalSimulationExport(input)` retorna objeto JSON serializável completo.
- `serializeFiscalSimulation(input)` retorna o JSON formatado.
- Os tipos e nomes dos 12 grupos estão em `lib/fiscal-simulation-types.ts`.

A entrada registra empresa, direção de entrada/saída, contraparte, contexto da operação e até 200 itens. O contexto aceita data real, UF e código de município de origem/destino, finalidade de 1 a 6, natureza da operação, consumidor final, situação do contribuinte e confirmação comercial declarada. Esses campos não alteram automaticamente preços, bases, alíquotas ou direitos a crédito.

Cada item possui identificador, nome, referência opcional, quantidade, preço unitário em centavos e desconto. NCM (8 dígitos), CFOP (4), CEST (7), origem (1), CST de ICMS/IPI/PIS/COFINS (2), cEnq/IPI (3), CST IBS/CBS (3) e cClassTrib (6) são preservados como texto, inclusive zeros à esquerda. Campos vazios permanecem vazios. O sistema não afirma que os códigos existem, estão vigentes ou são compatíveis entre si.

## Dinheiro e arredondamento

Valores monetários de entrada são centavos inteiros seguros de JavaScript. Quantidades são texto decimal com até **3 casas**, ponto ou vírgula, sem separador de milhar. Alíquotas são percentuais textuais com até **4 casas**, no intervalo de 0 a 100. Não são aceitos notação científica, valores negativos, `NaN`, infinitos ou números que percam precisão.

Multiplicações e somas intermediárias usam `BigInt`. O valor do item é quantidade × preço unitário, arredondado para centavos pela regra decimal de metade para cima. O desconto não pode ultrapassar o valor bruto do item. Quantidade deve ser positiva; preço zero é permitido como dado explícito de teste, sem concluir gratuidade ou isenção.

O **total básico do documento** é:

`soma dos itens líquidos − desconto adicional do documento + frete + seguro + outras despesas`

Desconto adicional é separado do desconto já informado por item e não pode superar a soma líquida dos itens. Toda soma e multiplicação verifica overflow antes de converter o resultado para `number`.

Essa composição é identificada como total **básico**: não certifica o `vNF` oficial nem implementa todos os grupos, inclusões, exclusões ou regras de arredondamento da NF-e. Os tributos calculados ficam separados e nunca são adicionados automaticamente ao preço, evitando contagem dupla de tributos eventualmente já embutidos.

## Tributos manuais e limites do modelo

Os 12 grupos separados são ICMS, IPI, PIS, COFINS, ICMS-ST, FCP, FCP-ST, FCP destino, DIFAL, IBS estadual, IBS municipal e CBS. Cada grupo possui **sua própria base em centavos e alíquota manual**. A base não é copiada do preço ou do total do documento; nenhuma alíquota é sugerida automaticamente pelo regime, UF, NCM ou CFOP.

Ambos os campos vazios significam tributo **não informado**, com base, alíquota e valor `null`. Informar apenas um deles produz erro; base zero e alíquota zero são entradas explícitas diferentes de ausência de informação.

O cálculo de cada grupo é somente `base × percentual / 100`, arredondado a centavos. Em DIFAL, o percentual corresponde à **diferença efetiva informada pelo usuário**. O núcleo não determina alíquota interna/interestadual, partilha, cálculo por dentro, crédito, redução, MVA ou obrigação tributária oficial. ICMS-ST e os demais grupos também não possuem motor legal próprio: o resultado é a multiplicação do parâmetro fornecido.

A soma dos grupos é **meramente informativa**: pode reunir bases sobrepostas ou situações que não devem ser somadas na apuração. Não é imposto a recolher, crédito aproveitável, débito legítimo ou acréscimo automático ao documento. Não calcula IRPJ/CSLL do Lucro Real nem produz DARF.

As [regras oficiais de validação NF-e](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/RegrasDeValidação.html) contêm condicionantes e exceções por operação e classificação. Esta versão deliberadamente não aplica um cenário tributário universal nem um preenchimento padrão de IBS/CBS de 2026. Parametrização com vigência e regras de exceção permanece fora deste núcleo.

## JSON e identificação inequívoca

O JSON inclui entrada normalizada, contexto, itens, tributos, totais, explicações e:

```json
{
  "schema": "pln.fiscal-simulation.v1",
  "documentType": "SIMULATION_NOT_NFE",
  "simulation": {
    "fiscalValidity": {
      "isNfe": false,
      "authorized": false,
      "taxAssessment": false,
      "officialVnfCertified": false,
      "taxEntitlementValidated": false
    }
  }
}
```

O arquivo é uma **simulação local**, não uma NF-e, autorização, apuração ou emissão em homologação. Também não comprova a situação atual de qualquer nota. O exportador não inclui timestamp automático e é determinístico para a mesma entrada; não exige serviço externo para baixar o resultado.

## Verificação

`scripts/test-fiscal-simulation.mjs` carrega apenas os dois módulos locais, recusando dependências de banco/plataforma/rede. Os 15 cenários cobrem centavos exatos, quantidade fracionária, arredondamento, preço zero, ausência versus zero de tributo, 12 grupos, não adição ao preço, descontos, overflow, códigos preservados, contexto, perfil declarado, não mutação da entrada e exportação JSON com identificação não fiscal.

Dados de teste são sintéticos. A suíte verifica aritmética e contrato, não certifica conformidade tributária. Integração visual, build e eventual publicação são etapas separadas conduzidas pelo agente principal.

Resultado local desta entrega: **15/15 cenários passaram** e `tsc --noEmit` passou, incluindo exportação e reimportação do JSON sem perda de campos definidos.
