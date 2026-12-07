# Fiscal multiempresa — v21

## Entrega e preservação de dados

O cadastro fiscal passa a admitir várias empresas do mesmo usuário, cada uma identificada por CNPJ, razão social, nome fantasia opcional e UF. A empresa pode ser editada, arquivada e reativada. Não existe exclusão física por API.

Esta versão não descobre empresas a partir de documentos existentes, não cria cadastros com dados presumidos e não modifica valores ou situações dos documentos e títulos financeiros já salvos. Os snapshots da Carteira simples, referências, catálogos e dados comerciais permanecem independentes.

## Modelo

| Tabela ou índice | Finalidade |
| --- | --- |
| `fiscal_companies` | Identidade e cadastro da empresa por proprietário. CNPJ único dentro do proprietário, inclusive após arquivamento. Situação e revisão verificadas no banco. |
| `fiscal_company_events` | Histórico de criação, edição, arquivamento ou reativação, com revisão e dados anteriores/posteriores. Vínculo composto ao proprietário e empresa. |
| `fiscal_requests` | Identidade e hash da tentativa, com token para impedir repetição concorrente dos efeitos. |
| `finance_documents_owner_company_direction_nf` | Unicidade fiscal por proprietário, CNPJ da empresa, direção e chave da NF-e. Substitui a antiga unicidade restrita a proprietário/chave. |
| Índices financeiros por empresa/data | Apoiam consultas de documentos e títulos filtradas por CNPJ, direção e emissão/vencimento. |

O CNPJ é normalizado e validado com seus dígitos verificadores, incluindo o formato alfanumérico suportado pelo parser fiscal. A UF é validada contra as 27 unidades federativas. A identidade CNPJ permanece imutável após criar: uma correção de identidade exige cadastrar a empresa correta e arquivar o cadastro incorreto, preservando a interpretação do histórico. Nomes e UF podem ser corrigidos normalmente.

## O mesmo documento em duas empresas

A restrição anterior por proprietário e chave impedia registrar as duas perspectivas de uma NF-e entre empresas administradas pelo mesmo usuário. O documento agora é identificado por:

`(owner_id, company_cnpj, direction, nf_key)`

Assim, a mesma NF-e pode ser registrada na perspectiva da empresa emitente e da empresa destinatária. **Ambas entram como rascunho, sem gerar títulos.** Depois da confirmação financeira explícita de cada perspectiva, podem existir contas a receber da emitente e contas a pagar da destinatária, com IDs, revisões e títulos independentes. Isso não duplica uma importação dentro da mesma perspectiva: a mesma chave, empresa e direção continua deduplicada. Conteúdo diferente nessa identidade permanece recusado, preservando o documento original.

O parser continua conferindo que contas a receber corresponde ao emitente e contas a pagar ao destinatário. Mudar a direção no formulário não autoriza criar uma perspectiva incompatível com o XML.

## Confirmação financeira obrigatória na v21

Registrar um XML nunca gera automaticamente uma obrigação de pagar ou receber nesta versão, mesmo quando a nota tem finalidade normal, protocolo informado e duplicatas completas. Uma remessa, transferência ou outra operação pode conter esses campos sem representar venda a prazo. A natureza comercial precisa ser conferida pelo usuário.

Por isso, toda nova importação grava `status=draft`, `autoCreatedTitles=false` e um aviso de conferência financeira. Somente a ação explícita `confirm_document`, com plano de parcelas revisado, pode gerar os títulos. Permanecem as regras de valores, datas, diferenças justificadas, revisão CAS e idempotência da confirmação.

A mudança não retroage sobre documentos já confirmados. Reimportar um XML existente retorna o documento preservado, sem reabri-lo, desfazer baixas ou criar títulos adicionais. O teste de regressão inclui preservação de documento histórico marcado com geração automática da v20.

## API e controles de gravação

`GET /api/fiscal?section=companies` retorna `{items,total}` com empresas ativas. `includeArchived=true` inclui arquivadas, `q` filtra razão social, fantasia ou CNPJ, e `id` retorna `{company}`. Todas as consultas são limitadas ao proprietário autenticado.

