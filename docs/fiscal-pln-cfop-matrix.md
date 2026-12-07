# Matriz fiscal de saídas da PLN
Inventário de operações informadas em CFOPS.pdf em 30/11/2026: 56 pares CFOP/UF, 22 códigos, 24 UFs incluindo SP. Lucro Real é o regime confirmado pelo usuário; CRT 3 é o dado observado nos XMLs, não prova do regime de apuração do lucro.

- 5.101/SP: três XMLs históricos. NF-e 14 é referência estrutural do piloto, sem reutilizar chave, cliente, série, número ou tributos da produção.
- 6.101/ES: dois XMLs. Não aplicar automaticamente às outras 22 UFs do mesmo CFOP.
- 6.911/RS: um XML. DF, MG, PB e RJ sem modelo neste lote. Não aplicar regras de venda às remessas.
- 53 combinações só listadas. Nenhuma regra nova aprovada. A ausência no PDF não invalida um CFOP; indica que ainda não entrou neste inventário.

Modelo de configuração a integrar: regra fiscal versionada por empresa, operação e cenário (UF, finalidade, perfil do destinatário, produto/NCM, vigência). Guardar CST e bases/alíquotas/benefícios conforme aplicável, nota referenciada e efeitos de estoque/cobrança, com responsável pela validação. Sem regra validada e inequívoca, não transmitir. Este catálogo não decide tributação e não está conectado ao faturamento.

O PDF tem somente saídas. Não inferir CFOP de entrada pela troca de prefixo. Cofre de Notas continua após homologação. Nenhum XML real incluído no código ou publicado.
