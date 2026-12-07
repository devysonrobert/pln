# v23 — conexão SEFAZ-SP em homologação

## Estado e objetivo da entrega

A aplicação ganhou um fluxo de configuração e consulta autenticada da disponibilidade da SEFAZ-SP. O conector foi implementado e testado localmente; a ativação externa depende de um projeto Firebase autorizado, identidade de execução, Firestore e segredo de comunicação configurados. Enquanto esses recursos não estiverem ativos, o app informa **Ativação pendente** e não libera uma consulta fictícia.

O A1 já cadastrado permanece no cofre da empresa. Esta entrega não exige novo upload nem compartilhamento de senha por chat. A chave mestra do cofre existente não é alterada.

O escopo é `NFeStatusServico4`, NF-e modelo 55, São Paulo, ambiente `tpAmb=2`. O endereço oficial e a mensagem SOAP são fixos no servidor. Esta operação não transmite NF-e, não consome numeração, não registra eventos e não consulta distribuição DF-e. Um retorno 107 comprova a disponibilidade do serviço consultado; não comprova credenciamento, correção tributária ou autorização para emitir.

## Por que existe um serviço separado

O ERP atual é executado no Sites/Cloudflare Workers com D1 e R2. O `node:https` desse runtime não suporta `cert`, `key`, `pfx` e `passphrase` para autenticação mútua por requisição. O binding mTLS da Cloudflare depende de provisionamento de conta que não faz parte da configuração suportada deste Site.

O serviço em `services/sefaz-bridge` utiliza Node.js 22 em Firebase Functions de segunda geração. O Node realiza a conexão TLS autenticada com o certificado da empresa. Não se trata de migração completa do ERP para Firebase: os dados existentes continuam no sistema atual.

## Fluxo de execução

1. O usuário abre **Fiscal → Empresas e certificados → Conexão SEFAZ**. A mesma tela está acessível pelo cofre.
2. O app obtém a configuração atual e a evidência anterior, quando existir. Validade do A1, ativação do serviço e retorno da SEFAZ são etapas distintas.
3. Um teste solicita autorização específica de uso do certificado para consultar o status em homologação. O navegador envia apenas empresa, revisão, certificado esperado, identificador da tentativa e consentimento.
4. O backend autentica o usuário, autoriza o CNPJ e adquire uma tentativa em D1 com checagem atômica de revisão, certificado e intervalo de 180 segundos.
5. O backend confere o ciphertext do cofre, abre o A1 internamente e prepara um envelope AES-GCM com chave independente. A chave mestra do cofre não sai do ERP.
6. O serviço fiscal autentica o envelope, valida prazo/contexto e consome a tentativa em uma transação Firestore. Repetições não iniciam nova chamada.
7. O serviço valida novamente o A1, CNPJ, fingerprint e vigência, prepara PEM em memória e consulta o endpoint fixo da SEFAZ-SP com TLS 1.2 ou superior.
8. A resposta SOAP é validada e devolvida em envelope autenticado vinculado à requisição exata. O ERP registra somente resultado e metadados da consulta.

## Contratos da aplicação

`GET /api/fiscal/connection?companyId=...&requestId=...` retorna `FiscalSefazWorkspace`. `requestId` é opcional e serve exclusivamente para recuperar uma tentativa. A consulta GET não transmite ao serviço fiscal e não abre o certificado.

`POST /api/fiscal/connection` aceita somente `test_status`, `companyId`, `expectedRevision`, `expectedCertificateId`, `requestId`, `consentVersion` e `consentAcknowledged=true`. O corpo tem limite de 4 KiB. URL, XML, PFX, senha e ambiente de produção não são aceitos nessa rota.

Estados distinguem empresa arquivada, UF não atendida, certificado ausente/inválido, serviço pendente, pronto para teste, consulta em andamento, disponibilidade verificada, indisponibilidade e falha. O resultado passa a ser anterior à configuração atual após alteração da empresa, certificado ou configuração do conector.

Uma tentativa persistida sem retorno confirmado depois de 75 segundos aparece como indeterminada. O sistema não retransmite automaticamente esse identificador. Uma nova consulta exige outro identificador e respeita o intervalo mínimo.

## Persistência e isolamento

A migração `0013_short_terrax.sql` acrescenta somente `fiscal_sefaz_checks`. As migrações anteriores permanecem intactas. A tabela vincula proprietário, empresa, revisão, certificado, fingerprint da configuração, consentimento, horários e resultado limitado. Não armazena PFX, senha, PEM ou envelope de transporte.

O serviço Firebase mantém apenas o controle durável de tentativas e intervalo por CNPJ. Coleções, IAM e estratégia para projeto novo/existente estão descritos em `services/sefaz-bridge/README.md`. Na retomada de 27/11/2026, o banco novo `(default)` foi criado no projeto autorizado `pln-erp---sp`, edição Standard, São Paulo, e suas regras deny-all de clientes foram conferidas no Console. Isso não verifica as permissões IAM da futura função.

