# Exportação comercial: PDF e CSV

## Escopo

O módulo Comercial exporta a proposta ou o pedido salvo, com seus dados congelados de cliente e itens. Esse documento acompanha a negociação e não substitui o catálogo fotográfico nem um documento fiscal.

- PDF A4, logo PLN original, fontes Inter locais, identidade clara em grafite e branco.
- Código, revisão, status, datas comerciais e catálogo de origem identificados.
- Referência, descrição, tecido, tamanhos, cor, quantidade, preço unitário e total por linha.
- Desconto sobre o subtotal, frete, total final e condições de pagamento.
- Ausência de quantidade, preço ou cor explícita. Um valor parcial nunca recebe o rótulo de total final.
- As observações internas do cadastro de clientes e as datas de acompanhamento não entram no documento destinado ao cliente.
- As condições usuais ficam ao lado do resumo financeiro. Textos extensos continuam em páginas adicionais, sem truncamento.
- Cabeçalho, tabela e rodapé repetidos conforme necessário; páginas numeradas e aviso de documento não fiscal.

O CSV utiliza UTF-8 com BOM, separador `;`, decimais brasileiros, moeda BRL e proteção de campos que poderiam ser interpretados como fórmulas. Quantidade ou preço ausente continua vazio; preço zero informado permanece `0,00`. O aviso da interface orienta importar códigos, CPF/CNPJ e telefone como texto no Excel. Os valores globais repetidos por linha são identificados para não serem somados como valores de itens.

## Integridade e resiliência

1. Leitura paginada de até 100 linhas por solicitação, preservando até 10.200 linhas comerciais.
2. Todas as páginas exigem a mesma revisão do documento.
3. Verificação de quantidade total, identificadores duplicados, ordenação e totais recalculados com os helpers monetários comuns.
4. Conferência da revisão após ler os itens e novamente depois de gerar o arquivo.
5. Nenhum arquivo parcial é oferecido quando há conflito, sessão expirada ou dados incompletos de transporte.
6. Repetição única de erros transitórios de rede/servidor, limite de 20 segundos por solicitação e limite de cinco minutos para a exportação completa.
7. Progresso, cancelamento, tentativa manual e link de download visível. URLs temporárias são revogadas ao trocar de documento/revisão ou desmontar o componente.

## Verificação automatizada

Comando: `node scripts/test-sales-export.mjs`

Resultado: **12 testes passaram**, cobrindo:

- PDF completo com 440 peças, subtotal de R$ 17.096,00, desconto de R$ 854,80, frete de R$ 250,00 e total de R$ 16.491,20.
- PDF incompleto, preço zero explícito e dados comerciais ausentes.
- Identidade e status próprios do pedido, incluindo paginação e último item.
- Referência contínua longa, descrição extensa e observações que atravessam páginas.
- Extração de texto e verificação das coordenadas dos caracteres, respeitando as margens A4.
- Inconsistência de totais, cancelamento, CSV com conteúdo de fórmula, 201 linhas paginadas, alteração de revisão, página vazia e linha duplicada.
- Leitura e CSV completos de **10.200 linhas / 200 referências**, sem truncamento.
- Repetição de falha transitória, sessão expirada e encerramento de fetch travado por timeout.

Os PDFs de teste são gerados em `outputs/sales-qa/`, com dados demonstrativos locais. A geração de PDF com 10.200 linhas não foi usada como benchmark; a verificação de capacidade dessa entrega cobre a leitura integral e a exportação CSV, e o PDF é paginado por conteúdo.

## Revisão visual

Os PDFs foram renderizados com Poppler e inspecionados. A revisão confirmou logo proporcional, contraste legível, linhas e valores alinhados, ausência de cortes e texto completo. Ajustes realizados a partir da inspeção:

- Resumo financeiro e condições em duas colunas para manter a proposta demonstrativa de quatro referências em uma única página.
- Coluna de quantidade ampliada para exibir “Pendente” sem quebra artificial.
- Identificação explícita da continuação de observações de um item.
- Catálogo de origem junto aos metadados iniciais para evitar uma página final dedicada apenas à origem.

## Integração

- `lib/sales-pdf-document.ts`: gerador puro, recebe fontes e logo já preparados.
- `lib/sales-export-client.ts`: leitura consistente, CSV, preparação de assets e geração cancelável.
- `components/sales/sales-export.tsx`: ações de download e estados de interface; recebe `disabled` para impedir exportar durante edição não salva.

O teste da interface no navegador e a publicação são registrados na validação geral do módulo Comercial.
