# Núcleo comercial — persistência e validação

Data: 11/11/2026.

## Escopo implementado

Clientes com cadastro, edição, busca, revisão e arquivamento; propostas originadas de catálogos; preços em centavos por cor, aplicação explícita por referência ou por documento, desconto percentual e frete; etapas comerciais e conversão em pedido; agenda e painel comercial. Não há envio automático de mensagens, faturamento fiscal, cobrança, estoque ou integração com ERP externo.

A migração `0002_safe_angel.sql` foi gerada por `npm run db:generate`. Acrescenta `sales_customers`, `sales_documents`, `sales_lines`, `sales_events` e `sales_requests`, com índices e constraints. Não modifica tabelas anteriores. Não há exclusão destrutiva de clientes ou documentos nas novas rotas.

## Contrato HTTP

Todas as rotas usam o usuário autenticado da plataforma, cache privado sem armazenamento e validação de origem nas mutações. Identificadores de proprietário recebidos do cliente não determinam acesso.

| Recurso | Operações |
| --- | --- |
| `/api/sales/customers` | GET paginado com busca e filtro de arquivamento; POST cadastro |
| `/api/sales/customers/[id]` | GET; PATCH com `expectedRevision`, campos do cadastro e/ou `archived` |
| `/api/sales/documents` | GET paginado por tipo, busca, etapa e contato devido; POST proposta com `requestId`, cliente e revisão do catálogo |
| `/api/sales/documents/[id]` | GET documento e histórico; PATCH de condições da proposta com revisão |
| `/api/sales/documents/[id]/lines` | GET paginado até 100 linhas com `revision`, `q` e `pending=true`; PATCH até 100 linhas ou preço para uma referência/todas as linhas |
| `/api/sales/documents/[id]/status` | POST de transição com revisão |
| `/api/sales/documents/[id]/convert` | POST de conversão em pedido; repetição retorna o pedido já gerado |
| `/api/sales/dashboard` | GET de indicadores, contatos devidos e documentos recentes |

Pedidos abertos aceitam PATCH apenas de `followUpOn` e `deliveryOn`; preços, itens, cliente, desconto, frete e condições permanecem congelados. Pedidos concluídos ou cancelados não aceitam reagendamento.

## Garantias de persistência

A proposta copia dados no servidor. Congela o cliente e as informações comerciais da peça, cor, quantidade, preço e observação da variação. Preço inicialmente ausente permanece `null`. As notas técnicas do acervo não são repetidas por cor; permanecem no catálogo de origem. Alterar, arquivar ou excluir registros de origem não reescreve o documento comercial existente.

Criação confirma, no mesmo lote SQL, a revisão do catálogo, a revisão e atividade do cliente e os campos do produto usados na leitura. A identidade da tentativa e seu hash ficam persistidos. Repetir a mesma tentativa devolve a proposta; reutilizar a chave com outro conteúdo retorna conflito. A conversão exige proposta aprovada e possui unicidade por proprietário/proposta. Uma resposta perdida não cria outro pedido.

Edições conferem revisão e etapa no lote SQL; conflito aborta todas as alterações. Evento, revisão, dados e totais são gravados juntos. O histórico é retornado do mais recente para o mais antigo. Propostas aprovadas, recusadas ou canceladas não aceitam edição comercial. Proposta convertida não pode ser cancelada separadamente do pedido.

O servidor recalcula valores por aritmética inteira usando os helpers de `sales-money.ts`. Quantidade, preço, somas, desconto e frete respeitam o limite numérico seguro. O desconto é arredondado uma vez sobre o subtotal completo, antes do frete. Cor, quantidade e preço são obrigatórios para negociação/aprovação/conversão. Edição em negociação não pode introduzir pendências; o usuário pode retornar a rascunho antes. Proposta vencida não pode ser aprovada. Datas do painel seguem o calendário de São Paulo.

## Capacidade

A seleção preserva até 200 referências e 10.000 variações existentes. Referências sem variação geram uma linha explícita de pendência; por isso a representação admite até 10.200 linhas, sem truncamento silencioso. O snapshot inicial de linhas possui limite de 16 MiB; excedente é rejeitado antes de qualquer gravação, com instrução para dividir a seleção ou reduzir observações.

O navegador não reenvia a seleção completa para criar propostas. Listas são paginadas; cálculos consultam somente identificador, referência, cor, quantidade e preço. Aplicação de preço em lote usa um único UPDATE, protegido pela revisão. Não carrega descrições extensas para cada cálculo. A busca e o filtro de pendências não alteram o escopo explícito de preço por referência ou por documento.

## Evidências automatizadas

`node scripts/test-sales-store.mjs`: **17/17 aprovados** em SQLite real com adaptador da API D1 e migrações reais. Cobertura:

- Preservação do acervo e snapshots após alterações/exclusão da origem.
- Arquivamento e concorrência de clientes.
- Isolamento em cadastros, propostas, linhas, conversão, buscas e painel.
- Retentativas concorrentes, conteúdo divergente e perda da resposta após criação/conversão.
- Corridas na revisão do catálogo, nos campos do produto e no cadastro do cliente.
- Edições concorrentes e gravação atômica de eventos.
- Preços, centavos, desconto, frete, pendências, duplicidade de cores e overflow.
- Expiração, transições e edição protegida durante negociação.
- Pedidos imutáveis financeiramente e reagendamento apenas enquanto abertos.
- Paginação, busca literal, filtro de pendências e revisão de leitura.
- Painel sem duplicar o acompanhamento da proposta já convertida.
- Criação, precificação e conversão de **200 referências / 10.000 variações**.
- Preservação de **10.001 linhas** quando uma referência sem variação acompanha 10.000 variações reais.
- Autenticação obrigatória e rejeição de mutação com origem divergente.

`npx tsc --noEmit`: aprovado após integração dos arquivos comerciais.

## Limites da evidência

Esses testes exercitam SQLite real em memória; não medem latência ou memória da infraestrutura de produção. O caso de capacidade usa texto curto e não comprova consumo máximo com observações de 16 MiB. O ambiente do navegador e os dados reais do proprietário precisam de validação separada pelo responsável pela publicação. O painel comercial possui soma com validação de precisão; limites numéricos não são ocultados por arredondamento ou truncamento.
