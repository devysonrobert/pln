---
paths:
  - "**/fiscal/**"
  - "**/nfe/**"
  - "**/*nfe*"
  - "**/*NFe*"
  - "**/dfe/**"
  - "**/*.xsd"
  - "services/fiscal/**"
  - "lib/fiscal-*"
  - "services/sefaz-bridge/**"
---

# Fiscal — NF-e modelo 55 (SEFAZ-SP)

## Antes de tudo: quem emite
- Confirme no mapa de sistemas (`docs/ARQUITETURA.md`) quem emite cada tipo de nota. Se for o ERP da fábrica, a Central consome XML e dados e não emite.

## Fonte da verdade
- Manual de Orientação do Contribuinte (MOC) vigente, Notas Técnicas e schemas XSD do pacote de liberação vigente, no Portal Nacional da NF-e; portal da SEFAZ-SP para regras estaduais.
- Proibido inventar tag, grupo, `cStat`, regra de validação, CFOP, CST/CSOSN, `cClassTrib`, alíquota ou prazo. Sem fonte oficial, pare e diga exatamente o que precisa ser consultado. Use o subagente `auditor-fiscal`.
- Regras tributárias são configuração mantida e validada pelo contador (tabelas por NCM, operação, UF e regime); o código aplica, não decide.

## Reforma Tributária (IBS/CBS/IS): retrato de dez/2026, confirmar antes de usar
- LC 214/2025; leiaute da NF-e ajustado pela NT 2025.002-RTC.
- A versão 1.60 foi publicada em 04/12/2026, com produção em três etapas: 14/12/2026, 22/03/2027 e 26/04/2027.
- Campos do optante pelo Simples Nacional (`tpRegimeIBSCBS`, `cAtivSN`, `gTribSN`) estão na NT 2026.005; o leiaute entra em produção em 14/12/2026, e a obrigatoriedade deve ser confirmada.
- Versões anteriores da NT previam o grupo IBS/CBS obrigatório para Simples e MEI a partir de 04/01/2027: confirmar na versão vigente, com o contador.
- Modele os tributos como estrutura extensível por item (vários tributos convivendo até o fim da transição), nunca como colunas fixas de ICMS/PIS/COFINS.

## Arquitetura de emissão (se a Central emitir)
- Recomendado: provedor de API fiscal ou biblioteca madura e mantida, atrás de uma interface (`EmissorFiscal`). SOAP e assinatura XMLDSig feitos do zero só com ADR justificando.
- Emissão no servidor (Functions ou Cloud Run). Certificado A1 e senha em Secret Manager; alerta de vencimento com 30 dias de antecedência.
- Homologação (`tpAmb=2`) é o padrão; produção só por configuração explícita por empresa.
- Série e número reservados em transação; buracos tratados por inutilização; número nunca reaproveitado.
- Timeout ou falha de comunicação: **consulte o status antes de reenviar** (por chave ou recibo). Reenvio cego gera duplicidade.
- Idempotência pela chave de acesso, e o pedido de emissão tem chave própria para não emitir duas notas do mesmo pedido.
- XML validado contra o XSD antes de assinar e enviar.

## Guarda e eventos
- XML autorizado (`nfeProc`) e eventos (cancelamento, CC-e, manifestação) guardados em Storage com retenção pelo prazo legal (confirmar com o contador). O DANFE é derivado.
- Cada evento tem prazos e regras próprios: consulte a NT antes de implementar.
- DF-e: XMLs de compra importados com idempotência pela chave de acesso.

## Testes
- Fixtures com XMLs reais anonimizados (CNPJ, CPF e nomes trocados), cobrindo autorização, rejeição, denegação, timeout e duplicidade.
- Nenhum teste automatizado emite em produção.