A validação local do certificado continua declarando cadeia ICP-Brasil e revogação não verificadas. O uso de TLS não converte isso automaticamente em uma alegação de homologação fiscal completa.

## Ativação externa pendente

A versão 23 foi publicada antes do provisionamento externo. **Atualização em 27/11/2026:** o usuário criou o projeto `pln-erp---sp` (PLN ERP - SP) e ativou o Blaze; ambos foram confirmados no Console. Criamos o Firestore `(default)` Standard em `southamerica-east1`, com regras deny-all de clientes verificadas, e vinculamos explicitamente o projeto ao diretório do serviço. A CLI local continua sem conta autorizada; o Cloud Shell embutido e o painel Google Cloud/IAM não ficaram acessíveis neste navegador. Não houve implantação confirmada da função nem teste real com a SEFAZ.

Para ativar, o operador precisa:

1. Concluir o acesso autorizado de implantação ao projeto já existente `pln-erp---sp`; não criar outro projeto. Login no Console não autentica automaticamente uma CLI em outro ambiente.
2. Reconferir pelo mecanismo de implantação o Blaze e o banco `(default)` Standard/Native em `southamerica-east1`, já criados e observados no Console. Se o estado divergir, interromper antes de alterar ou recriar recursos.
3. Preparar a conta de serviço dedicada e os acessos mínimos descritos no runbook do conector.
4. Gerar uma chave aleatória de 32 bytes somente quando o segredo da ponte ainda não existir; caso contrário, reutilizar a versão existente e validada. Configurar `PLN_FISCAL_BRIDGE_KEY_V1` pelo Secret Manager e pelo armazenamento seguro de variáveis do Sites, sem imprimir nem salvar em arquivo aberto. Não reutilizar ou substituir `PLN_FISCAL_VAULT_KEY_V1`. O pacote Cloud Shell da v24 devolve a configuração cifrada para concluir essa etapa sem compartilhar credenciais de login.
5. Publicar somente a função `sefazHomologationStatus` e configurar `PLN_FISCAL_BRIDGE_URL` com o endereço regional retornado. O backend aceita exclusivamente o formato regional Firebase definido no runbook, sem query, credenciais ou redirecionamentos.
6. Publicar a configuração do Site, realizar o teste pela tela e registrar o retorno real. Só então considerar a disponibilidade verificada para o certificado usado.

O runbook e o pacote de implantação estão no repositório. Dependências do serviço são isoladas das dependências do Worker. Instâncias mínimas 0 e máximas 2 reduzem consumo em repouso e limitam escala; não equivalem a um teto financeiro garantido.

## Verificações realizadas

- `scripts/test-fiscal-sefaz-protocol.mjs`: integridade/escopo dos envelopes, prazos, JSON duplicado, parser SOAP adversarial e preparação TLS de PFX sintético.
- `scripts/test-fiscal-sefaz-store.mjs`: isolamento, configuração ausente/incorreta, consentimento, concorrência, intervalo, resposta perdida, troca de certificado, integridade do cofre e respostas não autenticadas.
- `scripts/test-fiscal-sefaz-worker.mjs`: API completa em Workerd com D1/R2 efêmeros, A1 sintético real, criptografia nativa e serviço remoto simulado. Inclui autenticação, origem, limites, idempotência e invalidação após desvinculação.
- `services/sefaz-bridge/tests/bridge.test.mjs`: fluxo Node, reservas transacionais simuladas, falhas e conexão HTTPS com autenticação mútua contra servidor local com certificados fictícios.
- Regressões do cofre/cadastro fiscal e verificação TypeScript da aplicação e do serviço.

Essas verificações não contataram a SEFAZ, não utilizaram o certificado real e não validaram IAM/Firestore em um projeto Google. Não houve emissão, cancelamento ou validação tributária de uma operação real. A revisão visual em navegador não foi executada nesta sessão.

## Fontes de implementação

- [SEFAZ-SP — URLs oficiais](https://portal.fazenda.sp.gov.br/servicos/nfe/Paginas/URL-WEBSERVICES.aspx).
- [MOC — Status do Serviço](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFe_NFCe/NFeStatusServico.html).
- [Cloudflare — limites do cliente HTTPS](https://developers.cloudflare.com/workers/runtime-apis/nodejs/https/).
- [Firebase — Functions HTTP](https://firebase.google.com/docs/functions/http-events).
- [Firebase — configuração de execução](https://firebase.google.com/docs/functions/manage-functions).
- [Firebase — parâmetros e secrets](https://firebase.google.com/docs/functions/config-env).
