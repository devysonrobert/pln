# PLN — Catálogo editorial e tabelas de cores

## Escopo concluído

- Catálogo branco, fotografia em primeiro plano, sem molduras cinza ou legendas repetitivas. Proporções originais preservadas. Nenhum retoque nos arquivos de fotografia.
- Preferências independentes de apresentação persistidas: três tipos de observação, amostras, Pantone, categoria, coleção, tamanhos, resumo e cartela complementar. Novos catálogos ocultam observações técnicas, categoria, resumo e cartela por padrão. Os antigos preservam seus controles de conteúdo até uma escolha explícita.
- Edição acessível nos cards e documento aberto; duplicação independente e rascunho com preferências e amostras.
- Biblioteca com 46 ocorrências de origem (17 Alto Verão 2027, 12 Inverno 2027, 17 Inverno 2026), CRUD, fontes, revisões, consolidação explícita, vínculos de tecidos, CSV e tabelas personalizadas.
- PDF/PNG/CSV para tabelas. Cartela complementar opcional dos catálogos agrupa somente cores utilizadas por tecido, sem modificar quantidades. Tabelas mais amplas podem ser criadas e exportadas separadamente.
- Snapshots históricos validados pelo proprietário; amostras não se atualizam silenciosamente. Correspondência automática somente exata e inequívoca dentro do contexto.

## Fontes e limites

Os códigos Pantone foram transcritos dos três PDFs fornecidos. As amostras digitais foram extraídas dos preenchimentos vetoriais visíveis desses documentos; não são uma conversão oficial Pantone nem garantia colorimétrica de impressão. Sufixos TCX/TPG/TPX e ausências foram preservados. ARENA sobreposta por PRETO em Inverno 2027 não foi importada como ocorrência visível. Nenhum vínculo real de tecido foi inferido. As diferenças de CAQUI PEDREIRA, MARINHO e PRETO repetido permanecem consultáveis.

## Verificações

- TypeScript sem erros; git diff --check limpo.
- Catálogo comercial: 18/18.
- Persistência da seleção: 15/15, incluindo 200 referências e 10.000 variações, revisão concorrente, isolamento e rollback.
- Continuação da revisão: 10/10, mantendo consolidação de duplicidades e quantidades.
- Correspondência de cores: 9/9, incluindo acentos na identidade comercial, ambiguidades e snapshots históricos.
- Persistência/importação de cores: 11/11, incluindo concorrência, isolamento, limite UTF-8 e origem das requisições.
- Proposta para catálogo: 15/15, incluindo bootstrap autenticado, snapshots, reenvios e capacidade.
- PDF de catálogo: os 12 cenários originais e 2 cenários adicionais de cartela foram aprovados ao longo da execução completa e dos reruns direcionados. Um subtotal órfão encontrado no primeiro teste foi corrigido e revalidado.
- Stress do PDF: 10.000 variações, 200 imagens, total de 255.000 peças preservado. Fixture artificial pesada, cerca de 39,4 s / 59,9 MB no ambiente local; não é promessa de desempenho de produção.
- Exportador de tabelas: 46 amostras em 3 páginas A4, fontes, paginação, ausência de amostra, snapshots e cancelamento.
- PDF/PNG revisados visualmente, sem textos fora dos limites das páginas.

## Navegador em prévia local

A migração 0004 foi aplicada ao D1 local antes da verificação. A biblioteca abriu com as 46 ocorrências. Foram associadas duas cores a um tecido de teste, criada e salva uma tabela, e gerado/baixado PNG de 1489×2105 pixels. Dados de validação permanecem somente no ambiente local.

Um catálogo demonstrativo existente foi editado, mantendo 420 + 100 = 520 peças e suas quatro imagens de teste. Foram escolhidas duas amostras, aplicado o layout limpo e ocultadas todas as observações. O PDF foi gerado e baixado pelo navegador em uma página A4; contém referência, Pantone e total, sem observações ocultas ou resumo desativado. As imagens usadas nessa verificação são fixtures, não fotografias reais de peças.

A duplicação pela interface foi concluída: a cópia manteve as duas cores, as preferências e o total de 520 peças, com identidade independente.

Os testes não alteraram registros comerciais reais. Dados locais e arquivos temporários de QA não integram a publicação.
