---
name: revisar
description: Revisão independente do trabalho atual na PLN Central por subagentes que não viram a implementação (revisor-codigo sempre; auditor-dados, auditor-fiscal e designer-ui conforme os arquivos tocados), com consolidação, confirmação e priorização dos achados. Use antes de declarar pronta uma mudança média ou grande, ou quando o Zé pedir revisão.
argument-hint: "[base do diff, padrão main]"
allowed-tools: Bash(git status *), Bash(git diff *), Bash(git log *), PowerShell(git status *), PowerShell(git diff *), PowerShell(git log *)
---

# Revisão independente

Base do diff: o argumento informado ($ARGUMENTS) ou, se vazio, `main` (ou a branch padrão do repositório).

1. **Escopo**: `git status --short`, `git diff --stat` contra a base e arquivos não rastreados.
2. **Revisores**:
   - Sempre: `revisor-codigo`.
   - Firestore, Rules, Functions, estoque, financeiro, carteira, importações e integrações: `auditor-dados`.
   - Fiscal, XML, NF-e e tributos: `auditor-fiscal`.
   - Telas, componentes, painéis e estilos: `designer-ui`.
3. **Delegação autocontida**, em paralelo: objetivo da mudança, caminho da spec, base do diff, arquivos tocados e o pedido "reporte só defeitos sustentáveis, com cenário".
4. **Consolidação**: remova duplicatas, **confirme cada achado no código** (descarte o que não se sustenta) e ordene em Bloqueante → Importante → Menor.
5. **Correção**: corrija bloqueantes e importantes (salvo os que caem em gatilho de parada) e rode a verificação de novo. Achados menores fora do escopo vão para `docs/MELHORIAS.md`.
6. **Relatório**: achados corrigidos, achados em aberto com justificativa e verificação executada.
