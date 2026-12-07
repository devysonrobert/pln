# Integração fiscal inicial — importação manual de NF-e

## Entrega implementada

`lib/fiscal-xml.ts` interpreta localmente um XML completo de NF-e de mercadorias, modelo 55, leiaute 4.00, contendo `NFe` e `protNFe`. A raiz padrão é `nfeProc`; `procNFe` é aceito como alias explícito de compatibilidade deste importador. O documento é transformado em **rascunho financeiro**, sem consulta remota ou escrita automática neste módulo.

API:

```ts
parseFiscalXml(xml: string, options: {
  companyCnpj: string;
  direction: "payable" | "receivable";
}): Promise<FiscalXmlDraft>
```

O CNPJ selecionado precisa coincidir com o emitente para contas a receber e com o destinatário para contas a pagar. O campo `tpNF` da nota não define sozinho a direção no ERP: uma venda emitida pelo fornecedor é uma entrada para a empresa destinatária. Notas de entrada emitidas pela própria empresa, devoluções e outras finalidades especiais exigem tratamento e revisão próprios.

Este primeiro fluxo é B2B: emitente e destinatário precisam de CNPJ. CPF e destinatário estrangeiro geram erro específico, sem adaptação silenciosa de documento.

## Validações e conservação dos dados

- Parser `fast-xml-parser` com conversão numérica automática desligada. Número, série, CNPJ e chave permanecem strings.
- XML bem formado, namespaces esperados, limites de tamanho/estrutura e cardinalidade dos campos consumidos.
- DOCTYPE, declaração de entidades e entidades desconhecidas rejeitados. Entidades XML predefinidas e referências de caracteres válidas são decodificadas sem resolver recursos externos.
- NF-e modelo 55 e ambiente de produção; homologação não alimenta o financeiro real.
- Protocolo com `cStat` 100 ou 150 e número de 15 ou 17 caracteres preservado como string; chave, ambiente e digest declarados coerentes com o documento.
- Chave de acesso, campos componentes e dígitos verificadores conferidos. CNPJ alfanumérico é preservado nas primeiras 12 posições, mantendo os dois DVs numéricos. Chave de acesso aceita `[0-9]{6}[A-Z0-9]{12}[0-9]{26}`.
- Valores monetários com duas casas decimais convertidos por `BigInt` para centavos inteiros; sem `parseFloat`, arredondamento silencioso, valores negativos ou notação exponencial.
- Vencimentos são datas civis válidas. Sem duplicatas, o resultado mantém a lista vazia e exige revisão; sem vencimento, mantém `null`. Nenhum prazo de 30 dias ou parcela automática é criado.
- Soma de duplicatas diferente do total da nota ou da fatura gera revisão explícita. Pagamento parcial, desconto, juros e saldo efetivo precisam ser conciliados antes de efetivar títulos; o importador não presume quanto ainda está em aberto.
- O texto XML original é devolvido sem alteração, acompanhado de SHA-256 sobre seus bytes UTF-8. O chamador deve armazená-lo em local privado e não imprimi-lo em logs.

## O que esta validação não garante

O arquivo foi fornecido pelo usuário. A leitura de um protocolo com indicação de autorização **não prova autenticidade criptográfica nem situação fiscal atual**. Uma nota autorizada no passado pode ter sido cancelada posteriormente sem esse evento constar do arquivo enviado.

O retorno contém:

```json
{"signatureVerified":false,"sefazConsulted":false,"currentStatusVerified":false}
```

A implementação confere a referência da assinatura e a igualdade do digest declarado no protocolo; **não** recalcula XML canonicalizado, não verifica a assinatura/cadeia do certificado e não valida o documento contra todos os XSDs e regras tributárias oficiais. As verificações estruturais e financeiras específicas não substituem essas etapas. O aviso acompanha inclusive os rascunhos cujas parcelas estão completas.

Eventos, resumos, notas sem protocolo e protocolos que indicam cancelamento/rejeição/denegação não entram como NF-e autorizada completa. Uma nota cancelada posteriormente só poderá ser identificada por atualização fiscal confiável ou informação adicional validada.

## Integração futura de recebidas e emitidas

Uma conexão com um provedor fiscal ou com os serviços oficiais será uma implantação separada:

1. Selecionar empresa/CNPJ, ambiente, provedor e escopos autorizados.
2. Guardar certificado A1 e senha exclusivamente em armazenamento de segredos do servidor, com acesso mínimo, auditoria, expiração e substituição. Não enviar chave privada ao navegador, ao chat ou aos logs.
3. Obter documentos por API autenticada e manter cursor/NSU por empresa e ambiente. Persistir a última posição confirmada somente após gravar e deduplicar o lote.
4. Diferenciar XML completo, resumo e evento. Um resumo não contém elementos suficientes para inventar parcelas ou condições de cobrança.
5. Versionar normalização e status; aplicar eventos de cancelamento sem apagar evidências anteriores. Reprocessamentos devem ser idempotentes por chave, empresa e tipo de documento/evento.
6. Conciliar títulos e pagamentos antes de alterar saldos. Nota emitida, nota recebida e título em aberto são fatos distintos.
7. Definir e testar validação criptográfica, cadeia de confiança e consulta atual de situação quando aplicáveis.

Manifestação do destinatário, ciência da operação, confirmação, desconhecimento e operação não realizada são atos específicos. **Não estão implicitamente autorizados pela importação de XML nem pela futura contratação de um conector**. O futuro fluxo precisa apresentar a operação concreta e tratar sua autorização de modo explícito.

Nenhum certificado foi solicitado ou carregado, nenhuma manifestação foi enviada e nenhum serviço SEFAZ foi acionado nesta entrega.

## Testes

Executar `node scripts/test-fiscal-xml.mjs` após instalar as dependências do projeto. As fixtures são inteiramente sintéticas e usam texto com estrutura de assinatura, sem assinatura criptográfica válida. A suíte cobre entrada/saída por empresa, CNPJ alfanumérico, SHA-256, ausência de duplicatas, vencimento ausente, pagamento parcial, documento incompatível, DTD, XML malformado, modelo, homologação, protocolo divergente, valores inexatos, duplicidades e limites. Passar nesses testes não implica validação fiscal externa.

## Referências técnicas consultadas em 27/11/2026

- [Portal NF-e — NT 2026.004, CNPJ alfanumérico](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?AspxAutoDetectCookieSupport=1&conteudo=BTZQzgsO9Ws%3D).
- [Portal NF-e — NT Conjunta 2025.001, CNPJ alfanumérico](https://www.nfe.fazenda.gov.br/POrtal/exibirArquivo.aspx?AspxAutoDetectCookieSupport=1&conteudo=5ZkvIZt10mQ%3D).
- [SEFAZ Paraná — MOC e algoritmo alfanumérico dos DF-e](https://moc.sped.fazenda.pr.gov.br/CTe/TabelasEInformacoes.html).
- [SEFAZ Paraná — protocolo de autorização NF-e, incluindo número com 15 ou 17 caracteres](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFeRetAutorizacao.html).
- [Repositório oficial fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser).

As referências de CNPJ e chave foram usadas para compatibilidade de formato e cálculo; nenhuma implementação de consulta foi presumida a partir delas.
