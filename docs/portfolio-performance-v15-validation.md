# V15 — estabilidade e carregamento da Carteira

Data: 13/11/2026. Posição de referência: `DEV64399.csv`, 11/11/2026, 38.526 linhas.

## Problema observado

O usuário relatou travamentos e apresentou a busca `a1483` com erro geral. A consulta dos registros de produção confirmou respostas HTTP 500 na rota da Carteira, incluindo solicitações com aproximadamente 5,6 e 7,3 segundos. A posição importada permanece registrada como concluída, com 38.526 linhas.

O código anterior executava um pacote com 13 consultas, além de metadados e enriquecimento de fotos, para cada busca ou página. Recalculava quatro rankings e as listas de filtros mesmo quando somente a página de linhas mudava. A pilha de uma das falhas de produção aponta para o enriquecimento de fotos de todo o ranking de referências, embora esse ranking não exibisse fotos. Os registros disponíveis não permitem atribuir a falha original a uma quota específica de CPU, memória ou banco.

## Alterações

- A tela identifica primeiro a posição concluída e usa seu ID nas consultas seguintes, evitando misturar posições durante uma atualização.
- Indicadores e meses, composição, linhas e opções de filtros carregam em seções independentes.
- Totais e meses compartilham uma leitura analítica estreita, sem carregar os campos completos do CSV.
- A composição consulta somente o agrupamento e a métrica escolhidos, com 20 itens por página no servidor. Não consulta fotografias.
- As linhas são paginadas antes do acesso ao acervo. Produtos e fotos são buscados somente para as referências da página; falhas nesse enriquecimento retornam aviso e preservam os dados financeiros.
- Três índices aditivos foram gerados pelo Drizzle para ordenação das páginas, cobertura analítica e opções de filtros. Nenhuma linha de negócio foi excluída ou reescrita pela migração.
- A busca usa correspondência literal normalizada com `instr`, evitando limites de tamanho dos padrões `LIKE` e preservando o comportamento de afunilar por palavras.
- A interface aguarda 350 ms na digitação e mantém no máximo duas requisições em andamento, uma por seção. Descarta trabalho intermediário ainda não iniciado; respostas antigas não substituem a seleção mais recente.
- O cache do navegador fica restrito à instância da tela, com até 24 respostas, 3 MB e 60 segundos. É invalidado ao atualizar, importar e sair.
- O cache do servidor contém somente JSON concluído, isolado por banco, proprietário, posição e consulta: até 96 entradas, 4 MiB e cinco minutos. Não guarda Promises ou sessões de I/O entre invocações.
- Uma falha oferece repetição na seção correspondente. Resultados anteriores aparecem identificados com os filtros de origem e ações incompatíveis ficam desabilitadas até a atualização.
- Erros inesperados possuem código de correlação, classificação técnica e duração, sem registrar SQL, nomes de clientes ou termos de busca. Respostas da API permanecem privadas e sem cache HTTP compartilhado.
- O contrato anterior sem `section` continua disponível para compatibilidade.

## Compatibilidade com o runtime D1

A conferência no navegador detectou uma incompatibilidade que o SQLite do Node não reproduzia: seis termos em um `SELECT` composto excediam o limite do D1. O D1/Miniflare devolveu `too many terms in compound SELECT: SQLITE_ERROR`.

A consulta final mantém cinco dimensões de filtros no CTE e lê os anos em uma segunda consulta pequena, no mesmo `batch`. As duas consultas foram executadas diretamente no D1/Miniflare local com sucesso: 840 opções (22 artigos, 55 cores, duas empresas, 61 grupos e 700 referências) e dois anos. A interface foi novamente conferida depois dessa correção.

## Verificação automatizada

- `scripts/test-portfolio-store.mjs`: 14 cenários de persistência, SALDOS, ENTREGA, valores em centavos, histórico, isolamento, paginação, pesquisa literal/longa, separação de chaves de cache e atualização da posição mais recente.
- `scripts/test-portfolio-client.mjs`: 10 cenários de limite de concorrência, prioridade, descarte de buscas intermediárias, cache limitado, falha independente, atualização do mesmo ID e encerramento da tela.
- `scripts/test-portfolio-api.mjs`: respostas privadas, preservação de erros de acesso, correlação das falhas transitórias e ausência de dados comerciais nos diagnósticos.
- `scripts/test-portfolio-load.mjs`: nove cenários aprovados após a correção de compatibilidade, em clone temporário da posição real com 38.526 linhas, ampliado para 6.576 produtos e 26.314 metadados de fotografias. Confere totais, meses, SALDOS, páginas, rankings, cache e falha de fotos. O adaptador também rejeita mais de cinco termos de SELECT composto e verifica duas consultas para as opções dos filtros. O clone é removido ao terminar e não modifica produção nem os registros usados na prévia.
- TypeScript e `git diff --check`.

Na última execução, os indicadores completos usaram cerca de 91 ms e 4,3 KB, com uma consulta analítica; a repetição em cache não executou nova consulta analítica. A busca A1483 retornou 38 linhas. As opções dos filtros usaram duas consultas e aproximadamente 110 ms; sua reutilização não executou nova consulta. Esses números descrevem SQLite local, não a latência de produção nem uma promessa de velocidade. O novo carregamento divide o pacote antigo em partes, portanto os tempos não devem ser apresentados como uma comparação direta do mesmo trabalho.

## Verificação da interface

Prévia gerenciada com a posição real importada e acervo local de teste; nenhum registro de produção foi criado ou editado para a verificação.

1. A carteira abriu os indicadores e os dados da posição de 38.526 linhas.
2. A busca `a1483` exibiu 38 linhas, 19 pedidos e uma referência, com valores e quantidades carregados.
3. A primeira página apresentou 25 linhas e a segunda 13, sem repetir ou perder linhas.
4. Novembro apresentou seis linhas; o teste de carga confirma 32 em outubro e seis em novembro, pela data de ENTREGA.
5. SALDOS exibiu sua visão exclusiva e 441 linhas em 2026; ao retornar a Coleções, a seleção regular foi restabelecida.
6. As opções de empresa e grupo econômico carregaram após a correção de compatibilidade do D1.
7. A digitação rápida `a1` → `a14` → `a1483` terminou nos 38 registros da seleção final.
8. Atualizar a mesma posição encerrou o carregamento e manteve os resultados corretos.
9. O agrupamento por referência e a alternância entre valores e peças funcionaram sem derrubar os indicadores.

Captura: `docs/pln-carteira-v15.jpg`.

## Limites da validação

Os testes de carga e de interface foram realizados no ambiente local. Publicação e migração devem ser confirmadas pelo serviço de hospedagem. Uma sessão autenticada de produção não foi usada para medir a latência da navegação. Não há necessidade de reimportar o CSV para aplicar esta alteração.

Esta versão corrige o caminho de consulta da Carteira. Não altera regras financeiras, registros importados, permissões de acesso ou os demais módulos comerciais. Não transforma a comparação de datas de ENTREGA em datas de faturamento.
