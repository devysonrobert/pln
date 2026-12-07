# V14 — cores nos catálogos e exportação da biblioteca

Data: 12/11/2026.

## Alterações

- Corrige a interpretação de `color_snapshot_json = NULL` em catálogos antigos: é uma associação ainda não resolvida, não uma decisão de ocultar a amostra.
- Completa associações seguras na leitura, respeitando coleção e vínculos de tecido, sem escrever no banco ou alterar a revisão do catálogo.
- Mantém amostras reais já salvas. Ocultação explícita usa `colorSnapshotDisabled` e o marcador JSON `{disabled:true}`, na coluna existente, sem migração.
- Normaliza apenas rótulos completos de estação/ano. Não converte intervalos nem adivinha uma coleção.
- Aceita ocorrências repetidas somente quando Pantone e HEX concordam. Não converte códigos Pantone nem estima cores novas.
- Adiciona filtro de tecido e **Baixar PDF** à Biblioteca de cores. **Resultado dos filtros** usa exatamente os critérios da tela; **Biblioteca completa** usa todas as cores ativas.
- Exporta uma cópia transitória, sem criar tabelas nem modificar a biblioteca. Cores sem tecido associado permanecem no PDF completo, identificadas por coleção.
- Mantém o layout do catálogo, fotos, quantidades e opções de observação.

## Verificação automatizada

Executados e aprovados nesta alteração:

- `scripts/test-catalog-colors.mjs`: correspondência, nulidade antiga, duplicidades equivalentes, ambiguidades e opções explícitas.
- `scripts/test-color-store.mjs`: importação, resolução canônica, persistência, escopo do proprietário e leitura sem alteração da revisão.
- `scripts/test-catalog-selection-store.mjs`: salvamento completo de catálogos.
- `scripts/test-catalog-commercial.mjs`: quantidades e combinação de seleções.
- `scripts/test-sales-catalog.mjs`: proposta para catálogo.
- `scripts/test-color-library-export.mjs`: nove verificações de filtros, biblioteca completa, agrupamentos, ausência de vínculos e PDFs gerados.
- `scripts/test-color-export.mjs`: compatibilidade da exportação de tabelas existentes.
- `scripts/test-catalog-color-pdf.mjs`: seis cenários com inspeção dos operadores de preenchimento do PDF. Inclui MARSALA e PRETO em três coleções, escolha sem amostra com cartela opcional, versão congelada e ausência ambígua de coleção.
- TypeScript e `git diff --check`.

O caso A1018 com MARSALA 300 + PRETO 300 conserva 600 peças. Em Inverno 2026, o PDF usa `#73282D` e `#000000`, com o Pantone cadastrado `19-1534 TPG` para MARSALA. A verificação lê preenchimentos vetoriais reais, não somente texto.

## Verificação da interface

Ambiente local de teste, com 46 cores e dados demonstrativos; nenhum registro comercial de produção foi alterado para os testes.

1. Biblioteca: filtro `1/2 MALHA` + `Inverno 2026` apresentou duas cores associadas e exportou um PDF de uma página com MARSALA e CARAFE; nenhuma cor de outra coleção foi incluída.
2. A opção Biblioteca completa ignorou os filtros ativos e baixou as 46 cores em três páginas. As 44 cores sem vínculo de tecido no ambiente local permaneceram identificadas no documento.
3. Um catálogo demonstrativo com amostras SQL NULL foi aberto sem salvamento. MARSALA de Alto Verão 2027 apareceu preenchida na tela como RGB(84, 37, 45).
4. O PDF baixado pela interface, com quatro referências demonstrativas e resumo, teve cinco páginas. A amostra de MARSALA da página 3 possui preenchimento `#54252D`, Pantone presente e total comercial preservado em 440 peças.
5. PDFs completo, filtrado e de regressão foram renderizados e inspecionados para conferir amostras, textos e paginação.

## Limites intencionais

- Cores de mesmo nome com tonalidades divergentes exigem contexto suficiente ou seleção explícita em Cores da apresentação.
- O filtro de tecido depende dos vínculos cadastrados em Tecidos e cores. Não presume que toda cor esteja disponível em todo tecido.
- PDFs já baixados são arquivos estáticos; a correção aparece ao gerar um novo arquivo pelo catálogo atualizado.
- Amostras digitais reproduzem os valores cadastrados; não constituem certificação colorimétrica de tela, impressão ou tecido.
