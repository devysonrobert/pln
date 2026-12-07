# Financeiro operacional — implementação v20

> Registro histórico da v20. A v21 passou a exigir confirmação financeira explícita para **toda** nova importação XML, de entrada ou saída. O comportamento atual está documentado em `fiscal-multiempresa-v21.md`; documentos já confirmados foram preservados.

## Escopo e separação da base existente

Esta versão acrescenta um livro operacional de contas a pagar e a receber. As tabelas `receivables_*` da Carteira simples, as posições de `portfolio_*`, referências, catálogos e documentos comerciais permanecem independentes. Nenhuma importação anterior é convertida em título por esta entrega e o resumo financeiro novo não soma snapshots legadas. Um pedido comercial também não cria nota ou recebível automaticamente nesta versão.

Arquivos: `db/schema.ts`, `lib/finance-types.ts`, `lib/finance-store.ts`, `app/api/finance/route.ts`, `scripts/test-finance-store.mjs`. O parser fiscal é implementado separadamente em `lib/fiscal-xml.ts`; seu escopo e limitações estão em `docs/fiscal-integration-v20.md`.

## Estrutura de dados

| Tabela | Função e garantias |
| --- | --- |
| `finance_documents` | Identificação da NF-e, empresa, contraparte, total, XML original, hash SHA-256, extração normalizada, revisão e situação. Chave fiscal única por proprietário. O XML original não é incluído nas respostas de consulta. |
| `finance_titles` | Títulos manuais ou parcelas da NF-e, vencimento, valor original, baixado, saldo, situação e revisão. Restrição monetária no banco exige `saldo = original - baixado`, com inteiros positivos/seguros e sem saldo negativo. Parcela única por documento/proprietário/número. |
| `finance_events` | Registro de criação, confirmação, baixa ou cancelamento com revisão, valor, data e detalhes. Baixas anteriores não são eliminadas por cancelamento. |
| `finance_requests` | Identidade de tentativa, ação, hash do conteúdo e registro resultante. Repetir a mesma tentativa não repete os efeitos; alterar o conteúdo com a mesma identidade retorna conflito. |

A chave estrangeira composta de parcela/documento inclui o proprietário. Os índices começam pelo proprietário e cobrem direção e vencimento/emissão. As tabelas são adicionadas pela migration gerada a partir do schema; não há recriação das tabelas existentes.

## Contrato HTTP

As rotas usam a autenticação existente de `getActor`, extraída da identidade autenticada no servidor, e `apiResult`. O cliente não escolhe `owner_id`. Os POST usam `readJson`, incluindo verificação de origem e limite de leitura por streaming.

`GET /api/finance` recebe `section=titles|documents|summary`, `direction=payable|receivable`, `q`, `month=YYYY-MM`, `status`, `page` e `pageSize`. Listas retornam `{items,total,page,pageSize}`. `section=titles&id=...` ou `section=documents&id=...` retornam um registro isolado do proprietário. Consulta de título usa mês de **vencimento**; documento usa mês de **emissão**. A busca é parcial literal e normalizada, sem interpolação de SQL ou expressões LIKE longas. Todos os termos informados são considerados.

As listas têm 50 registros por padrão e limite de 100 por página. Linhas e contagem são lidas em um mesmo batch. O resumo agrega no banco, sem carregar a base inteira no navegador. Valores monetários em contratos são centavos inteiros; datas civis usam `YYYY-MM-DD` e são validadas como datas reais entre 2000 e 2100.

| Ação POST | Campos principais | Resultado |
| --- | --- | --- |
| `create_title` | `requestId`, direção, contraparte, vencimento, `amountCents`; grupo/CNPJ/observação opcionais | Um título aberto, sem cadastro prévio obrigatório da contraparte. Grupo vazio assume o nome informado. |
| `settle_title` | `requestId`, `id`, `expectedRevision`, `amountCents`, `settledOn`, observação opcional | Baixa parcial ou total. Não aceita zero, excesso de saldo ou data futura em relação a São Paulo. |
| `cancel_title` | `requestId`, `id`, `expectedRevision`, motivo | Cancela o saldo remanescente sem excluir título, baixas ou eventos. Não cancela título já liquidado. |
| `import_xml` | `requestId`, XML, CNPJ da empresa e direção | Registra uma NF-e ou retorna a NF-e já importada com o mesmo conteúdo. Conteúdo/direção/empresa divergente da mesma chave é recusado. |
| `confirm_document` | `requestId`, `id`, `expectedRevision`, parcelas, grupo/observação opcionais; `acknowledgeDifference` quando aplicável | Confirma o documento e cria todas as parcelas atomicamente. |

## Revisão fiscal e financeira

