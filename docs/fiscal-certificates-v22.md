# Certificados A1 — armazenamento e vínculo local v22

## Escopo

Esta entrega torna funcional o envio de arquivo PFX/P12 A1 eCNPJ RSA, com senha, validação local e armazenamento cifrado no servidor. O cadastro da empresa continua isolado por proprietário. Vincular um certificado não conecta a SEFAZ, não transmite nota, não ativa certificado de terceiros e não comprova confiança da cadeia ou situação de revogação na autoridade certificadora.

O usuário vê metadados e pode substituir ou **desvincular o certificado**. Desvinculação é bloqueio de uso local, sem pedido de revogação à AC. O histórico de vínculo permanece registrado, inclusive após remoção do objeto cifrado.

### Uso no aplicativo

Abra **Fiscal → Empresas e certificados → Vincular certificado** no cartão da empresa. Confira o CNPJ, selecione o A1, digite a senha no campo protegido, confirme a autorização e use **Validar e vincular**. Depois do vínculo, **Ver certificado** permite consultar os dados, substituir ou desvincular. A senha nunca precisa ser enviada pela conversa.

O formulário tem POST multipart explícito, limpeza de arquivo/senha após a tentativa, proteção de navegação durante o envio e reconciliação do resultado pelo identificador da tentativa. Quando uma consulta confirma que o envio ainda está pendente, **Atualizar status** e **Reiniciar envio** permitem continuar sem aguardar indefinidamente. O navegador não recebe uma opção de baixar o material privado.

## Arquivos e dados

- `lib/fiscal-certificate-types.ts`: contratos, limites e texto/versionamento da autorização.
- `lib/fiscal-certificate-crypto.ts`: parser PKCS#12, validação local, envelope AES-GCM e HMAC; implementação e testes criptográficos separados.
- `lib/fiscal-certificate-store.ts`: vínculo, CAS, idempotência, auditoria, R2 e limpeza rastreável.
- `app/api/fiscal/certificates/route.ts`: transporte autenticado.
- `fiscal_certificates`: somente metadados explicitamente selecionados, hashes, referência ao objeto cifrado, consentimento e situação.
- `fiscal_certificate_requests`: estado da tentativa e identidade HMAC para upload; nunca senha em texto ou hash simples da senha.
- `fiscal_certificate_rate_limits`: até cinco novas validações por proprietário/empresa em uma janela de minuto.

As três tabelas são adicionadas pela migration oficial `0012_friendly_blue_shield.sql`. O índice parcial admite apenas um certificado ativo por proprietário/empresa. Não há migração de dados existentes, exclusão de empresas ou alteração de títulos.

## Upload e autorização

`POST /api/fiscal/certificates` usa multipart com `companyId`, `expectedRevision`, `requestId`, `file`, `password`, `consentVersion` e `consentAcknowledged=true`. O arquivo tem limite de **128 KiB**, o corpo multipart de **196 KiB** e a senha de **256 caracteres**, preservando espaços. Não se presume tipo de certificado com base na extensão do arquivo: o conteúdo é validado pelo parser.

O servidor autentica antes da leitura do corpo, confere a empresa do proprietário e obtém o CNPJ autoritativo do cadastro. A empresa precisa estar ativa para receber novo vínculo. Campos desconhecidos ou repetidos são recusados.

O formulário apresenta o texto versionado:

> Confirmo autorização para armazenar este certificado e utilizá-lo nas operações fiscais que eu confirmar neste sistema.

Versão atual: `a1-vault-v1`. O evento do vínculo registra versão, data/hora do servidor e identidade autenticada. A senha não faz parte do evento, dos metadados ou do retorno HTTP.

## Criptografia e separação de responsabilidades

O store chama o módulo criptográfico com o PFX, senha e contexto de proprietário/empresa/CNPJ/certificado. O R2 recebe somente o envelope cifrado e um hash do ciphertext. A chave mestra é fornecida por `PLN_FISCAL_VAULT_KEY_V1`, secret do runtime em base64 com 32 bytes, fora do repositório, D1 e R2. O banco registra apenas a versão não secreta `v1`.

O envelope usa AES-256-GCM nativo de WebCrypto, uma chave de dados aleatória por gravação, IVs aleatórios e contexto autenticado com proprietário, empresa, CNPJ, certificado e versão. HKDF separa as finalidades de proteção da chave e de HMAC. Este armazenamento não é um HSM nem uma chave não exportável: o backend autorizado pode abrir o envelope para operações futuras.

Senha, PFX e material privado ficam temporariamente na memória da requisição e dentro do envelope cifrado. A senha é incluída na identidade HMAC da tentativa para distinguir alterações sem produzir hash simples utilizável para tentativa offline de senha. O buffer local do PFX é sobrescrito ao final; isso não pretende garantir apagamento de todas as cópias internas de strings ou buffers do runtime.

Não existe endpoint para baixar PFX, senha, chave privada ou envelope. Respostas usam lista explícita de campos permitidos. Caminho do objeto, token de escrita, hash da tentativa e material de proteção não são retornados.

`vaultAvailable` indica disponibilidade dos bindings e formato da chave no ambiente. A ausência da chave impede novo upload seguro, mas **não impede desvincular** um certificado já associado. A conexão fiscal continua `not_configured` mesmo com certificado armazenado; `readiness=certificate_stored` descreve apenas armazenamento local.

## Consistência, concorrência e falhas

O upload não tenta simular uma transação distribuída entre R2 e D1:

1. Valida a tentativa e o certificado. Reenvio de uma identidade já preparada/concluída não consome outra validação do limite.
2. Grava no D1 um registro `pending`, a referência imutável ao objeto e a tentativa `processing`. Ainda não altera o certificado vigente.
3. Envia o envelope a um objeto R2 exclusivo, com escrita condicional para não sobrescrever um objeto existente.
4. Lê o objeto e confere o hash exato. Resposta perdida de PUT não é interpretada como ausência de gravação.
5. Um batch D1 valida revisão/empresa ativa/CNPJ, substitui o ativo, registra consentimento e evento e conclui a tentativa.
6. Só após desativação confirmada começa a limpeza do objeto anterior.

A revisão CAS também é verificada dentro do SQL. A alteração da empresa, do certificado ativo, do evento e da tentativa ocorre no mesmo batch. A tentativa é relida antes e depois da ativação; um gate que não executou por falha concorrente nunca retorna êxito.

Uma resposta perdida do D1 é reconciliada pela identidade exata persistida. Repetir upload concluído cujo certificado já foi substituído ou desvinculado retorna conflito, não sucesso de um certificado diferente.

### PUT sem resposta ou sem gravação

Se o objeto ainda não apareceu, a tentativa permanece rastreada, sem afetar o certificado anterior. Repetir a mesma tentativa pode concluí-la quando a gravação for observada. O usuário também pode iniciar novo envio com outro identificador; a revisão impede sobrescrita silenciosa se o envio anterior concluir primeiro.

Quando um novo vínculo é efetivado, uploads antigos ainda pendentes da empresa são encerrados como `failed`. Objetos cuja escrita continua ambígua não são excluídos com base apenas em uma leitura negativa. Suas referências continuam no banco. Se um objeto antigo chegar posteriormente, a limpeza confere o hash e exclui somente o objeto imutável correspondente, sem reativar a tentativa antiga.

A limpeza é repetida nas mutações e retentativas do módulo, em lotes limitados. Prioriza objetos já confirmados para exclusão e alterna os pendentes conferidos para não impedir o avanço das demais verificações. Falha de exclusão mantém estado rastreável para nova tentativa. **Não existe um job periódico nesta entrega**: um pendente sem novas interações pode permanecer registrado; isso não representa vínculo ativo nem autoriza uso fiscal.

## Consulta de estado e desvinculação

`GET /api/fiscal/certificates?companyId=...` retorna revisão da empresa, disponibilidade do cofre, certificado ativo, até 50 entradas recentes do histórico e texto/versionamento da autorização.

Opcionalmente `requestId` inclui `attempt` com ação, estado, certificado correspondente e `isCurrent`. Para upload, `isCurrent` significa que o certificado da tentativa ainda é o ativo. Para desvinculação, significa que aquele certificado está desvinculado e a empresa continua sem outro ativo. Tentativa não preparada, como erro de senha, retorna `attempt:null`. A UI não deve inferir conclusão da tentativa pela simples existência de um certificado anterior.

`POST` JSON ou `DELETE` recebe `action=unlink_certificate`, empresa, certificado, revisão e identidade da tentativa. Desvincula no D1 antes de excluir o objeto. A ação funciona com empresa arquivada e sem a chave mestra, preservando o controle de retirada de acesso. Não exclui documentos ou títulos e não altera a situação do certificado na AC.

## Verificação e limites

`scripts/test-fiscal-certificate-store.mjs` usa migrations reais em SQLite em memória, R2 simulado e uma fronteira criptográfica substituída por dados sintéticos/criptografia de teste. Isso isola as garantias de persistência; o parser/envelope reais possuem testes próprios do módulo criptográfico.

Os cenários do store verificam autorização por proprietário/empresa, limites, consentimento, senha com espaços, ausência de segredos no banco/retorno, cinco validações por minuto, retry sem consumir validação, substituição, CAS, resposta perdida no estágio/ativação/PUT, PUT tardio, novo envio após falha, histórico, leitura de tentativa, gate concorrente encerrado e desvinculação sem chave mestra.

`scripts/test-fiscal-certificate-worker.mjs` também executa o endpoint real, o parser, WebCrypto, D1 e R2 em workerd/Miniflare. O arquivo PKCS#12 é gerado independentemente pelo OpenSSL, com identidade fictícia, e os dados e a chave do cofre existem apenas no ambiente temporário do teste. Os cenários comprovam isolamento, senha/CNPJ incorretos, envio válido, ausência de plaintext no objeto/banco/resposta, repetição idempotente, substituição e desvinculação. Nenhum teste se conecta à SEFAZ ou utiliza o certificado real do usuário.

Esta versão não consulta CRL/OCSP, não verifica confiança em raiz ICP-Brasil, não administra revogação na AC, não configura fornecedor fiscal e não emite ou captura notas. Não promete apagamento de cópias de backups anteriores. Rotação da chave mestra e limpeza periódica precisam de procedimento operacional próprio; nunca substituir a chave v1 sem preservar a capacidade de ler os envelopes dessa versão.

Guardar um PFX não configura o transporte mTLS do Workers. A próxima etapa exige um conector fiscal configurado, próprio ou de um provedor, e testes reais de homologação antes da operação em produção. Não converter `certificateConfigured` em autorização automática de emissão.

## Referências técnicas

- [node-forge — changelog](https://github.com/digitalbazaar/forge/blob/main/CHANGELOG.md)
- [ITI — DOC-ICP-04](https://www.gov.br/iti/pt-br/assuntos/legislacao/documentos-principais/resolucao179_doc-icp-04_compilada.pdf)
- [Cloudflare — secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [Cloudflare — mTLS](https://developers.cloudflare.com/workers/runtime-apis/bindings/mtls/)
