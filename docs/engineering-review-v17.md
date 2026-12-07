# Revisão de engenharia — PLN v17

**Data da revisão:** 19/11/2026.  
**Escopo:** revisão transversal do Acervo, Catálogos, Comercial, Carteira, Financeiro, Tabelas de cores, importações, armazenamento de imagens e comunicação entre navegador e servidor.  
**Situação deste documento:** revisão e implementação concluídas; build, verificação de tipos, 127 cenários automatizados e validação dos fluxos alterados pela interface aprovados. Este documento integra o pacote de código preparado para a v17; a confirmação da publicação é fornecida junto à entrega, após o resultado da hospedagem.

## 1. Conclusão técnica

A aplicação possui separação por módulos, persistência no servidor, controle por proprietário, consultas paginadas e mecanismos de consistência que podem ser preservados. A revisão encontrou problemas específicos de processamento no navegador, limites da plataforma, controle de concorrência e confirmação de operações. A rodada v17 corrige esses problemas sem substituir toda a arquitetura.

O principal ajuste de desempenho foi retirar a leitura, a validação e a preparação dos lotes da Carteira da linha principal de execução da interface. As demais correções reduzem riscos de carregamento indefinido, resultados falsamente considerados bem-sucedidos, perda de imagens após uma resposta de banco perdida e sobrescrita de alterações concorrentes.

Os resultados descritos representam verificações realizadas nesta revisão. Eles não equivalem a uma garantia de ausência de falhas ou a um compromisso de latência em produção.

## 2. Arquitetura atual

| Camada | Estrutura observada | Responsabilidade |
|---|---|---|
| Interface | React, componentes por domínio e carregamento sob demanda dos módulos principais | Navegação, formulários, revisão de importações e apresentação dos indicadores |
| Compilação e aplicação | Vinext com Vite e integração de hospedagem Sites | Construção dos recursos do navegador e do Worker de aplicação |
| API | Rotas por módulo e funções de domínio em `lib` | Autorização, validação, consultas e alterações persistentes |
| Identidade | Identidade autenticada fornecida pela plataforma; consultas vinculadas ao proprietário | Separação dos registros e acesso aos arquivos de cada usuário |
| Banco | Cloudflare D1, esquema Drizzle e migrações versionadas | Produtos, catálogos, documentos comerciais, posições de carteira, recebíveis e cores |
| Imagens | Objetos no R2 e metadados no D1 | Conteúdo das fotos separado dos registros relacionais |
| Processamento de arquivos | Workers de navegador para Carteira e Financeiro; lotes limitados na API | Preparação dos dados sem concentrar toda a execução na interface |
| Relatórios | Geração de PDF/Excel sob demanda, com consultas fixadas nas versões usadas | Exportação dos dados consultados e composição dos documentos |
| Aplicativo instalado | Aplicação web instalável, utilizando o mesmo sistema publicado | Acesso pelo Windows sem uma segunda base de dados independente |

### Regras de integridade já existentes e preservadas

- Carteira e Financeiro mantêm posições confirmadas separadas das importações ainda em preparação.
- Os valores financeiros são tratados em centavos inteiros, com rejeição de valores ou somas sem precisão segura.
- Consultas financeiras fixam a base e a seleção utilizadas, evitando misturar versões dentro da mesma consulta.
- A seleção da carteira simples é independente da base financeira. Ausência na seleção não significa recebimento ou antecipação.
- Na falta de grupo econômico, o Financeiro usa a razão social e a identidade do cliente.
- A Carteira comercial utiliza a entrega como referência temporal; o Financeiro utiliza o vencimento aplicável.
- A separação da coleção SALDOS na Carteira comercial permanece uma regra de negócio própria desse módulo.
- Repetições de envios confirmados e conflitos entre sessões têm tratamento explícito nos fluxos que já eram versionados.

## 3. Defeitos concretos corrigidos nesta rodada

### 3.1. Preparação de CSV da Carteira bloqueava a interface

**Antes:** leitura, validação e divisão dos registros eram executadas no mesmo contexto de execução da interface. Um arquivo grande podia impedir a resposta da tela durante esse trabalho.

**Agora:** um worker dedicado mantém os registros completos e os lotes preparados. A interface recebe uma revisão pequena e solicita somente o próximo lote necessário. O encerramento da revisão libera o worker, e cancelamento, falha de comunicação e tempo limite têm tratamento explícito. Não foi introduzido um retorno silencioso à leitura pesada na interface quando o navegador não oferece esse recurso.

