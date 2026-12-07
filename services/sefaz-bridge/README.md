# PLN — bridge SEFAZ-SP em homologação

Este serviço executa **somente a consulta de disponibilidade `NFeStatusServico4`**, modelo 55, autorizador SP, ambiente de homologação. Ele não emite NF-e, não assina documentos fiscais, não cancela notas, não registra manifestações e não consulta distribuição DF-e. Status 107 significa serviço disponível; não comprova credenciamento ou autorização para emitir de uma empresa.

## Estado desta entrega

Código para Firebase Functions de 2ª geração, Node.js 22. O projeto autorizado é **PLN ERP - SP**, ID exato **`pln-erp---sp`**, registrado no `.firebaserc` deste serviço. Esta configuração não muda o destino de outros projetos nem implanta recursos automaticamente.

**Estado conferido no Console em 27/11/2026:** Blaze ativo; banco Firestore `(default)`, edição Standard, criado em `southamerica-east1` (São Paulo); regras de produção `allow read, write: if false` verificadas na tela de regras após a criação. O banco é destinado inicialmente ao controle do conector, não à migração dos saldos do ERP. O adaptador usa a API Native/Core de documentos e transações; não é um adaptador MongoDB.

O Console Firebase está autenticado, mas a CLI local permanece sem conta autorizada. O Cloud Shell embutido e a página de IAM do Google Cloud ficaram indisponíveis no navegador desta sessão. Conta de execução, segredo da ponte, implantação da função e consulta real à SEFAZ **ainda não foram confirmados**. Não interpretar a criação do banco ou o Blaze ativo como conector fiscal ativo.

Função exportada: **`sefazHomologationStatus`**.

URL esperada pelo Worker, após publicação no projeto confirmado (ainda não comprova implantação):

```text
https://southamerica-east1-pln-erp---sp.cloudfunctions.net/sefazHomologationStatus
```

Use a URL HTTPS retornada pela implantação e confira sua correspondência com esse formato. Não configure URL com query, credenciais, caminho extra ou redirecionamento. O URL `run.app` subjacente da 2ª geração não é o formato aceito pelo Worker nesta versão.

## Limites de execução

| Parâmetro | Configuração |
| --- | --- |
| Região | `southamerica-east1` |
| Runtime | Node.js 22 |
| Memória / CPU | 512 MiB / 1 CPU |
| Instâncias mínimas / máximas | 0 / 2 |
| Concorrência por instância | 4 |
| Timeout da função | 60 segundos |
| Deadline total de HTTPS/SEFAZ | 30 segundos, incluindo conexão/TLS e corpo |
| Corpo recebido / resposta cifrada | 256 KiB / 16 KiB |
| Resposta SOAP | 64 KiB, sem descompressão |
| Intervalo por CNPJ | 180 segundos, compartilhado entre instâncias |

Esses limites controlam recursos e concorrência; não são teto monetário de cobrança. Não há instância mínima aquecida. O primeiro acesso pode ter cold start.

## Autenticação e certificado

O endpoint precisa de invocação de rede pública para o Worker Sites alcançá-lo. **Toda operação exige autenticação da aplicação por envelope AES-GCM**, com TTL e contexto vinculados ao site PLN, proprietário, empresa, revisão, certificado, ambiente e operação. CORS está desativado; não há fluxo de navegador nem Firebase client SDK neste serviço.

`PLN_FISCAL_BRIDGE_KEY_V1` é um secret de 32 bytes aleatórios em base64, exclusivo da comunicação entre Worker e bridge. Deve ser a mesma chave nesses dois runtimes e **diferente de `PLN_FISCAL_VAULT_KEY_V1`**. Não gravar valor em código, parâmetros públicos, arquivo versionado, argumento de comando, logs ou chat. Configure-o no Secret Manager por entrada padrão segura. O bridge não recebe nem precisa da chave mestra do cofre R2.

O Worker seleciona e abre o certificado ativo no cofre e envia PFX/senha dentro do envelope autenticado. O bridge valida novamente estrutura PKCS#12, posse da chave, CNPJ, fingerprint e validade, extrai PEM apenas em memória e usa `https.request` com TLS mínimo 1.2, verificação de hostname e `rejectUnauthorized: true`. Não há redirect, URL ou XML fornecido pelo chamador. O destino e o SOAP são constantes do código.

PFX, senha, PEM, envelope recebido e chave não são persistidos no Firestore nem enviados a logs. Buffers próprios são sobrescritos quando possível; strings e cópias internas dos runtimes não têm promessa de apagamento físico imediato. Não existe endpoint de download do material privado.

## Persistência e repetição

Firestore é usado apenas como controle durável do bridge, em duas coleções exclusivas:

- `plnFiscalBridgeRequestsV1`: identidade HMAC da operação, estado, horários e resultado limitado.
- `plnFiscalBridgeCooldownsV1`: horário mínimo da próxima consulta para o hash do CNPJ.

Uma transação reserva requestId e cooldown **antes** da conexão mTLS. A mesma tentativa com o mesmo conteúdo retorna o resultado salvo ou estado indeterminado/em processamento, sem outra chamada. Novo envelope com IV/TTL diferente pode recuperar o resultado da mesma operação, porque a identidade é HMAC semântico; alteração de contexto, PFX ou senha gera conflito.

Uma resposta perdida do Firestore após mTLS não é apresentada como resultado confirmado. O registro permanece rastreável e uma repetição não refaz a consulta. Não há retries automáticos para a SEFAZ. Depois do intervalo, uma nova consulta precisa de novo requestId autorizado pelo Worker. Não exclua registros de tentativa como forma de destravar uma consulta: isso removeria a proteção contra replay. Esta versão não configura TTL automático.

## Configuração antes de publicar

1. Identificar o projeto Firebase/Google Cloud autorizado e sua conta de cobrança. Confirmar região e orçamento de operação; não criar outro projeto por suposição.
2. Identificar as instâncias e a edição Firestore do projeto autorizado antes de escolher ou criar o banco. Confirmar suporte à API Native/Core do Admin SDK e ao banco `(default)` usado pelo adaptador, e então habilitar os serviços de Functions/Cloud Run/build exigidos pelo deploy. A edição e a região do banco não são provisionadas automaticamente por estes arquivos.
3. Criar uma conta de serviço dedicada. Informar seu e-mail em `PLN_FISCAL_SERVICE_ACCOUNT`, parâmetro não secreto da função. Conceder acesso de dados Firestore (`roles/datastore.user`) e acesso somente ao secret `PLN_FISCAL_BRIDGE_KEY_V1`. Não conceder papel Owner/Editor nem distribuir chave JSON. A conta de implantação precisa das permissões próprias para publicar e usar essa identidade.
4. Configurar o secret pelo mecanismo seguro da plataforma, compartilhando-o exclusivamente com o Worker autorizado. Nenhum certificado deve ser colocado no Secret Manager deste serviço: ele chega por requisição cifrada.
5. Para **projeto novo sem outros dados**, `firestore.new-project.rules` é um protótipo deny-all para acesso de clientes; `firebase.new-project.json` é uma configuração separada para essa publicação. O `firebase.json` principal não publica regras. No projeto PLN, as regras criadas pelo Console foram inspecionadas e negam leituras e escritas de clientes; ainda não houve ensaio remoto de acesso por SDK ou auditoria do IAM da função.
6. Para **projeto existente**, revisar as regras atuais e assegurar que clientes não acessem as duas coleções do bridge. Não substituir as regras pelo arquivo deny-all. Uma negação específica não neutraliza outra regra wildcard que já permita acesso; a política existente precisa ser revisada integralmente. Admin SDK usa IAM e ignora Security Rules.
7. Instalar e verificar o pacote a partir deste diretório. Publicar apenas esta função/codebase no projeto escolhido; não usar deploy geral sobre módulos da fábrica.
8. Conferir a URL implantada, configurar URL e secret correspondentes no Worker e realizar uma consulta controlada em homologação pela interface. Só a resposta autenticada e validada altera o estado exibido pelo app.

