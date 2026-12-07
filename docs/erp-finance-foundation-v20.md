# PLN — Primeira versão de pagar, receber e pedidos diretos

27/11/2026. Implementação na base existente. A migração Firebase continua uma etapa própria; este incremento não cria projeto, licença ou cobrança Firebase.

## Navegação

**Comercial → Pedidos:** Novo pedido e Importar pedidos (CSV/XLSX). Um cliente e um pedido por arquivo; planilha XLSX com uma aba de itens. A revisão é editável antes de confirmar. Modelo CSV disponível no fluxo. Cliente pode ser digitado sem cadastro. Pedido confirmado não cria recebível ou nota fiscal por si só.

**Financeiro:** Carteira simples, A receber, A pagar e Notas fiscais. A aba inicial conserva o fluxo importado existente. As bases não são somadas automaticamente; reconciliação entre uma nota antiga de CSV e uma nova nota de XML precisa de política própria.

### A pagar e A receber

- Lançamento manual com nome, grupo opcional, valor, vencimento e observação.
- Busca progressiva, mês de vencimento, situação e paginação.
- Saldo aberto, vencido, valores baixados e quantidade de títulos.
- Baixas parciais e totais com valor/data/observação.
- Cancelamento do saldo restante preservando os valores já baixados e o histórico.
- Consulta da NF-e de origem diretamente no título quando existente.
- Isolamento por proprietário, valores em centavos, revisão contra conflitos e proteção contra reenvio.

### Notas fiscais

- Importação de um XML completo de NF-e modelo 55 por vez, até 1 MiB.
- Fluxo inicial B2B com CNPJ emitente/destinatário, inclusive formato alfanumérico.
- CNPJ da empresa explicitamente informado e conferido com a direção escolhida.
- XML de entrada sempre prepara documento para revisão; títulos de AP são gerados após confirmação.
- XML de saída com parcelas completas e soma exata pode gerar AR na importação.
- Falta de parcelas/prazos, ou valor divergente, exige revisão.
- Até 100 parcelas por nota. A soma positiva pode ser menor que a NF, mediante aceite explícito e motivo; a diferença fica não agendada, sem baixa presumida. Valor acima da NF é rejeitado.
- A mesma chave fiscal não gera uma segunda cópia. Conteúdo diferente para chave já importada requer revisão e preserva o original.

O XML é um documento fornecido pelo usuário. O módulo confere estrutura, chave, CNPJs, protocolo declarado e valores; não consulta a situação fiscal atual nem verifica criptograficamente a assinatura. Não é um validador XSD completo. Certificados, credenciais, consultas reais, manifestações e emissão fiscal não foram ativados.

## Captura automática: próxima conexão

A interface informa claramente “Conexão fiscal não configurada”. O motor de recepção precisará de um conector autorizado, certificado/empresa configurados com proteção de segredos, controle de versão/NSU, repetição idempotente e atualização de eventos.

A documentação oficial de distribuição via Focus NFe distingue resumo inicial, XML completo após manifestação e alterações posteriores da nota. Capturar um resumo não fornece necessariamente parcelas nem comprova uma dívida. Manifestação conclusiva exige sua própria regra de negócio; este incremento não a executa.

Fontes: https://doc.focusnfe.com.br/reference/nfe-recebidas e https://doc.focusnfe.com.br/reference/consultar_nfes_recebidas .

## Engenharia aplicada

Quatro novas tabelas separadas: finance_documents, finance_titles, finance_events e finance_requests. Schema novo apenas, migration 0010 gerada por Drizzle, sem backfill ou transformação dos dados existentes.

Os comandos financeiros são atômicos, verificam proprietário e revisão, usam identificador da tentativa e registro de histórico. Valores não passam por ponto flutuante para somar parcelas. Repetir a operação após perda da resposta recupera seu resultado, em vez de duplicar efeito.

A interface bloqueia edição durante envios, protege o descarte de alterações e retorna à primeira página após mutações para manter a lista consistente. Leitura de XML, geração de títulos, baixa financeira e emissão fiscal são operações distintas.

## Verificação desta implementação

- 25 cenários do parser fiscal com dados sintéticos.
- 20 cenários financeiros com as migrações reais em SQLite isolado.
- 8 cenários de pedido direto.
- Regressão comercial: 33 cenários do store e 21 da importação CSV/XLSX.
- TypeScript e verificação de diff; compilação de produção no fluxo de publicação.

Os testes não consultam SEFAZ, não movimentam dinheiro e não gravam dados de negócio em produção. Não houve ensaio visual em navegador nesta rodada. A publicação nativa é uma etapa posterior aos testes, cujo resultado deve ser informado separadamente.

## Limites deliberados da primeira versão

Sem conciliação bancária automática, estorno de baixa, identificação automática de antecipações, emissão NF-e em produção ou deduplicação automática entre títulos manuais e XML. A edição comercial depois da confirmação mantém a política existente de estados. O relacionamento detalhado entre itens de pedido e faturamento parcial será uma evolução após essa fundação.

Os próximos ajustes devem preservar as identidades e os históricos desses registros, com migrações versionadas e testes de conciliação.