**Arquivos principais:** `lib/portfolio-worker.ts`, `lib/portfolio-reader-client.ts`, `lib/portfolio-worker-types.ts` e `components/portfolio/portfolio-import.tsx`.

### 3.2. A comunicação podia ficar presa ou apresentar sucesso sem dados válidos

**Antes:** um sinal de cancelamento fornecido pelo chamador podia substituir o prazo padrão da requisição. O prazo também não garantia a conclusão da leitura do corpo da resposta. JSON inválido podia ser convertido em um objeto vazio.

**Agora:** o transporte combina cancelamento e prazo, cobre cabeçalhos e corpo e valida o tipo e o conteúdo da resposta. Uma página de login ou resposta incompleta não é aceita como sucesso. Cancelamentos explícitos continuam identificáveis, e uma alteração não é reenviada automaticamente após uma resposta incerta.

**Arquivo principal:** `lib/catalog-client.ts`.

### 3.3. Limites de entrada eram verificados tarde demais

**Antes:** verificar o tamanho após ler todo o corpo não limitava a memória necessária para receber uma requisição sem `Content-Length`. Comparar caracteres também não é equivalente a medir bytes UTF-8.

**Agora:** JSON, multipart de fotos e entrada MCP passam por leitura com contagem de bytes durante o recebimento. O consumo é interrompido ao exceder o limite, e os caminhos de conclusão, erro e cancelamento liberam o leitor. As APIs preservam erros operacionais úteis e registram metadados técnicos sem incluir SQL completo ou valores comerciais nos erros inesperados.

**Arquivos principais:** `lib/catalog-auth.ts`, `app/api/products/[id]/photos/route.ts` e `app/mcp/route.ts`.

### 3.4. Buscas longas eram incompatíveis com o limite de padrões do D1

Consultas no Financeiro, Acervo e Comercial utilizavam padrões `LIKE` que podiam ultrapassar o limite de 50 bytes do D1. A Carteira já utilizava uma alternativa adequada.

As buscas afetadas agora utilizam correspondência literal parcial com `instr`, preservando a comparação sem distinção de caixa onde ela já existia. A busca normalizada do Financeiro continua normalizada. Os termos não são truncados para contornar o limite, e caracteres especiais não se transformam em curingas.

**Arquivos principais:** `lib/receivables-store.ts`, `lib/catalog-store.ts` e `lib/sales-store.ts`.

### 3.5. O painel Comercial transferia todo o histórico para calcular os indicadores

**Antes:** a aplicação carregava os documentos comerciais para percorrê-los e somar os indicadores no Worker.

**Agora:** o banco agrupa os valores e contagens por tipo e situação. A quantidade de linhas devolvidas para os indicadores fica limitada pelos grupos, enquanto listas de acompanhamento e documentos recentes continuam limitadas. A validação mantém valores em centavos e rejeita agregados inválidos ou acima da precisão segura.

**Arquivo principal:** `lib/sales-store.ts`, em `getSalesDashboard`.

### 3.6. Uma resposta perdida do banco podia provocar perda de uma foto

**Antes:** uma exceção no envio dos metadados podia levar à exclusão do objeto no R2, mesmo quando o banco já havia confirmado o registro e somente a resposta havia sido perdida.

**Agora:** metadados da foto e atualização da versão do produto são gravados no mesmo lote transacional. Em caso de resultado incerto, a operação tenta reconciliar a identidade exata da foto. O objeto só é removido automaticamente quando uma transação bem-sucedida comprova que ele não foi utilizado. Quando a confirmação é impossível, o sistema preserva o objeto e não declara sucesso indevido.

Essa decisão prioriza evitar uma referência de imagem apontando para um arquivo apagado. A limpeza de eventuais objetos não referenciados não foi implementada nesta rodada.

**Arquivo principal:** `lib/catalog-store.ts`, em `uploadPhoto`.

### 3.7. Alterações de produtos e associações de tecidos podiam se sobrescrever

**Produtos:** a edição agora envia a versão visualizada e o banco exige correspondência antes da gravação. O formulário preserva sua base de comparação durante atualizações de fotos. Todas as escritas que afetam a versão do produto — edição, importação/upsert, inclusão, mudança de vista e exclusão de fotos — avançam a versão monotonicamente, inclusive no mesmo milissegundo. Isso impede que uma versão volte a um valor anterior e torne válido um formulário obsoleto, problema conhecido como ABA.

