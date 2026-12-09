# Kit Claude Code — PLN Central de Gestão

Guia para instalar, usar e manter as instruções do Claude Code neste projeto.

## O que vem no kit
| Caminho | Para quê | Carrega quando |
|---|---|---|
| `CLAUDE.md` | Constituição: papel, autonomia, sistemas de origem, invariantes, segurança, stack, pronto, melhoria contínua | Toda sessão |
| `.claude/rules/dominio-pln.md` | Vocabulário do negócio (carteira, posição, grade, facção...) | Toda sessão |
| `.claude/rules/` (outras 11) | Regras por área: núcleo do ERP, Firebase, APIs, fiscal, UI, TypeScript, integrações, testes, Python, Apps Script, Workers/Cloud Run | Quando o Claude lê ou edita um arquivo da área |
| `.claude/agents/` | 7 especialistas e revisores independentes | Quando o Claude delega ou você pede |
| `.claude/skills/` | 12 fluxos (`/nova-feature`, `/auditar-existente`...) | Quando você chama ou o Claude reconhece o caso |
| `.claude/settings.json` | Permissões (permitir, perguntar, bloquear) e hooks | Toda sessão |
| `.claude/hooks/guard.mjs` | Bloqueia segredos, push forçado, deploy sem projeto e exclusões amplas | Antes de comandos e de acesso a arquivos |
| `.claude/hooks/format.mjs` | Formata o arquivo editado com o Prettier ou o Biome do projeto | Depois de cada edição |
| `.claude/hooks/verificar-tipos.mjs` | Modo rigoroso opcional (typecheck antes de encerrar) | Só se você ativar |
| `docs/` | Arquitetura, backlog de melhorias, lições, modelos de ADR e spec, contrato com o ERP da fábrica | Lidos sob demanda |

## Instalação (PowerShell)
Requisitos: Claude Code atualizado (`claude update`), Node.js no PATH (os hooks usam Node) e Git.

```powershell
# 1. Vá para a raiz do projeto
Set-Location "C:\caminho\do\projeto"

# 2. Extraia o kit numa pasta temporária
Expand-Archive -Path "$HOME\Downloads\PLN-Central-de-Gestao-ClaudeCode.zip" -DestinationPath "$env:TEMP\kit-pln" -Force

# 3. Copie para o projeto sem sobrescrever arquivos que já existem
robocopy "$env:TEMP\kit-pln\PLN-Central-de-Gestao-ClaudeCode" . /E /XC /XN /XO /NFL /NDL
# Códigos de saída de 0 a 7 do robocopy indicam sucesso.

# 4. Confira o Node
node -v
```

Se o projeto já tinha `CLAUDE.md`, `.claude/settings.json` ou `docs/ARQUITETURA.md`, o robocopy mantém os seus. Compare e junte à mão, por exemplo:
`code --diff CLAUDE.md "$env:TEMP\kit-pln\PLN-Central-de-Gestao-ClaudeCode\CLAUDE.md"`

Teste o guard sem abrir o Claude:

```powershell
'{"tool_name":"Bash","tool_input":{"command":"cat .env"}}' | node .claude/hooks/guard.mjs; $LASTEXITCODE
# Esperado: a mensagem de bloqueio e o código 2.
```

## Primeira sessão
1. Na raiz do projeto, rode `claude` e aceite a confiança na pasta (sem ela, hooks e permissões `allow` não valem).
2. `/context`: confira se `CLAUDE.md` e `dominio-pln.md` carregaram. `/hooks`: dois hooks. `/agents`: sete subagentes. Digite `/` para ver as skills.
3. Peça `/auditar-existente mapa`. O Claude levanta a estrutura real, preenche `docs/ARQUITETURA.md` e completa `docs/MELHORIAS.md`, que já vem com 12 pontos da tela Carteira.
4. Ajuste no `CLAUDE.md` as seções **Comandos** e **Estrutura** ao que existe de verdade e preencha, em `docs/ARQUITETURA.md`, o **mapa de sistemas** (o que vem do ERP da fábrica).
5. Leve `docs/integracoes/CONTRATO-ERP-FABRICA.md` para a equipe da fábrica.

