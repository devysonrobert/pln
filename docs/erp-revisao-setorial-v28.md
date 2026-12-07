# ERP PLN · revisão técnica por módulos

Primeira entrega: painel de leitura com períodos e fontes explícitos, resumo agregado e chat privado por empresa (sem provisionamento de usuários em produção nesta etapa). A navegação existente e todos os bloqueios de edição/importação foram preservados. A publicação do código não aplica o SQL manual do chat.

| Frente | O que foi entregue/verificado | Próximo passo |
|---|---|---|
| Comercial | KPIs de vendas e carteira regular; entrega e posição importada ficam visíveis | Conciliar mesma data-base com Systêxtil; separar SALDOS; vetores de pedido parcial, cancelado e faturado por grade |
| Financeiro | Títulos a pagar e receber pelo vencimento e distintos da carteira | Conciliação por empresa, título, parcela e origem; definir FIDC e baixa sem duplicar importação |
| Designer | Cobertura de acervo e catálogos | Testar PDF em lote, imagem de capa e Pantone divergente contra amostra; não sobrescrever arquivos existentes |
| Fiscal | Contagem de empresas ativas, sem inferir autorização; nenhuma mudança no fluxo de emissão | Homologar um cenário com protocolo coerente antes de Cofre, apuração ou novos automatismos |
| PCP/Estoque/RH | Sem fonte integrada, explicitamente | Projetar fonte e grão; no PCP distinguir pronto, agendado e despachado; tratar retorno/defeito e pedido repetido entre OPs |
| WhatsApp | Prévia tem contagens sem nomes, documentos ou valores monetários | Manter envio manual, não inferir destinatário nem grupo |
| Colaboração | Rota isolada por empresa, presença 75 s, busca incremental de mensagens, revogação e texto literal | Aplicar migração aditiva apenas em ambiente de teste; vincular contas autorizadas a registros ativos; provar duas identidades no gateway e bloqueio entre empresas; definir retenção, limites de abuso e procedimento de desligamento antes de liberar |

GPT fez revisão direta dos contratos existentes. Gemini fez leitura crítica de descrição sanitizada, sem acesso ao projeto, ao código, aos XMLs ou a dados reais: destacou isolamento derivado no servidor, revogação a cada leitura/escrita, índices e consulta incremental, pausa de polling em aba oculta e distinção dos eixos temporais. As sugestões foram comparadas com os testes; não são validação independente dos dados publicados.

Verificações no checkout: TypeScript, build, script de indicadores e Worker/D1 local com contas fictícias. Não usar resultados sintéticos como reconciliação de saldos nem como teste com colaboradores reais.
