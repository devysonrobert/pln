# Migração do PLN: ChatGPT Sites → Cloudflare própria

Comandos para Windows 11 (PowerShell), na raiz do projeto. Nenhum token ou senha vai para o chat nem para arquivos do repositório.

## Branches

| Branch | Para quê |
|---|---|
| `sites-export` | v33 + tela `/migracao` (somente leitura). É a versão a publicar **no Sites** para exportar os dados. Não muda o login do Sites. |
| `main` | Versão para a Cloudflare própria: login por Cloudflare Access, build sem dependência do Sites. **Não publicar no Sites** (o login quebraria lá). |

## Pré-requisitos

- Node 22.13+ e o repositório clonado.
- `npm run install:ci`
- Copiar `lib/generated/planner-fiscal-snapshot.json` do checkout `pln-receber-301126` (o arquivo não veio no ZIP da v33; o build falha sem ele).

## 1. Exportar do Sites

1. Publicar a branch `sites-export` no ChatGPT Sites.
2. Com o sistema sem uso (ninguém editando), abrir `https://<site-atual>/migracao` e clicar **Exportar pacote (.zip)**.
3. Guardar o ZIP numa pasta privada. Ele contém dados financeiros e o certificado cifrado: não enviar por chat/e-mail.
4. Anotar o `ownerId` que aparece em `manifest.json` dentro do ZIP (é o identificador da conta antiga, usado no passo 4).

A tela mostra as tabelas fora do escopo (sem `owner_id`) quando existirem. Elas não são exportadas e precisam de análise antes da virada.

## 2. Criar a infraestrutura (uma vez)

```powershell
npx wrangler login
npx wrangler d1 create pln-db          # anote o database_id
npx wrangler r2 bucket create pln-arquivos
```

## 3. Build, schema e deploy

```powershell
$env:PLN_D1_DATABASE_NAME = "pln-db"
$env:PLN_D1_DATABASE_ID   = "<database_id do passo 2>"
$env:PLN_R2_BUCKET_NAME   = "pln-arquivos"
# Sem domínio próprio, ligue o endereço workers.dev:
$env:PLN_WORKERS_DEV      = "true"
npm run build
npx wrangler d1 migrations apply pln-db --remote --config dist/server/wrangler.json
npx wrangler deploy --config dist/server/wrangler.json
```

Com domínio próprio na Cloudflare: em Workers & Pages → `pln` → Settings → Domains & Routes → Add custom domain (ex.: `pln.seudominio.com.br`), e deixe `PLN_WORKERS_DEV` vazio no próximo build.

## 4. Login (Cloudflare Access)

1. Zero Trust (plano Free) → Access → Applications → Add → Self-hosted, apontando para o endereço do passo 3. Política: Allow, e-mails escolhidos. No workers.dev também dá para ativar em Workers → `pln` → Settings → Domains → Cloudflare Access.
2. Copie o **Application Audience (AUD) tag** e o **team domain** (`https://<time>.cloudflareaccess.com`).
3. Grave os segredos (o comando pede o valor; nada fica no histórico):

```powershell
npx wrangler secret put CF_ACCESS_TEAM_DOMAIN --config dist/server/wrangler.json
npx wrangler secret put CF_ACCESS_AUD --config dist/server/wrangler.json
npx wrangler secret put PLN_OWNER_MAP --config dist/server/wrangler.json
# PLN_OWNER_MAP: {"seu-email@dominio.com":"<ownerId do manifest.json>"}
```

Sem esses três segredos o Worker recusa tudo (falha fechada). Toda requisição precisa de um JWT do Access válido (assinatura, aud, iss, validade). Cabeçalhos de identidade enviados pelo navegador são descartados.

## 5. Importar e conferir

```powershell
node scripts/migration/importar.mjs --pacote C:\privado\pln-migracao-XXXX.zip --d1 pln-db --r2 pln-arquivos
node scripts/migration/importar.mjs --pacote C:\privado\pln-migracao-XXXX.zip --d1 pln-db --r2 pln-arquivos --aplicar
```

O primeiro comando só valida o pacote (linhas por tabela, SHA-256 de cada arquivo). O segundo grava e recusa rodar se o destino já tiver dados.

**Pacote acima de 2 GB** (o de 08/12/2026 tem 5,9 GB): o Node não lê o zip de uma vez, e o zip gerado no navegador passa de 4 GiB sem zip64 (offsets truncados; o Explorer/.NET recusa). Extraia para uma pasta local fora do OneDrive com um leitor que corrija os offsets e confira o CRC, e passe a pasta: `--pacote C:\privado\pln-migracao-XXXX\`. Cada envio ao R2 tem até 6 tentativas, e o progresso fica em `<pacote>.r2-enviados.txt`, ao lado do pacote. Se a gravação parar no meio, rode de novo com `--aplicar --somente-r2`: retoma de onde parou, sem tocar no D1. Para importar o mesmo pacote num bucket novo, apague esse arquivo antes.

Para conferir um pacote grande em `/migracao`, selecione juntos `manifest.json` e `r2/index.json` da pasta extraída.

Depois abra `/migracao` no endereço novo → **Conferir pacote** com o mesmo ZIP. Linhas por tabela, somas exatas de todas as colunas `*_cents` e SHA-256 de cada arquivo precisam bater. Qualquer divergência: não desligar o Sites.

## 6. Fiscal (só com aval do Zé)

O certificado A1 está cifrado com `PLN_FISCAL_VAULT_KEY_V1`, um segredo do Sites. Se for possível copiar o valor: `wrangler secret put PLN_FISCAL_VAULT_KEY_V1` e o cofre volta a funcionar. Se não: enviar o .pfx de novo pela tela do Cofre e refazer a ativação da ponte Firebase (`PLN_FISCAL_BRIDGE_URL`, `PLN_FISCAL_BRIDGE_KEY_V1`, `PLN_FISCAL_ACTIVATION_*`).

## 7. Virada e rollback

1. Congelar o uso do Sites, exportar de novo (pacote final), importar num D1 vazio (apagar e recriar `pln-db` se já tiver o ensaio) e conferir.
2. Passar a usar o endereço novo.
3. O Sites fica publicado e intacto por pelo menos 2 semanas. Para voltar, basta usar o endereço antigo; nada é apagado lá.

## Base de código

A `main` parte da **v35** publicada no Sites (v34 + `/migracao`), não da v33. Comparada à v33, a v35 traz o acervo público de fotos (`/api/acervo-publico/photos/<id>`, protegido pela chave `PLN_PUBLIC_ACERVO_READ_KEY`) e um snapshot fiscal mais novo. O ajuste "A Receber vazio" que existia só na cópia de trabalho da v33 não está na v35.

## Acervo público

A rota `/api/acervo-publico/photos/<uuid>` não usa login de usuário: o Worker a deixa passar sem JWT (só esse formato exato de caminho) e ela exige a chave própria. Para funcionar atrás do Access é preciso uma regra **Bypass** (ou service token) no Access só para `/api/acervo-publico/*`, além dos segredos `PLN_PUBLIC_ACERVO_OWNER_ID` e `PLN_PUBLIC_ACERVO_READ_KEY`. Sem isso, a galeria externa recebe a tela de login.

## Fora desta versão

- `/mcp` (app do PLN dentro do ChatGPT) responde 404 atrás do Access. Religar depois com service token, se for usado.
- Chat interno (`pln_chat_*`): o SQL é aplicado manualmente e não está no escopo do exportador.
- Metadados customizados do R2 (`sha256` em fotos, dados do envelope no certificado) não são regravados pelo `wrangler r2 object put`. O código não os lê; o conteúdo é conferido por SHA-256.