## Uso no dia a dia
| Você quer | Digite |
|---|---|
| Transformar uma ideia solta em especificação | `/refinar-pedido <ideia>` |
| Uma funcionalidade nova completa | `/nova-feature <descrição>` |
| Um módulo novo (ex.: facção, compras) | `/novo-modulo <nome> <objetivo>` |
| Saber onde algo pronto pode melhorar | `/auditar-existente <módulo, tela ou caminho de uma captura>` |
| Um painel ou indicador | `/painel <tema>` |
| Casos de teste ou cenários "e se" | `/cenarios <tema> teste` ou `/cenarios <tema> negocio` |
| Investigar um bug | `/depurar <sintoma>` |
| Revisão independente antes de fechar | `/revisar` |
| Mudar dados existentes | `/migracao-dados <o quê>` |
| Registrar uma decisão | `/adr <título>` |
| Fazer o Claude aprender com um erro | `/licoes <o que aconteceu>` |
| Publicar | `/checklist-deploy <dev, staging ou prod>` |

Mesmo sem comando, o Claude termina cada entrega com **Onde melhorar** (até 3 pontos com local exato) e registra no backlog.

## Ajustes finos
- **Autonomia**: calibrada para o Claude seguir sozinho e parar só nos 6 gatilhos da seção Autonomia do `CLAUDE.md`. Para mais controle, acrescente um gatilho (ex.: "mudanças em mais de 10 arquivos").
- **Modelo dos subagentes**: todos usam `model: inherit` (o mesmo da sessão). Para economizar, troque por `sonnet` ou `haiku` no cabeçalho do agente.
- **Preferências só suas** (não versionadas): crie `CLAUDE.local.md` na raiz.
- **Modo rigoroso (opcional)**: impede o Claude de encerrar o turno com erro de tipos. Acrescente em `.claude/settings.json`, dentro de `"hooks"`:

```json
"Stop": [
  {
    "hooks": [
      {
        "type": "command",
        "command": "node",
        "args": ["${CLAUDE_PROJECT_DIR}/.claude/hooks/verificar-tipos.mjs"],
        "timeout": 300
      }
    ]
  }
]
```

## Manutenção
- Uma vez por mês: `/doctor prompt-audit` (Claude Code 2.1.283 ou superior) aponta instruções desatualizadas, referências quebradas e contradições.
- `/usage` mostra quanto cada subagente e cada skill consomem.
- A cada ciclo, revise `docs/MELHORIAS.md` e `docs/LICOES-APRENDIDAS.md` e consolide regras repetidas.
- Mantenha o `CLAUDE.md` abaixo de 200 linhas: regra de uma área só vai para `.claude/rules/`, com `paths`.

## .gitignore recomendado

```gitignore
# Segredos
.env
.env.*
!.env.example
*.pfx
*.p12
*.key
*.pem
*-firebase-adminsdk-*.json
serviceAccount*.json
service-account*.json
functions/.secret.local
.runtimeconfig.json
secrets/

# Claude Code (pessoal)
CLAUDE.local.md
.claude/settings.local.json
.claude/agent-memory-local/
```

## Solução de problemas
- **Hook não roda**: confira `node -v` no mesmo terminal e `/hooks`; `claude --debug` mostra erros de hook. Hooks só rodam depois de aceitar a confiança na pasta.
- **Regra por área não carregou**: ela entra quando o Claude lê ou edita um arquivo que casa com `paths` (caminhos relativos à raiz do projeto). Confira com `/context`.
- **Por que há regras `PowerShell(...)` junto das `Bash(...)`**: no Windows com Git Bash, uma regra de bloqueio de Bash desliga a ferramenta PowerShell do Claude, a menos que exista uma regra PowerShell correspondente. O par mantém o PowerShell ativo e aplica a mesma regra nos dois shells.
- **O guard bloqueou algo legítimo**: o Claude deve explicar o bloqueio. Rode você mesmo o comando ou ajuste `guard.mjs` (o Claude pede sua confirmação para editar hooks e settings).
- **Plugins** (ex.: superpowers): convivem com o kit. Se uma skill do kit disputar o mesmo pedido com a de um plugin, acrescente `disable-model-invocation: true` à do kit para que ela só rode quando você chamar.
