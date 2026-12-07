# PDF — tema claro neutro

Atualização visual validada em 11/11/2026.

## Paleta

- Texto e ênfases: `#20242B`.
- Texto secundário: `#67717E`.
- Divisórias: `#E5E7EB`.
- Superfícies auxiliares: `#F6F7F9`.
- Fundo: branco.

Os títulos, códigos de referência, cabeçalhos, subtotais e total geral passaram de verde para grafite. A constante `GREEN` foi substituída por `HEADING`. Logo, medidas, espaçamentos, tipografia, paginação e cálculos foram preservados.

## Verificação

Executado somente o cenário representativo existente:

```sh
PDF_TEST_FILTER='commercial example' node scripts/test-catalog-pdf.mjs
```

Resultado: **1/1 teste aprovado**, com quatro fichas, cinco variações, cinco páginas e total de **440 peças**. A página de resumo foi renderizada e inspecionada em `pdf-light-theme.png`; texto, linhas e preenchimentos estão em tons neutros legíveis, sem mudança de composição.

Uma comparação programática com o arquivo no HEAD confirmou que a alteração se restringe às constantes de cor e à renomeação de `GREEN` para `HEADING`. `git diff --check` não identificou erros. O ensaio de 10.000 variações não foi repetido por se tratar de alteração de paleta.

O PDF demonstrativo permanece em `outputs/pdf-qa/catalogo-comercial-440-pecas.pdf`, fora do versionamento. O teste usa a marca textual de fallback; o carregamento do SVG oficial na aplicação não foi modificado.
