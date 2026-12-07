# Exclusão de catálogos — validação

Data: 11/11/2026. Alteração limitada à opção de excluir catálogo na lista e no detalhe, usando o endpoint existente autenticado.

## Comportamento

- Cada cartão tem uma ação Excluir separada da ação de abrir o catálogo.
- O detalhe oferece Excluir catálogo na barra de ações.
- O diálogo identifica nome, cliente e quantidade de referências, informa que a exclusão é definitiva e explica a preservação do acervo e dos documentos comerciais.
- O foco inicial vai para Cancelar. Cancelar, Fechar e Esc retornam sem excluir; o foco volta ao botão de origem.
- Durante a requisição, o botão mostra Excluindo e os controles de saída ficam bloqueados. Uma referência síncrona impede requisições duplicadas.
- Somente após a resposta de sucesso a interface remove o cartão, atualiza contadores, fecha o detalhe correspondente e apresenta a confirmação. Respostas antigas de carregamento não sobrescrevem a lista atualizada.
- Erros permanecem visíveis no diálogo. Fechar a confirmação consulta novamente a lista para reconciliar o estado do servidor.

## Testes executados

| Verificação | Resultado |
| --- | --- |
| scripts/test-catalog-selection-store.mjs | 15/15 aprovados |
| scripts/test-sales-store.mjs | 28/28 aprovados |
| TypeScript | Sem erros |
| git diff --check | Sem erros |

Os dois novos casos exercitam diretamente deleteCatalog: outro usuário recebe 404 sem alterações; a exclusão autorizada remove o catálogo, seus itens e variações, preservando produtos, fotos, outros catálogos e operações duráveis. Uma segunda exclusão retorna 404. A suíte comercial existente cobre snapshots preservados após a exclusão da origem.

## Conferência no navegador

Na prévia local, com os registros fictícios DEMONSTRAÇÃO, foram conferidos o botão de cada cartão, a abertura do catálogo, o acesso pelo detalhe, a identificação do catálogo no diálogo, o cancelamento, Esc e a devolução do foco. A lista manteve seus quatro catálogos ao cancelar. A exclusão definitiva foi exercitada pelos testes isolados de armazenamento; não foi executada sobre catálogos de produção.

Evidências: [confirmação](pln-excluir-catalogo.png) e [ação no detalhe](pln-catalogo-acao-excluir.png).

A publicação é realizada depois desta validação pelo fluxo de empacotamento do projeto.
