---
name: checklist-deploy
description: Checklist de publicação da PLN Central (Hosting, Functions, Rules, índices, Cloud Run, Workers), com verificações, ordem segura, backup e plano de rollback. Só roda quando o Zé chama /checklist-deploy.
disable-model-invocation: true
argument-hint: "[alvo: dev|staging|prod] [componentes]"
allowed-tools: Bash(git status *), Bash(git log *), Bash(git diff *), PowerShell(git status *), PowerShell(git log *), PowerShell(git diff *)
---

# Checklist de deploy (alvo: $0)

## Antes
- [ ] Branch e commit corretos; árvore limpa (`git status`).
- [ ] Typecheck, lint, testes, build e testes de Rules no emulador passando, rodados agora.
- [ ] `/revisar` sem bloqueantes.
- [ ] Projeto-alvo confirmado: alias `$0` em `.firebaserc`, e todo comando com `--project`.
- [ ] Segredos e env vars do alvo existem (liste os nomes, nunca os valores).
- [ ] Índices novos publicados e **construídos** antes do código que os usa.
- [ ] Rules novas compatíveis com o código em produção durante a transição.
- [ ] Migrações: dry-run revisado e backup ou PITR confirmado.
- [ ] Custo: instâncias mínimas, agendamentos ou APIs pagas novos listados.
- [ ] Contrato com o ERP da fábrica: mudança combinada com a equipe de lá, se houver.

## Ordem sugerida
1. Índices → 2. Functions e back-end compatíveis com o front antigo → 3. Rules → 4. Hosting e front → 5. Migração, se houver → 6. Remoção do código legado em deploy posterior.

## Execução
- `prod`: apresente os comandos exatos em PowerShell e **aguarde o OK do Zé**; não execute por conta própria.
- `dev` ou `staging`: execute se o Zé pediu o deploy nesta sessão.

## Depois
- [ ] Smoke test dos fluxos críticos (login por papel, carteira, pedido, faturamento, painel).
- [ ] Logs e erros das Functions sem anomalia nos primeiros minutos.
- [ ] Plano de rollback anotado (versão anterior do Hosting, redeploy da tag anterior das Functions).
- [ ] Registro do que subiu, quando, e de qual commit ou tag.