Comandos de verificação local, sem provisionamento:

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run build
```

Comando de publicação para o operador autorizado, depois da configuração (não é executado pelos testes; a versão da CLI coincide com a do pacote desta entrega):

```sh
npx -y firebase-tools@15.37.0 deploy --only functions:pln-sefaz-bridge --project pln-erp---sp
```

O predeploy empacota os módulos TS compartilhados da aplicação em `lib/index.cjs`. Portanto rode o build a partir do checkout completo antes do upload. O artefato contém o código compartilhado; a execução remota não precisa do restante do repositório. O script `gcp-build` vazio impede que o buildpack remoto tente recompilar fontes compartilhadas que não fazem parte do pacote enviado. Não configure `GOOGLE_NODE_RUN_SCRIPTS` para sobrepor essa decisão. Esse comportamento segue a [configuração oficial do buildpack Node.js](https://docs.cloud.google.com/docs/buildpacks/nodejs).

## Pacote de implantação pelo Cloud Shell

Quando a sessão de desenvolvimento não puder acessar a implantação Google, o operador pode executar o pacote autocontido no Cloud Shell do projeto autorizado. Esse caminho usa a sessão Google do operador e não transfere credenciais de login para o ERP ou para esta conversa.

O caminho recomendado é **Fiscal → Empresas e certificados → Conexão SEFAZ → Baixar pacote** no ERP. A chave privada RSA de ativação permanece no secret persistente do servidor; o ZIP inclui somente a chave pública correspondente e o escopo do proprietário autenticado. O download e a importação não dependem da continuidade de uma conversa.

Para operação técnica fora da interface, o empacotador `scripts/package-bootstrap.mjs` recebe uma chave pública RSA, o escopo obtido do ERP e um caminho de saída. Deve ser executado depois do build e do registro do commit da entrega:

```sh
node scripts/package-bootstrap.mjs --public-key /caminho/chave-publica.pem --output /caminho/pln-sefaz-bootstrap.zip --owner-scope ESCOPO_FORNECIDO_PELO_ERP
```

Somente arquivos permitidos entram no ZIP: bundle da função, dependências fixadas, configuração restrita, scripts, instruções e chave pública. A chave privada, certificados, senhas, arquivos de login e valores de secrets ficam fora do pacote. O manifesto registra os hashes reais dos arquivos; o empacotador técnico registra o commit disponível, enquanto o pacote dinâmico usa `sourceCommit: null`, pois o runtime não conhece um SHA verificável. O manifesto auxilia a conferência de integridade, mas não é uma assinatura do Google.

Após enviar o ZIP ao Cloud Shell, o operador extrai e executa:

```sh
unzip pln-sefaz-bootstrap.zip
bash pln-sefaz-bootstrap/preparar.sh
```

O instalador confere conta ativa, projeto, cobrança e banco já existente; prepara a conta de execução dedicada e o segredo exclusivo da ponte; publica somente `pln-sefaz-bridge`. Divergência de projeto/banco interrompe a operação. Um segredo existente é reutilizado, sem rotação automática. O instalador não modifica dados financeiros, regras de clientes ou a chave mestra do cofre.

Ao final, `implantacao-pln.json` descreve o estado observado, e `ativacao-pln.enc.json` contém a configuração cifrada por AES-GCM, com a chave de transporte protegida por RSA-OAEP-SHA256. Importe o arquivo `.enc.json` diretamente em **Importar ativação** no ERP. O relatório pode ser guardado para consulta. Não é necessário enviar esses arquivos ao chat, e o segredo aberto não é exibido nem gravado em arquivo.

O formato v2 vincula site e proprietário em AAD, label OAEP e conteúdo cifrado. A importação é autorizada antes de abrir o envelope e grava somente ciphertext e metadados no D1, com revisão de concorrência. Arquivos v1 ou de outra preparação são recusados. O pacote atual deve ser baixado novamente; ele reutiliza um segredo Google existente e compatível, sem rotação automática.

Se a chave privada persistente for perdida, um operador autorizado prepara outro par persistente e emite um pacote novo para o mesmo proprietário, reutilizando o segredo Google. A reimportação restaura o vínculo sem alterar o cofre de certificados. Em caso de comprometimento, é necessária rotação coordenada; a simples reemissão do mesmo segredo não é suficiente. Ver [procedimento e limites da ativação](../../docs/fiscal-activation-v25.md).

O arquivo cifrado protege o transporte; não substitui a conferência da implantação nem o teste autenticado da aplicação. A importação configura o ERP, e consultar a SEFAZ permanece uma etapa posterior explícita. Não existe transação atômica D1/Google. Uma falha intermediária pode deixar recursos já criados; o instalador informa o erro e pode reutilizar recursos compatíveis, sem apagar o projeto ou seus dados.

## Testes e limites da comprovação

`tests/bridge.test.mjs` verifica envelopes/autenticação, replay/corridas, cooldown, indisponibilidade da persistência, confirmação perdida, fingerprint e transporte com dependências controladas. O ensaio mTLS usa servidor HTTPS local e certificados OpenSSL inteiramente fictícios. Nunca usa o certificado do usuário nem o endpoint SEFAZ real.

O adaptador Firestore é exercitado com implementação transacional em memória, e não é apresentado como teste de banco Google real. As Security Rules fornecidas são um protótipo para bloquear clientes em um projeto novo; sua presença no repositório não comprova a segurança das regras implantadas. A implantação exige validar IAM, instância/edição/configuração Firestore, regras efetivas, domínio/CA de servidor e conectividade externa no ambiente escolhido. Nada nesta suíte equivale a homologação fiscal.

`tests/bootstrap.test.mjs` verifica o envelope de ativação, adulterações, formato do segredo, limites do banco, saídas de subprocessos e conteúdo permitido do pacote. Esses testes usam material sintético e não provisionam serviços Google.

Referências oficiais para configuração: [Funções HTTP](https://firebase.google.com/docs/functions/http-events), [execução e limites](https://firebase.google.com/docs/functions/manage-functions), [parâmetros e secrets](https://firebase.google.com/docs/functions/config-env).