**Tecidos e cores:** cada conjunto de associações recebe uma revisão, incluindo conjuntos intencionalmente vazios. A substituição exige a revisão esperada; importações e consolidações que alteram vínculos também a avançam. O conjunto de vínculos e sua revisão são lidos no mesmo lote transacional, para que a interface não receba vínculos antigos com uma revisão nova.

**Migração:** `0008_dry_whirlwind.sql` cria `color_fabric_revisions`. Ela não remove tabelas ou dados existentes.

**Arquivos principais:** `lib/catalog-store.ts`, `components/catalog/product-editor.tsx`, `lib/color-store.ts`, `components/colors/color-workspace.tsx` e `db/schema.ts`.

### 3.8. Os lotes financeiros não protegiam dois limites importantes

Foram reproduzidos dois casos:

1. Um lote podia fazer a quantidade acumulada ultrapassar o total declarado, deixando a importação em preparação sem possibilidade de confirmação.
2. Um corpo de aproximadamente 1,01 MB podia gerar um JSON normalizado de aproximadamente 2,26 MB, excedendo o limite de 2.000.000 bytes de uma string no D1.

A gravação agora exige, atomicamente, que o total acumulado não ultrapasse a quantidade preparada. O leitor também calcula as partes considerando a representação normalizada exata, com orçamento de 1,9 MB, e o servidor verifica novamente esse limite antes de gravar. O cálculo das partes ocorre no worker de leitura; a interface recebe apenas seus tamanhos. Um lote rejeitado não deixa títulos ou recibos de envio parcialmente gravados.

**Arquivos principais:** `lib/receivables-store.ts`, `lib/receivables-csv.ts`, `lib/receivables-files.ts`, `lib/receivables-types.ts` e `components/receivables/receivables-import.tsx`.

## 4. Verificações executadas

As contagens abaixo correspondem aos resultados reunidos nesta rodada. Não incluem nomes, documentos ou valores de clientes.

| Conjunto | Cenários aprovados | Riscos principais verificados |
|---|---:|---|
| Armazenamento Comercial | 31 | Totais, estados, concorrência, buscas longas e agregação do painel |
| Fotos e produtos | 10 | Resposta perdida, preservação de objetos, limite de fotos, edição concorrente e versões monotônicas |
| Cores | 17 | Versões, importação, snapshots, associações de tecidos e conflitos entre editores |
| Armazenamento de recebíveis | 16 | Centavos, posições, CAS, proprietário, busca longa, totais de lotes e tamanho normalizado |
| Leitor de recebíveis | 14 | CSV/XLSX, identificadores, datas, rodapés, duplicidades e plano de partes |
| Leitor da Carteira | 18 | Interpretação e validação dos registros comerciais |
| Worker da Carteira | 5 | Trabalho fora da interface, revisão reduzida, cancelamento, prazo e falhas |
| Transporte de API | 7 | Prazo completo, cancelamento, conteúdo inválido e ausência de repetição automática |
| Limites de requisições | 8 | Bytes durante leitura, multipart, cancelamento e respostas seguras |
| API da Carteira | 1 | Tratamento de falhas da seção |

O build de produção e a verificação TypeScript foram concluídos sem erro. As verificações em SQLite local exercitam a lógica e as condições de concorrência simuladas; não reproduzem toda a latência, capacidade ou comportamento operacional do serviço hospedado.

### Medições de responsividade

- **Medição anterior:** arquivo sintético com 100 mil linhas e aproximadamente 28,9 MB; cerca de 4.765 ms de leitura/validação e 681 ms de preparação de partes na linha principal.
- **Verificação posterior:** execução com worker e 30 mil linhas; revisão devolvida à interface com 18.790 bytes e maior intervalo observado de 26 ms na medição de disponibilidade da linha principal.

Esses resultados usam cargas diferentes. Portanto, não representam um comparativo equivalente de velocidade nem devem ser convertidos em uma porcentagem de aceleração. A evidência relevante é a transferência do trabalho pesado para o worker e a redução do volume entregue à interface para a revisão.

## 5. Recomendações futuras — não implementadas nesta rodada