O importador aceita um XML completo de NF-e modelo 55 com protocolo de autorização informado no próprio arquivo, conferindo estrutura, chave, emitente, destinatário e direção. Esta importação **não verifica a assinatura criptográfica nem consulta a situação atual na SEFAZ**. Isso consta das respostas (`verification` com os três indicadores falsos) e dos avisos. Não há emissão de nota, manifestação, consulta remota, certificado digital ou alegação de autorização atual feita pelo sistema.

Entradas sempre ficam como rascunho. Uma saída comum com dados e parcelas completas, soma exata e nenhum motivo adicional de revisão cria os recebíveis automaticamente. Saída sem parcelas, sem vencimento ou com divergência fica para conferência; nenhum prazo ou pagamento é presumido.

Na confirmação, cada parcela precisa de número único, vencimento válido e valor positivo. A soma não pode exceder o valor da NF-e. Se for menor, a confirmação exige **aceite explícito da diferença e motivo preenchido**. Somente as parcelas informadas são criadas; a diferença fica registrada como **não agendada**, nunca como paga. Isso permite tratar condições negociadas, entradas ou valores fora deste controle sem inventar uma parcela para fechar o total. O motivo descreve a decisão do usuário, sem comprovar por si só um pagamento.

O documento retorna `scheduledCents` como soma original dos títulos criados e `unscheduledCents` como diferença para o valor da nota. Enquanto rascunho, os valores são zero agendado e total da nota não agendado. O aceite, a diferença e o motivo são preservados no JSON de revisão e no evento da confirmação. Baixas posteriores não alteram o valor originalmente agendado do documento.

O limite da rota financeira é de **1 MiB de XML e 100 parcelas por nota**. O JSON HTTP admite 2.200.000 bytes para comportar os escapes do XML; o XML em si é limitado novamente. XML e extração armazenados juntos têm orçamento conservador de 1.800.000 bytes por documento. A criação das parcelas usa um payload JSON em SQL e permanece atômica sem gerar centenas de comandos ou exceder parâmetros D1.

## Concorrência, dinheiro e recuperação

Todos os comandos usam uma identidade de tentativa estável. O banco confirma pedido, alteração e eventos no mesmo batch transacional. Um token exclusivo da tentativa impede que duas requisições concorrentes com a mesma identidade executem o efeito duas vezes. Se a resposta se perder depois do commit, a mesma identidade recupera o registro já salvo.

Alterações exigem revisão esperada. A revisão é validada também dentro do comando SQL, com uma restrição que aborta a transação inteira se outra operação mudou o registro entre a leitura e a gravação. Não basta validar apenas a revisão recebida antes de atualizar.

Valores individuais são inteiros seguros de JavaScript, com verificação adicional no schema. Somatórios de parcelas são calculados com `BigInt` antes de retornar um número; valores sem precisão são recusados. Não há arredondamento de moeda em ponto flutuante no store.

No resumo, `openCents` soma apenas saldos abertos/parciais; `overdueCents` usa vencimentos anteriores à data de referência. `settledCents` preserva todas as baixas dos títulos consultados, inclusive se o remanescente foi cancelado. `canceledCents` informa esse remanescente retirado da carteira; não é dinheiro pago. O mês do resumo é o vencimento dos títulos, não o mês de caixa das baixas. O filtro de situação também se aplica aos indicadores.

## Verificação e limites desta entrega

O script de testes usa SQLite em memória, aplica as migrations reais, ativa chaves estrangeiras e simula a interface D1. Não usa dados de clientes nem banco de produção. Há cenários para isolamento, dinheiro exato, datas inválidas/futuras, baixa parcial/total, excesso de saldo, concorrência, resposta perdida, cancelamento, XML, confirmação, 100 parcelas, limites, busca, paginação e resumo mensal. Os dois casos de diferença conferem ausência de gravação sem aceite/motivo e preservação somente das parcelas informadas quando há aceite.

Validação local desta rodada: **20/20 cenários do store passaram**, com a migration `0010_early_boom_boom.sql` gerada pelo agente principal; `tsc --noEmit` também passou. O teste de 100 parcelas usou no máximo 25 parâmetros por comando e 6 comandos no batch. Os testes não substituem validação da interface ou publicação pelo agente principal.

Ficam fora desta versão: estorno de baixa, alteração de título já criado, rateio/juros/multa/descontos de pagamento, conciliação bancária, duplicidade entre lançamento manual e XML, reconhecimento automático de antecipações/FIDC, cancelamento fiscal por eventos externos e sincronização SEFAZ. A inclusão de um documento neste controle depende da revisão operacional do usuário; situação fiscal atual não é inferida do arquivo histórico.
