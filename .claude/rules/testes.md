---
paths:
  - "**/*.{test,spec}.{ts,tsx,js,mjs}"
  - "**/tests/**"
  - "**/__tests__/**"
  - "**/e2e/**"
  - "**/vitest.config.*"
  - "**/playwright.config.*"
  - "scripts/test-*.mjs"
---

# Testes

- Pirâmide: unitário (regras puras) → integração no Emulator Suite (Rules, Functions, transações) → E2E com Playwright só nos fluxos críticos (login por papel; pedido → reserva → faturamento → baixa; importação de posição; importação de XML).
- Regra financeira ou fiscal nova: teste primeiro (vermelho → verde).
- Casos obrigatórios conforme o tema: arredondamento e rateio; concorrência (duas transações no mesmo saldo); retry idempotente (mesmo evento duas vezes); permissão negada; vazio; limites (0, negativo, máximo); datas (virada de mês e de ano, 29/02, fuso, vencimento em fim de semana ou feriado).
- Importações: arquivo repetido, coluna faltando, coluna renomeada, valor ausente (imputação marcada), linha inválida no meio do lote; reconciliação de totais.
- Determinismo: relógio fake, IDs controlados, sem rede real, emulador limpo por suíte.
- Fixtures realistas e anônimas, nunca dados reais de clientes; CNPJ e CPF de teste válidos gerados.
- Teste intermitente é bug: conserte, não pule.
- O nome do teste descreve a regra de negócio: `"baixa parcial mantém saldo da parcela"`.
