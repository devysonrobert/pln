# Fiscal PLN — teste local e passagem para emissão

Data de referência da pesquisa: 27/11/2026. Escopo inicial: NF-e de mercadorias, modelo 55.

## O que esta entrega executa

- Separa Fiscal de Financeiro na aplicação existente.
- Cadastra múltiplas empresas por CNPJ e permite editar, arquivar e reativar o cadastro.
- Consulta XMLs de entrada e saída por empresa, com identidade independente para cada perspectiva da operação.
- Registra novas importações como documentos a conferir; gera títulos somente após confirmação explícita do plano financeiro.
- Oferece um painel local de faturamento para testar itens, valores comerciais e bases/alíquotas tributárias informadas pelo usuário.
- Exporta o resumo da simulação como dados de teste, sem apresentá-lo como XML de NF-e, DANFE ou documento autorizado.

O regime Lucro Real é declarado para o cenário de teste. CRT 3 significa Regime Normal no leiaute da NF-e e não comprova, sozinho, opção por Lucro Real.

## Alcance da simulação

O cálculo experimental aplica percentuais expressamente informados a bases também informadas. Ausência de parâmetro não significa alíquota zero, isenção ou não incidência. A soma informativa dos tributos não é automaticamente acrescentada ao total comercial.

O painel não é um motor tributário completo: não escolhe o enquadramento legal da mercadoria, não consulta automaticamente a validade de todos os códigos, não determina direito a créditos nem apura IRPJ, CSLL ou tributos a recolher. ICMS-ST, DIFAL, reduções, diferimentos, monofasia, benefícios e outras modalidades dependem de regras próprias; os campos de teste não substituem essas regras.

Os grupos de IBS estadual, IBS municipal e CBS são separados. Percentuais do cenário regular de 2026 têm exceções e vigência: não devem ser preenchidos de forma universal por uma empresa declarar Lucro Real. A dispensa de recolhimento prevista para 2026 também tem condições e não transforma todas as operações em imposto zero.

## Duas etapas operacionais solicitadas

### 1. Validação e testes

Primeiro são verificados os cálculos e a integridade local. Depois de existir um conector real, o ciclo externo será testado em homologação: preparar XML, validar esquema e consistência, assinar com o certificado aplicável, transmitir, consultar o protocolo e exercitar o evento de cancelamento. Os documentos desse ambiente não têm validade fiscal.

Nesta entrega, a simulação local está disponível; transmissão, assinatura, consulta e cancelamento externos ainda não estão conectados. Nenhum teste de software deve mudar o status para “homologado pela SEFAZ”.

### 2. Emissão oficial

A autorização para evoluir até a emissão já foi dada pelo usuário. A execução exige dados reais da operação, cadastro fiscal completo, credenciamento, certificado compatível, conexão com o autorizador e parametrização aplicável à empresa, produto e destinatário. Uma autorização técnica de uso não substitui a conferência do enquadramento tributário.

A emissão em produção deve guardar o XML assinado, o protocolo real, a resposta do autorizador, os eventos e a representação DANFE. Repetir uma tentativa após falha de rede exige consulta do resultado anterior antes de emitir novamente. A integração financeira deve respeitar a natureza comercial da operação e as parcelas confirmadas.

O pedido de cancelar notas de teste será exercitado em homologação. Uma NF-e autorizada em produção continua sendo documento fiscal; seu cancelamento depende das condições legais, dos eventos relacionados, do prazo aplicável à UF e da aceitação do evento pelo autorizador. Não assumir que qualquer nota de produção poderá ser cancelada depois.

## Pré-requisitos ainda não configurados

| Item | Situação nesta entrega |
| --- | --- |
| CNPJs e UFs reais | Devem ser informados nos cadastros das empresas |
| Certificado por empresa | Não conectado; o usuário se dispôs a fornecê-lo na etapa de configuração segura |
| Arquivo e senha do certificado | Não solicitados por chat e não armazenados no cadastro fiscal comum |
| Provedor ou conector direto SEFAZ | Não configurado |
| Homologação e produção | Nenhuma transmissão realizada |
| Regras fiscais próprias das operações | Precisam de parametrização e conferência, não inferidas pelo certificado |
| Acesso de funcionários por empresa | Não implementado nesta entrega; permanece a autorização do proprietário existente |
| Migração Firebase | Não é executada por esta publicação da aplicação atual |

## Entrada e saída: fontes diferentes

O serviço de distribuição DF-e disponibiliza documentos conforme o papel do interessado. Ele não devolve ao emitente o XML de suas próprias NF-e de saída. A captura de entradas pode usar esse serviço; o histórico de saídas precisa vir do emissor, dos arquivos já guardados ou do provedor que emitiu os documentos. Consultas e eventos de uma nota não equivalem a recuperar todo o histórico de saídas.

A integração futura deve manter empresa, ambiente, origem, cursor e última sincronização separados, coordenando o consumo DF-e com o sistema da fábrica. A captura de um resumo não autoriza gerar obrigação financeira nem afirmar que o XML completo foi recuperado.

## Fontes oficiais consultadas

- [MOC — Leiaute da NF-e, atualizado até a NT 2026.008 v1.01](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/Leiaute.html)
- [MOC — Regras de validação](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/RegrasDeValida%C3%A7%C3%A3o.html)
- [MOC — Distribuição de DF-e](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFeDistribuicaoDFe.html)
- [Receita Federal e CGIBS — Comunicado conjunto de IBS/CBS em 2026](https://www.gov.br/receitafederal/pt-br/assuntos/noticias/2025/dezembro/comunicado-conjunto/)
- [SEFAZ-PR — Ambientes e testes de homologação](https://atendimento.fazenda.pr.gov.br/sacsefa/portal/assuntosReferente/23)
- [SEFAZ-SP — Condições de cancelamento extemporâneo](https://portal.fazenda.sp.gov.br/servicos/nfe/Paginas/cancelamentoextemp.aspx)

As referências descrevem o contexto pesquisado; esta versão não implementa a totalidade do leiaute, das exceções ou das regras de validação dessas fontes.

## Verificação desta entrega

Foram executados com dados sintéticos 25 testes do parser XML, 21 testes do financeiro, 13 testes fiscais multiempresa e 15 testes do simulador: **74 casos aprovados**. A checagem TypeScript também passou. As suítes de persistência aplicam as migrations reais em banco SQLite isolado; não inserem empresas nem operações nos dados de produção.

A inspeção visual e de cliques foi preparada, mas não executada: o launcher do Chromium está presente e o binário correspondente está ausente. Também não há um DOM de testes instalado. A compilação e a revisão de código não são apresentadas como substitutas dessa inspeção.

Não foram realizados testes de assinatura com certificado, envio, autorização, consulta ou cancelamento na SEFAZ. A publicação do painel de teste não habilita esses recursos externos.
