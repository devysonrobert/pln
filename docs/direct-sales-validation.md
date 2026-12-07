# Atendimento direto — validação da entrega

**Data:** 11/11/2026. **Aplicação:** PLN — Acervo, catálogos e comercial.  
**Ambiente de validação:** prévia local, com registros fictícios identificados como **DEMONSTRAÇÃO**. Nenhum dado de produção foi criado ou alterado durante os testes.

## Resultado implementado

A proposta começa pelo nome do cliente e pela seleção de peças do acervo. O cadastro no CRM e a existência de um catálogo anterior deixaram de ser pré-requisitos. O nome livre é preservado no atendimento, sem criar automaticamente um cliente cadastrado.

O formulário permite buscar referências por código ou nome, visualizar a foto da peça e preencher cores, quantidades, preços e observações na mesma composição. O resumo financeiro acompanha a edição, inclusive desconto e frete. Campos incompletos permanecem como pendências; ausência de preço não é confundida com preço zero.

Depois de salvar, a ação **Gerar catálogo** cria uma apresentação a partir das referências, cores e quantidades daquela versão salva, com as fotos disponíveis no acervo. **Os preços e as condições comerciais permanecem na proposta.** Alterações pendentes precisam ser salvas antes de gerar o catálogo ou baixar os documentos.

Propostas já gravadas permitem corrigir o nome do cliente e adicionar, editar ou remover variações enquanto estiverem em uma etapa editável. Pedidos e propostas aprovadas mantêm suas restrições de edição. O acesso pelo catálogo existente continua disponível como uma forma opcional de trazer peças para o atendimento.

## Verificações automatizadas

| Conjunto | Testes aprovados | Cobertura relevante |
| --- | ---: | --- |
| Armazenamento comercial | 28 | Proposta direta, compatibilidade anterior, nome sem CRM, edição de itens, isolamento de dados, revisões, concorrência e validação financeira |
| Geração de catálogo da proposta | 14 | Seleção da versão salva, referências e variações, validações, limites e repetição segura de tentativas |
| Exportação comercial | 13 | PDF/CSV, proposta direta, preservação dos valores e consistência da leitura |
| Modelo de edição da interface | 11 | Totais durante a edição, diferenças sobre páginas carregadas, adição/remoção, valores nulos e zero, desconto e precisão numérica |
| **Total** | **66** | **Todos aprovados** |

Também passaram a verificação de tipos do TypeScript e `git diff --check`.

O build de produção será executado pelo helper de publicação. Este relatório não declara build ou implantação concluídos.

## Fluxo conferido no navegador

1. Iniciada uma nova proposta com o nome livre do cliente, sem registro prévio no CRM e sem catálogo de origem.
2. Selecionadas peças diretamente no acervo, com suas fotos visíveis. A composição inicial continha **2 referências, 3 cores e 300 peças**.
3. Gravada a proposta e retomada sua edição. Foram corrigidos o nome do cliente e as linhas comerciais, incluindo remoções e adições.
4. Confirmada a composição final de **3 referências, 4 cores e 240 peças**.
5. Reaberto o documento para verificar a persistência do nome, itens, quantidades e valores.
6. Conferida a lista de clientes: permaneceu com **1 cliente cadastrado**, sem criação de um novo registro a partir do nome livre.
7. Gerado e aberto o catálogo do atendimento. Os PDFs da proposta e do catálogo foram efetivamente baixados pelo navegador e conferidos.

### Valores finais conferidos

| Referência | Cor | Quantidade | Preço unitário | Total da linha |
| --- | --- | ---: | ---: | ---: |
| A1341 | Preto | 110 | R$ 35,90 | R$ 3.949,00 |
| A1333 | Branco | 80 | R$ 39,90 | R$ 3.192,00 |
| A1333 | Areia | 40 | R$ 39,90 | R$ 1.596,00 |
| QAUP1002 | Cinza | 10 | R$ 20,00 | R$ 200,00 |
| **Total** | **4 cores** | **240** | | **R$ 8.937,00** |

| Componente | Valor |
| --- | ---: |
| Subtotal dos itens | R$ 8.937,00 |
| Desconto de 5% | R$ 446,85 |
| Frete | R$ 250,00 |
| **Total da proposta** | **R$ 8.740,15** |

## PDFs e evidências visuais

- **Proposta comercial:** 1 página A4, com o nome livre do cliente, as quatro linhas comerciais e os totais conferidos.
- **Catálogo do atendimento:** 4 páginas A4, contendo três fichas de produto e um resumo; **6 fotos de produto** distribuídas entre as referências.
- Os arquivos baixados foram inspecionados visualmente e conferidos por extração de texto e aritmética decimal. A inspeção geométrica das cinco páginas identificou **zero caracteres fora dos limites da página**.
- Fotografias ilustram a referência do acervo; a seleção de cores e quantidades é apresentada nos campos comerciais próprios.

Evidências da interface:

- [Proposta direta](pln-proposta-direta.png)
- [Catálogo do atendimento](pln-catalogo-do-atendimento.png)
- [Conferência detalhada dos PDFs baixados](direct-sales-pdf-validation.md)

## Limites e comportamento verificados

- Cada proposta aceita até **200 referências**. A criação apresenta quatro cartões por página e até doze variações por cartão de cada vez, preservando os demais itens da seleção.
- A edição dos itens de uma proposta salva aceita até **100 alterações por gravação**. Após a gravação, a interface consulta novamente as linhas persistidas.
- Os totais financeiros são calculados em centavos inteiros, com arredondamento do desconto uma única vez sobre o subtotal completo. A prévia de documentos paginados considera o agregado salvo e as alterações locais.
- Durante inclusões ou remoções ainda não salvas, a contagem de referências do cabeçalho é identificada como quantidade **salva**; ela não representa uma contagem inferida das páginas não carregadas.
- A busca oculta resultados anteriores imediatamente quando a consulta ou a página muda, incluindo o intervalo de espera antes da nova requisição. Pressionar Enter no campo de busca não grava a proposta.
- A geração do catálogo utiliza uma identidade de tentativa para evitar duplicação em novas tentativas da mesma operação. Ela preserva a proposta e exige que a versão selecionada continue válida.
- O layout tem regras responsivas, mas **não houve teste em dispositivo móvel físico** neste turno.

**Conclusão da validação local:** o fluxo de atendimento direto, edição, persistência, geração de catálogo e download dos dois PDFs passou pelas verificações descritas. A etapa de build e publicação permanece separada deste resultado.
