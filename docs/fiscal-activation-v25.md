# Ativação fiscal durável — PLN v25

**Data:** 27/11/2026. **Projeto:** `pln-erp---sp`. **Região:** `southamerica-east1`.

## Problema corrigido

O pacote anterior dependia de uma chave privada mantida no contexto de uma sessão de trabalho. A continuidade desse contexto não é uma garantia de armazenamento. Portanto um arquivo cifrado produzido posteriormente poderia se tornar impossível de abrir, mesmo com a implantação Google concluída.

Agora o destinatário criptográfico é persistido no ambiente do servidor do ERP. O pacote é baixado pela própria aplicação e o resultado é importado na mesma aplicação. Certificados e senhas não precisam ser reenviados e o segredo da ponte não passa pelo chat.

## Fluxo operacional

1. Abrir **Fiscal → Empresas e certificados → Conexão SEFAZ** de uma empresa ativa de São Paulo.
2. Usar **Baixar pacote**. O servidor confere o proprietário e a empresa, monta um ZIP de arquivos permitidos e inclui somente a chave pública de ativação.
3. No Cloud Shell do projeto PLN autorizado, enviar e extrair o ZIP; executar `bash pln-sefaz-bootstrap/preparar.sh`. O script confere projeto, cobrança, banco e recursos existentes antes da implantação restrita.
4. Após a verificação da função implantada, baixar `ativacao-pln.enc.json` e importá-lo em **Importar ativação**. O relatório `implantacao-pln.json` conserva evidências técnicas da instalação; não contém o segredo aberto.
5. Conferir o certificado no cofre e executar **Testar conexão**. Apenas a resposta autenticada e validada desse teste é evidência de comunicação real com a SEFAZ em homologação.

O pacote atual substitui os ZIPs antigos fornecidos por conversa. Arquivos de ativação v1 são recusados com orientação para baixar o pacote atualizado. Se uma instalação anterior criou o segredo Google, a nova execução reutiliza esse segredo compatível; não o rotaciona automaticamente.

## Separação de estados

| Estado | O que comprova | O que ainda falta |
| --- | --- | --- |
| Destinatário de ativação disponível | Par criptográfico persistente e coerente no ERP | Instalação Google e importação do arquivo |
| Ativação importada | Arquivo válido para este site/proprietário, configuração salva | Verificação real da comunicação |
| Serviço disponível, cStat 107 | Resposta autenticada de disponibilidade em homologação | Credenciamento, regras tributárias e emissão, que são outros escopos |

O bootstrap verifica a função ativa, o runtime, a identidade, os limites e a versão do segredo antes de gerar o arquivo. Essa verificação acontece no Google; ela não cria uma transação distribuída com D1. Uma importação válida no ERP também não executa uma consulta fiscal implicitamente.

## Material criptográfico e armazenamento

| Dado | Local e finalidade |
| --- | --- |
| `PLN_FISCAL_VAULT_KEY_V1` | Secret existente do ERP; protege o cofre R2 dos certificados. Preservado. |
| `PLN_FISCAL_ACTIVATION_PRIVATE_KEY_V1` | Secret persistente do ERP; PKCS8 RSA-3072, abre a ativação. Nunca integra o ZIP ou uma resposta da API. |
| `PLN_FISCAL_ACTIVATION_PUBLIC_KEY_V1` | SPKI persistente correspondente; somente a parte pública é incluída no pacote autorizado. |
| `PLN_FISCAL_BRIDGE_KEY_V1` | Segredo independente de 32 bytes no Google; no fluxo de arquivo, o ERP o conserva apenas dentro do envelope cifrado. |
| `fiscal_connector_activations` | D1: envelope cifrado, hashes, versão do segredo, revisão, horários e identificação da gravação. Uma configuração por proprietário. |

O código não conserva cache global da chave privada importada ou do segredo decifrado. O uso ocorre no contexto da chamada. Buffers controlados são limpos quando possível; JavaScript não permite prometer apagamento físico de todas as strings e cópias internas.

Uma configuração de infraestrutura preexistente com `PLN_FISCAL_BRIDGE_URL` e `PLN_FISCAL_BRIDGE_KEY_V1` tem prioridade. Um par incompleto ou inválido bloqueia a conexão; não há fallback silencioso que esconda um erro operacional. A URL permitida nesta entrega é exclusivamente a função `sefazHomologationStatus` do projeto e região acima.

## Contrato v2 e isolamento

O envelope usa AES-256-GCM e RSA-OAEP-SHA256. O cabeçalho inclui site, escopo do proprietário, projeto, região, nome e URL da função, nome e versão do segredo, fingerprint da chave pública e data de criação. O mesmo contexto participa do AAD do AES, do label RSA-OAEP e do conteúdo cifrado.

O escopo é calculado no servidor:

```ts
SHA256(JSON.stringify(["PLN-FISCAL-ACTIVATION", siteId, owner]))
```

O servidor o compara com a identidade atual antes de abrir o arquivo. Assim, um arquivo de outro proprietário é recusado mesmo que utilize a mesma chave pública do site. Empresas do mesmo proprietário podem compartilhar intencionalmente o conector; a autorização da empresa e a seleção do certificado continuam sendo conferidas em cada consulta.

O envelope tem limite de 8 KiB; o POST completo, 12 KiB. A leitura estrita rejeita chaves JSON repetidas, campos inesperados, versões antigas, base64 não canônico, destinos diferentes e adulterações. A chave da ponte não pode coincidir com a chave do cofre.

