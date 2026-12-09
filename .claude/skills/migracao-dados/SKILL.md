---
name: migracao-dados
description: Planeja e executa migrações de dados e de schema na PLN Central (campo novo obrigatório, renomeação, mudança de estrutura, correção de dados gravados errado, carga inicial vinda do protótipo anterior ou do ERP da fábrica), com script idempotente, dry-run, lotes, backup e verificação por contagem. Use sempre que dados existentes precisarem mudar.
argument-hint: "[o que migrar]"
---

# Migração: $ARGUMENTS

Produção não é alterada sem OK explícito do Zé (gatilho de parada).

1. **Inventário**: coleções e campos afetados, volume (via `count()`), quem lê e quem escreve, Functions e telas dependentes, sistema dono do dado.
2. **Estratégia compatível** (expandir → migrar → contrair):
   - Expandir: o código passa a ler o formato antigo e o novo e grava no novo; `schemaVersion` incrementado.
   - Migrar: o script converte o legado.
   - Contrair: a leitura do formato antigo só sai depois de 100% migrado e verificado.
3. **Script** em `scripts/migracoes/AAAA-MM-DD-<slug>.(ts|py)`:
   - `--dry-run` como padrão; `--execute` explícito; `--project` obrigatório.
   - Idempotente (pula documentos já no `schemaVersion` novo); lotes pequenos ou BulkWriter; retomável por cursor; log de progresso.
   - Saída: lidos, alterados, ignorados e erros (com IDs).
4. **Ensaio**: emulador com dados de amostra → staging → relatório do dry-run em produção.
5. **Backup** antes de executar em produção (export ou PITR confirmado) e plano de rollback.
6. **Execução** em produção só depois do OK; acompanhe os logs.
7. **Verificação**: contagens antes e depois, amostragem e totais financeiros batendo.
8. **Registro**: ADR ou nota em `docs/ARQUITETURA.md` com data, script e resultado.

## Carga vinda de outro sistema (protótipo anterior ou ERP da fábrica)
Mapeie cada coleção ou campo antigo para o novo numa tabela, sinalize campos ambíguos, normalize dinheiro para centavos e datas para o padrão, e preserve os IDs de origem (`origemId`) para rastreio e reprocesso.