| Prioridade sugerida | Evolução | Motivo e condição de implantação |
|---|---|---|
| Alta | Miniaturas próprias para listagens | Evitar baixar a imagem original quando a tela só precisa de uma pequena prévia. Definir tamanhos, qualidade e geração sem substituir os originais. |
| Alta | Histórico financeiro com eventos/deltas e posições consolidadas | Atualmente cada ajuste manual copia a seleção inteira. Avaliar uma estrutura que reduza amplificação de escrita, mantendo auditoria e consulta consistente. |
| Alta | Política explícita de retenção e exportação | Históricos e importações em preparação precisam de regras de conservação. Definir a política antes de remover qualquer dado; não introduzir purga silenciosa. |
| Média | Paginação da biblioteca de cores e resolução seletiva de versões | Hoje algumas operações carregam a biblioteca ou todas as versões. Consultar apenas as cores e versões necessárias à tela, tabela ou catálogo. |
| Alta | Acompanhamento de capacidade | Medir tamanho do banco, volume de objetos, duração das consultas e crescimento por posição para estabelecer limites operacionais fundamentados. |
| Alta | Rotina de backup e ensaio de restauração | Definir responsabilidade, periodicidade, retenção e tempo aceitável de recuperação; testar a restauração em ambiente separado. |
| Média | Alertas operacionais | Acrescentar alertas para falhas recorrentes e degradação de consultas a partir dos identificadores técnicos existentes, sem registrar dados comerciais sensíveis. |

Essas recomendações não significam que já existam rotinas automáticas de miniaturas, backup, restauração, retenção ou alertas. Também não foi realizada uma troca do banco, aumento do plano de infraestrutura ou promessa de capacidade ilimitada.

## 6. Referências técnicas e limites de interpretação

- [Limites oficiais do Cloudflare D1](https://developers.cloudflare.com/d1/platform/limits/): limites de padrões de busca, parâmetros e tamanho de strings/linhas considerados nesta revisão.
- [Limites oficiais do Cloudflare Workers](https://developers.cloudflare.com/workers/platform/limits/): referência para dimensionamento de execução e memória do ambiente hospedado.

Os limites e os recursos disponíveis podem depender do produto e do plano efetivamente provisionado. Os testes locais não substituem observação da aplicação publicada. Esta revisão não executou testes de carga destrutivos nem alterou o público autorizado do sistema.

## 7. Validação dos fluxos pela interface

Validação realizada no ambiente local da aplicação, com arquivos e cadastros sintéticos. Nenhum arquivo de teste foi importado no ambiente publicado.

| Fluxo | Resultado observado |
|---|---|
| Comercial | Painel abriu e exibiu indicadores, documentos recentes e acompanhamento após a substituição do cálculo por agregação no banco. |
| Carteira | Worker carregou, leu e conferiu CSV com 16 registros. A posição foi confirmada. A visão regular apresentou 12 linhas, R$ 2.148,00 vendidos, R$ 859,20 faturados e R$ 1.288,80 de saldo. A visão SALDOS apresentou as outras 4 linhas, com saldo de R$ 429,60. |
| Financeiro — base | CSV com 16 títulos foi conferido, enviado por lotes e ativado, com saldo total de R$ 16.000,16. |
| Financeiro — seleção | Lista de 8 notas foi cruzada com a base e ativada. O painel apresentou R$ 8.000,08 na semana de 23 a 29/11/2026 para o grupo de teste. Os clientes sem grupo apareceram pela razão social nos filtros. |
| Referências e fotos | Referência de demonstração criada, texto editado antes do upload, imagem enviada e formulário salvo com sucesso. A alteração local foi preservada durante a atualização da foto. |
| Tecidos e cores | Primeira associação salva, editor reaberto com a associação existente e segunda revisão salva com duas cores. |

![Painel com dados sintéticos usados na validação](engineering-validation-v17.jpg)

Os testes na interface confirmam a integração dos componentes, workers e APIs. Os cenários de disputa entre gravações, resposta perdida, limites de tamanho e precisão monetária foram exercitados pelos testes automatizados. Não foi realizado teste de carga de 100 mil linhas pela interface nesta rodada, nem certificação de capacidade ou latência da produção.

## 8. Entrega e rastreabilidade

O código, os testes, este relatório e a evidência visual pertencem ao mesmo pacote de entrega. O fluxo de publicação registra o commit enviado, a versão e o resultado da implantação. A confirmação final da versão e do endereço publicado deve ser lida na mensagem de entrega que acompanha este relatório.

A alteração de esquema desta revisão cria somente a tabela de revisões dos vínculos de tecidos. Ela foi aplicada e verificada no ambiente local antes da preparação do pacote. A publicação preserva a configuração de acesso existente do sistema.
