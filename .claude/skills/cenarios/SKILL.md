---
name: cenarios
description: Gera a matriz de cenários de uma funcionalidade, módulo ou integração da PLN Central. No modo teste, cobre caminho feliz, bordas, falhas, concorrência, permissões, tempo e volume. No modo negocio, simula cenários "e se" e aponta oportunidades de melhoria. Use ao planejar testes, revisar uma spec, investigar riscos ou explorar ideias de produto.
argument-hint: "[funcionalidade] [teste|negocio]"
---

# Cenários: $ARGUMENTS

Modo padrão: teste. Use o modo negocio quando o segundo argumento for `negocio`.

## Modo teste
Percorra cada dimensão e escreva cenários concretos (dado, ação, resultado esperado):
1. Caminho feliz e variações comuns.
2. Bordas: zero, negativo, máximo, vazio, texto longo, caracteres especiais, grade incompleta.
3. Falhas: rede, timeout, API externa fora do ar, falha no meio de um lote, arquivo corrompido, layout do CSV alterado.
4. Concorrência: dois usuários ou processos no mesmo saldo, pedido ou número.
5. Idempotência: o mesmo webhook, importação ou clique duas vezes; eventos fora de ordem.
6. Permissões: cada papel; usuário de outra empresa; usuário sem papel.
7. Tempo: virada de mês e de ano, 29/02, fuso, vencimento em fim de semana ou feriado, período fechado, posição antiga.
8. Volume: 10× e 100× o volume atual (custo de leitura, paginação, limites de lote).
9. Consistência: rateios fecham, saldos batem com movimentos, resumo bate com a origem.
10. UX: carregando, vazio, erro, lento, mobile.

Saída: tabela (id, cenário, dado ou estado, esperado, tipo de teste, prioridade P0 a P2). P0 vira teste automatizado agora, com o subagente `qa-cenarios`.

## Modo negocio
1. Descreva o estado atual do processo, com dados quando houver.
2. Simule de 3 a 5 cenários "e se" relevantes (ex.: frete +15%, comissão do marketplace muda, pedido mínimo do atacado sobe, prazo da facção dobra, saldo a faturar concentrado em poucos clientes), com impacto estimado em margem, giro, caixa ou prazo e premissas explícitas.
3. Proponha até 3 oportunidades (automação, relatório, regra, integração, recurso com IA), cada uma com esforço (P, M ou G), impacto e risco.
4. Recomende a primeira a fazer e explique por quê. Não implemente sem pedido; registre as oportunidades em `docs/MELHORIAS.md`.