O compare-and-swap confere a revisão da empresa e da ativação na gravação. Uma importação inválida não substitui a configuração anterior. Em caso de confirmação de banco perdida, o identificador da gravação permite conferir se ela foi aplicada; um estado não confirmado exige atualizar o painel antes de repetir. A importação não modifica as posições financeiras, o acervo ou o certificado A1.

## Recuperação

Não há expiração automática inerente ao par RSA nem rotação automática nesta entrega. As chaves devem permanecer nos secrets persistentes do ambiente. Não excluí-las ao publicar outra versão do código.

Se o par de ativação for perdido, um operador autorizado pode preparar outro par persistente, baixar um pacote novo para o mesmo proprietário e reemitir o arquivo usando o segredo Google existente. A indisponibilidade dura até a nova importação. Isso não requer trocar a chave do cofre ou enviar o certificado novamente.

Em caso de comprometimento, apenas reempacotar o mesmo segredo não é uma resposta suficiente: é necessária uma rotação coordenada do segredo da ponte e do destinatário de ativação, com verificação e plano de retorno. Esse procedimento não é automatizado nesta versão.

## Revisão com Gemini

O Gemini integrado foi consultado sobre o desenho e levantou três pontos: reutilização de memória entre requisições, sincronização da configuração entre plataformas e recuperação da chave de ativação. A implementação mantém dados decifrados em escopo local e distingue configuração de teste real. Foi contestada a sugestão de uma verificação “atômica” entre D1 e Google: as plataformas não compartilham uma transação, portanto os estados e as falhas parciais precisam permanecer explícitos.

Também foi corrigida a suposição de que uma chave RSA expiraria por si. O risco operacional é perda, troca ou comprometimento do material, tratado pelo procedimento de recuperação acima. A revisão independente identificou o vínculo com o proprietário como requisito adicional, incorporado ao formato v2. Concordância entre assistentes não substitui as verificações de código, runtime e serviço real.

Em uma segunda resposta, o Gemini sugeriu sobrescrever a versão Google durante a recuperação do destinatário RSA. A sugestão não se aplica ao armazenamento implementado: o Secret Manager conserva o segredo bruto da ponte, protegido pelo serviço Google; o envelope para o ERP é produzido à parte. Ler esse segredo de forma autorizada e gerar um novo envelope é suficiente para recuperar o vínculo após perda da RSA. Sobrescrever a versão sem necessidade pode desalinhar uma função já vinculada à versão anterior. Essa recomendação foi contestada e não incorporada.

## Estado externo e limites

No Console em 27/11/2026 foram novamente conferidos Blaze ativo, Firestore `(default)` Standard em São Paulo e regras de clientes deny-all. O Cloud Shell continuou apresentando **Site Unavailable** nesta sessão. Não há evidência de implantação Google concluída, segredo da ponte configurado ou resposta real da SEFAZ.

O novo fluxo resolve a continuidade e a entrega segura da configuração. Ele não remove a necessidade de acesso autorizado ao ambiente de implantação. O projeto continua privado do proprietário; permissões de funcionários, migração completa para Firebase e integração com a fábrica permanecem entregas próprias.

Os limites de instância e execução não são um teto de cobrança. R$ 200–300/mês continua sendo referência de orçamento, sujeita a medição. Esta entrega não ativa emissão, cancelamento, distribuição DF-e ou validação tributária.

## Evidências de implementação

- `lib/fiscal-activation-crypto.ts`: leitura estrita, escopo, envelope e material criptográfico.
- `lib/fiscal-activation-store.ts`: autorização, precedência de configuração, CAS e armazenamento cifrado.
- `app/api/fiscal/activation/`: importação e entrega do pacote.
- `lib/fiscal-bootstrap-package.ts`: allowlist, verificação de hashes e montagem do ZIP.
- `components/fiscal/fiscal-activation-panel.tsx`: download, importação e mensagens de estado.
- `services/sefaz-bridge/scripts/bootstrap/`: preparo e verificação no ambiente Google.
- `drizzle/0014_lucky_rocket_raccoon.sql`: migração aditiva da ativação, sem alteração das migrações aplicadas.

## Validação executada

| Verificação | Resultado |
| --- | --- |
| Criptografia v2, parser estrito e adulterações | 7/7 |
| Persistência, autorização, isolamento, CAS e confirmação perdida | 15/15 |
| ZIP real, manifesto, script extraído e rota autorizada | 6/6 |
| Bootstrap e limites de implantação | 10/10 |
| Regressões do store SEFAZ | 21/21 |
| Workerd real: importação, D1, reinício completo e certificado sintético | Aprovado |
| Workerd: fluxo de consulta SEFAZ existente com transporte controlado | Aprovado |
| TypeScript completo | Aprovado |
| Build Sites/Vinext | Aprovado |
| Interface no navegador: baixar ZIP, importar arquivo e atualizar estado | Aprovado com empresa e chaves fictícias |

A revisão independente repetiu os testes novos de criptografia, persistência, pacote e Workerd e encerrou sem bloqueador residual. O build manteve o aviso de chunks de cliente acima de 500 kB; não impediu a compilação e não foi tratado como prova de desempenho de produção.

A prévia local recebeu as migrações em banco separado, inicialmente vazio. A tela exibiu corretamente os comandos de download/importação e passou de “Ativação pendente” para “Serviço configurado” após o arquivo fictício. “SEFAZ-SP — Ainda não consultada” permaneceu inalterado. Atualizar o painel manteve a configuração; os bindings sintéticos locais foram removidos ao fim do ensaio e não apareceram no artefato compilado.

Todos os testes usaram chaves, certificados e retornos sintéticos. Nenhum teste local deve ser apresentado como implantação Google ou homologação fiscal concluída.
