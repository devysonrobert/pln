---
paths:
  - "**/integracoes/**"
  - "**/integrations/**"
  - "**/adaptadores/**"
  - "**/adapters/**"
  - "**/sincronizacao/**"
  - "**/sync/**"
  - "**/erp-fabrica/**"
  - "**/fabrica/**"
  - "**/marketplaces/**"
  - "**/mercado-livre/**"
  - "**/mercadolivre/**"
  - "**/shopee/**"
  - "**/webhooks/**"
  - "lib/*-csv.ts"
  - "lib/*-import*.ts"
  - "lib/fiscal-sieg-*"
  - "app/api/import/**"
---

# Integrações — ERP da fábrica, marketplaces e outras APIs

## ERP da fábrica
- Camada anticorrupção: um adaptador por origem (`csv`, `api-v1`...) traduz para o contrato canônico em `packages/shared`. Telas, resumos e regras só conhecem o contrato canônico.
- O contrato de integração vive em `docs/integracoes/CONTRATO-ERP-FABRICA.md`. Enquanto o ERP da fábrica estiver em construção, proponha ao Zé o que pedir à equipe de lá (IDs estáveis, sincronização incremental, exclusões explícitas, dicionário de dados) em vez de se adaptar a exportações frágeis.
- Chave de idempotência: ID da origem + versão (ou `updatedAt`). Registro mais antigo nunca sobrescreve um mais novo.
- Sincronização incremental por cursor (`updatedAt` + `id`); carga completa (posição) para reconciliação periódica.
- Exclusão ou cancelamento na origem chega como marca explícita; ausência numa carga parcial não significa exclusão.
- Detecte mudança de layout (coluna nova, removida ou renomeada; tipo diferente) e pare a carga com relatório, em vez de importar dado errado.
- Relatório de reconciliação por carga: totais de peças e valores por período, iguais aos da origem.

## Webhooks e filas
- Validar origem ou assinatura quando a plataforma oferecer; responder 2xx rápido e processar em fila (Cloud Tasks, Pub/Sub ou fila no Firestore) com dead-letter e reprocessamento manual.
- Notificação é aviso, não dado: busque o recurso atualizado na API antes de agir.
- Idempotência por (plataforma, recurso, id, evento ou versão); eventos podem chegar repetidos e fora de ordem.

## OAuth e limites
- Tokens só no servidor (Secret Manager ou documento restrito); renovação antes de expirar e serializada (transação ou lock), porque um refresh token pode ser de uso único e duas renovações simultâneas derrubam a sessão.
- Backoff exponencial com jitter; respeitar 429 e cabeçalhos de limite; nunca loop de retry sem teto.

## Marketplaces
- Mapeamento explícito SKU interno ↔ anúncio/variação por canal; estoque publicado = disponível − reserva de segurança do canal; sincronização com debounce.
- O sistema dono do estoque e do preço (conforme o mapa) é a fonte da verdade; divergência do marketplace gera alerta, não sobrescrita silenciosa.
- Pedido do marketplace vira pedido interno com snapshot (valores, taxas, frete, comprador) e chave `canal_orderId`.
- Conciliação de repasses: pedido → taxas → líquido → repasse; diferenças sinalizadas.

## Em toda integração
- A documentação oficial da API é a fonte; campo, endpoint ou limite não confirmado fica marcado como "a verificar".
- Sandbox ou ambiente de homologação antes de produção; logs sem token e sem dados pessoais.
