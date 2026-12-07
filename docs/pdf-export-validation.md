# Validação do catálogo editorial em PDF

Verificação local realizada em 10/11/2026 com dados demonstrativos. O escopo deste relatório é o gerador real de PDF, seu cliente de carregamento e a diagramação renderizada. Os testes automatizados de cliente usam adaptadores de rede e canvas; não substituem a conferência do download no navegador da aplicação.

## Resultado funcional

- Exportação direta de binário PDF, sem `window.print()` ou captura de página como imagem.
- A4 vertical, logo oficial carregado pelo cliente, Inter incorporada e texto selecionável.
- Fichas com zero a quatro fotos; seleção explícita, capa e ordem independentes por catálogo.
- Fotos removidas permanecem identificadas como indisponíveis. Seleção vazia intencional não recebe outra foto como substituição.
- Tabela de cores, observações e quantidades; observação omitida quando vazia; subtotal por referência e resumo comercial final.
- Quantidades legadas ou parciais identificadas como não informadas. A soma parcial não recebe o título de total geral.
- Texto longo e tabelas extensas continuam em novas páginas com identificação da referência e cabeçalho da tabela.
- Referências numéricas, sufixos `@`/`#`, acentos, observações e quantidades preservados.

## Testes reproduzíveis

```sh
node scripts/test-catalog-pdf.mjs
node scripts/test-catalog-pdf-client.mjs
python3 scripts/check-catalog-pdf-layout.py
```

O gerador passou em **11 testes**: metadados e fotografias, textos extensos, 200 referências, cancelamento antes e durante carregamento, exemplo de 440 peças, quantidades parciais, grids de zero a quatro fotos, seleção removida, variações extensas, dados inválidos e capacidade de 10.000 variações.

O cliente passou em **8 testes**: repetição de erro transitório 503, tratamento de 404, interrupção por 401/403 ou HTML de login, snapshot imutável, fotos selecionadas removidas, cancelamento, otimização limitada de imagens grandes e encerramento por tempo limite quando o codificador não conclui.

O exemplo comercial confirmou **4 referências, 5 variações e 440 peças**, com subtotal de **200 peças** para A1341. O ensaio misto confirmou **350 peças informadas e 2 referências com quantidade pendente**.

O verificador geométrico examinou sete documentos completos e encontrou **zero violações de margens ou da área reservada ao rodapé**. A lista exata de documentos, páginas e palavras está em `pdf-layout-metrics.json`.

## Evidência visual

As páginas foram convertidas com Poppler e inspecionadas após os ajustes. Foram conferidos grids com uma, duas, três e quatro fotos, proporções diferentes, subtotal, continuação de uma observação comercial extensa e resumo final.

- `pdf-editorial-ficha.png`: ficha com quatro fotografias selecionadas.
- `pdf-editorial-continuacao.png`: observação de variação continuada com identificação e cabeçalho.
- `pdf-editorial-resumo.png`: seleção de 440 peças com subtotais e total.

Os quadros coloridos são imagens técnicas de teste para conferir proporção e composição; não representam produtos do acervo real. Na aplicação, o cliente utiliza as fotografias autorizadas da referência e o SVG oficial da PLN.

## Capacidade medida

| Dimensão | Resultado registrado |
|---|---:|
| Referências | 200 |
| Variações comerciais | 10.000 |
| Fotos JPEG incorporadas, sequenciais | 200 |
| Dimensões de cada fixture | 933 × 1400 px |
| Bytes de cada JPEG | 280.518 |
| Páginas finais | 1.001 |
| Bytes do PDF | 59.401.843 |
| Duração da geração | 41.778 ms |
| Pico de memória residente do processo durante geração | 810.500 KiB |

Ambiente: Node v24.22.1. As 10.000 variações apareceram nas fichas e no resumo, totalizando 20.000 ocorrências e **255.000 peças**. A massa usou a mesma imagem técnica em 200 endereços distintos; a medição contempla 200 incorporações, sem paralelismo de fotos. Os dados brutos estão em `pdf-capacity-metrics.json`.

Esse ensaio não mede rede, decodificação de originais no navegador nem o cenário de 800 fotografias. O consumo observado corresponde a um documento extremo de mil páginas e exige um ambiente de desktop com memória disponível. Não deve ser apresentado como garantia de desempenho em celulares ou em qualquer navegador.

## Confiabilidade e decisões

As fontes Inter completas são incorporadas uma vez por documento. A incorporação parcial permanece desativada porque o conjunto atual apresentou perda de contornos de glifos. A ativação direta de `tnum` também apresentou divergência de métricas e foi descartada após a inspeção; os algarismos das colunas numéricas são posicionados em avanços iguais sem alterar a modelagem da fonte.

A exportação captura uma cópia dos dados antes de começar. Validações e totais usam os mesmos utilitários comerciais da aplicação. Alterações posteriores no catálogo não modificam páginas de uma geração em andamento.

As fotos são carregadas em sequência nas rotas autenticadas do próprio acervo. O cliente limita cada requisição e etapa de imagem a 15 segundos por padrão; somente falhas transitórias recebem uma segunda tentativa. Autenticação inválida interrompe o arquivo. A geração completa recebe prazo proporcional ao volume, de 180 a 600 segundos, com cancelamento disponível e parâmetros de tempo configuráveis no cliente.

Imagens principais partem de até 1400 px e complementares de até 900 px, sem ampliar fotos pequenas. Uma meta de 64 MiB para o conjunto de imagens distribui compressão conforme a quantidade de fotos, com prioridade para as principais. A otimização respeita pisos de qualidade e resolução, portanto essa meta é indicativa e não um corte que descarta fotografias. Imagens complexas podem ultrapassá-la. Canvas e URLs temporários são liberados; a biblioteca PDF mantém os dados incorporados necessários à serialização.

Os PDFs e massas completos permanecem em `outputs/pdf-qa/`, fora do versionamento. Nenhum dado comercial real foi criado ou alterado por esses ensaios.
