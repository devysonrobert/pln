# Validação dos PDFs do atendimento direto

**Data:** 11/11/2026. **Ambiente:** prévia local, com dados fictícios de demonstração.

Foram inspecionados os arquivos efetivamente baixados pelo navegador após o fluxo de criação, edição, gravação e geração do catálogo:

- `/workspace/shared/pln-direct-sales-qa/proposta-direta.pdf`
- `/workspace/shared/pln-direct-sales-qa/catalogo-do-atendimento.pdf`

## Proposta comercial

O PDF tem uma página A4 e preserva o código **PR-0414E4F13F7B4CF1**, a revisão **3**, o título **DEMONSTRAÇÃO · Seleção Inverno 2027** e o nome livre **DEMONSTRAÇÃO · Cliente avulso**.

| Referência | Cor | Quantidade | Preço unitário | Total |
| --- | --- | ---: | ---: | ---: |
| A1341 | Preto | 110 | R$ 35,90 | R$ 3.949,00 |
| A1333 | Branco | 80 | R$ 39,90 | R$ 3.192,00 |
| A1333 | Areia | 40 | R$ 39,90 | R$ 1.596,00 |
| QAUP1002 | Cinza | 10 | R$ 20,00 | R$ 200,00 |

A conferência independente com aritmética decimal confirmou **240 peças**, subtotal de **R$ 8.937,00**, desconto de **5% / R$ 446,85**, frete de **R$ 250,00** e total de **R$ 8.740,15**. Não há linha comercial Off-white, quantidade antiga de 120 para A1341, campos vazios de cadastro ou indicação vazia de catálogo de origem.

## Catálogo do atendimento

O PDF **DEMONSTRAÇÃO · Catálogo do atendimento** tem quatro páginas A4: três fichas de produto e um resumo comercial. Mantém as três referências, quatro variações e 240 peças da proposta salva. Foram identificadas **seis imagens de produto**, distribuídas em quatro para A1341, uma para A1333 e uma para QAUP1002, além dos logotipos de cabeçalho.

A seleção comercial de A1341 é **Preto / 110 peças**. A palavra **Off-white** aparece somente no campo informativo **Cores do acervo**, sem ser incluída na seleção ou nos totais. As **120 peças** de A1333 correspondem corretamente a Branco 80 + Areia 40.

## Integridade visual

A página da proposta e a primeira e última páginas do catálogo foram renderizadas e inspecionadas visualmente. Títulos, colunas, imagens, quantidades, totais e rodapés estão legíveis, sem cortes ou sobreposição. A inspeção geométrica de todas as cinco páginas encontrou **zero caracteres fora dos limites da página**. Nenhum PDF foi modificado durante a conferência.

**Resultado:** PDFs baixados aprovados para o fluxo validado.
