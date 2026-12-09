---
paths:
  - "**/*.{ts,tsx,mts,cts}"
---

# TypeScript

- `tsconfig` com `strict`, `noUncheckedIndexedAccess`, `noImplicitOverride` e `noFallthroughCasesInSwitch`. Não afrouxe para fazer compilar.
- Proibido: `any` (use `unknown` + narrowing), `as` para calar erro, `!` sem justificativa em comentário, `@ts-ignore` (se inevitável, `@ts-expect-error` com motivo).
- Tipos de domínio com marca (`EmpresaId`, `Sku`, `Cents`, `Bps`); uniões discriminadas para estados; `switch` exaustivo com `never`.
- Schemas Zod são a fonte da verdade dos tipos de fronteira (`z.infer`); `satisfies` para objetos de configuração.
- Erros tipados por domínio; nunca `throw 'texto'`; nunca `catch {}` vazio: trate, registre com contexto ou propague.
- Regras de negócio (preço, imposto, rateio, comissão, transições, indicadores) em funções puras, sem Firebase, testáveis isoladamente.
- Nomes: domínio em português sem acento (`contasReceber`, `ordemProducao`, `faccao`); termos técnicos em inglês (`repository`, `useQuery`, `handler`). Preserve a convenção já existente.
- Sem dependência circular; imports por alias de caminho; barrel files só na raiz de pacotes.
- Toda promise com `await` ou tratamento explícito; nada de promise solta em handler.