| Ação POST | Campos |
| --- | --- |
| `create_company` | `requestId`, `cnpj`, `legalName`, `tradeName?`, `state` |
| `update_company` | `requestId`, `id`, `expectedRevision`, campos opcionais `legalName`, `tradeName`, `state`, `active` |
| `archive_company` | `requestId`, `id`, `expectedRevision` |

Reativação usa `update_company` com `active:true`. Todas as ações retornam `{company}`. Revisão divergente e reutilização de uma tentativa com conteúdo diferente retornam conflito. A operação, a identidade da tentativa e o evento de auditoria são confirmados em uma transação. O token da tentativa evita que duas solicitações simultâneas apliquem a alteração duas vezes. Uma resposta perdida depois do commit pode ser recuperada repetindo a mesma identidade.

A rota usa a autenticação existente, valida origem e limita o JSON recebido a 16 KiB. O cliente não pode definir o proprietário. Campos fora do contrato são recusados.

`GET /api/finance` agora aceita `companyCnpj` em `section=documents`, `section=titles` e `section=summary`. O filtro é combinado com proprietário, direção e demais filtros no SQL. A busca de documento ou título por `id` também respeita empresa e direção quando explicitadas: divergência retorna 404. Quando omitidos, os filtros mantêm o comportamento anterior. Títulos manuais antigos sem CNPJ continuam sem atribuição: não são associados automaticamente a uma das empresas.

Arquivar uma empresa afeta a seleção de cadastros ativos, não exclui nem altera seu histórico financeiro. Documentos históricos continuam consultáveis pelo CNPJ.

## Estado real da conexão fiscal

Cadastrar a empresa **não configura um certificado nem ativa sincronização externa**. Todas as respostas desta implementação informam:

```json
{
  "readiness": "not_configured",
  "connection": {
    "status": "not_configured",
    "provider": null,
    "certificateConfigured": false,
    "lastSyncAt": null
  }
}
```

Não existem colunas para PFX, senha, chave privada ou token de fornecedor. O cadastro não recebe esses campos e não oferece uma ação de sincronização simulada. Não se afirma que certificado está conectado, que consulta à SEFAZ foi executada ou que uma nota foi localizada externamente. O módulo continua podendo usar os XML enviados pelo usuário, com as limitações de verificação já documentadas na v20.

Uma integração futura precisará de provedor/conector real, referência segura a credenciais mantidas fora deste cadastro, mecanismo de execução, tratamento de limites e resultados auditáveis. Esta entrega não configura contas, certificados ou serviço pago e não faz chamadas externas.

## Validação focalizada

`scripts/test-fiscal-store.mjs` aplica migrations reais em SQLite em memória, com chaves estrangeiras e interface D1 simulada. Usa somente CNPJs, empresas e XML sintéticos. Abrange cadastro de múltiplas empresas, validação, segregação de proprietários, recusa de segredos, idempotência, concorrência, resposta perdida, CAS, arquivamento/reativação, mesma NF-e nas duas perspectivas, deduplicação e filtros financeiros por empresa.

O script também confirma que arquivar o cadastro não altera documentos, títulos ou saldos. O parser fiscal e o financeiro mantêm suas suítes próprias de regressão. A geração e aplicação da migration, a validação de interface e a publicação são conduzidas pelo agente principal; este documento não declara publicação em produção.

Validação local com a migration oficial `0011_shiny_lethal_legion.sql`: a suíte fiscal inclui o filtro por ID e a suíte financeira inclui uma remessa com CFOP 5912 e duplicata sem criação automática de AR. A migration acrescenta três tabelas, substitui o índice único de identidade fiscal e adiciona dois índices de consulta; não reconstrói as tabelas financeiras nem altera seus registros. A exigência de confirmação financeira em todas as importações não requer outra mudança de schema.

Após os ajustes finais, **13/13 testes fiscais e 21/21 testes financeiros passaram**, assim como `tsc --noEmit` e `git diff --check`.
