# Contrato de integração: ERP da fábrica → PLN Central

> Rascunho para alinhar com a equipe que está desenvolvendo o ERP da fábrica. Enquanto a integração direta não existir, o CSV atual é tratado como uma versão deste contrato. Como o sistema deles ainda está em construção, este é o momento de pedir o formato certo.

## 1. Escopo e dono de cada dado
| Domínio | Sistema dono | Entra na Central como | Frequência | Observações |
|---|---|---|---|---|
| Carteira (pedidos, itens, entregas) | ERP da fábrica | posição completa + mudanças incrementais | _definir_ | hoje via CSV |
| Faturamento (notas e itens) | _definir_ | | | |
| Produtos (referência, cor, tamanho, grade) | _definir_ | | | |
| Clientes e grupos econômicos | _definir_ | | | |
| Estoque e produção | _definir_ | | | |

## 2. Identidade e chaves
- Toda entidade tem ID estável e imutável na origem, nunca reaproveitado (ex.: `pedidoId`, `itemId` = pedido + sequência, `referencia`, `sku`).
- Empresa identificada por CNPJ; cliente por CNPJ/CPF + código interno; grupo econômico com código próprio.

## 3. Formato
- Preferência: API HTTPS com JSON (ou eventos/webhooks). CSV só como contingência.
- Dinheiro em centavos inteiros (ou decimal como texto com ponto, sem separador de milhar); quantidades com unidade explícita.
- Datas com fuso em ISO 8601 (`2026-12-09T14:30:00-03:00`); datas civis como `AAAA-MM-DD`.
- UTF-8; nomes de campo estáveis e documentados; valores ausentes como `null`, nunca zero.

## 4. Sincronização
- Incremental por cursor (`updatedAt` + `id`, em ordem estável), devolvendo o que mudou desde o último cursor.
- Exclusão e cancelamento como marca explícita (status + data), nunca sumiço silencioso.
- `versao` ou `updatedAt` por registro, para descartar atualização que chegue fora de ordem.
- Carga completa (posição) sob demanda, para reconciliação.
- Carteira: vendido, faturado e cancelado em campos separados, por item e por entrega.

## 5. Segurança
- Credencial de serviço por sistema, com rotação; HTTPS obrigatório; lista de IPs permitidos, se possível.
- Escopo mínimo: a Central lê só o necessário; dados pessoais apenas quando indispensáveis (LGPD).

## 6. Qualidade e erros
- Dicionário de dados com tipo, obrigatoriedade e exemplo de cada campo.
- Erros com código e mensagem; limites de taxa documentados.
- Reconciliação: totais por período (peças e valores) iguais dos dois lados.

## 7. Ambientes e versões
- Ambiente de homologação com dados de teste.
- Contrato versionado (`v1`, `v2`), com aviso prévio de mudanças incompatíveis e período de convivência.

## 8. Responsáveis
| Item | Fábrica | PLN |
|---|---|---|
| Contato técnico | | |
| Aprovação de mudanças no contrato | | |
| Suporte a incidentes | | |
