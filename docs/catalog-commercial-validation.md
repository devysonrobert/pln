# Catálogos comerciais — implementação e validação

Data: 10/11/2026.

## Fluxo entregue

O assistente de montagem reúne identificação, seleção no acervo ou CSV, revisão comercial e apresentação. Permite combinar a escolha manual com a planilha, revisar referências, cores, quantidades e observações, definir até quatro fotografias e ordenar as peças antes de salvar. A mesma interface edita catálogos existentes.

O padrão de importação tem Referência, Cor, Quantidade e Observação opcional. Há modelo vazio e exemplo preenchido disponíveis na interface. A importação reconhece UTF-8 com ou sem BOM, ponto e vírgula, vírgula e tabulação; codificação legada e cabeçalhos ambíguos exigem revisão explícita. Códigos preservam zeros e sufixos. Células com delimitadores e quebras de linha entre aspas são interpretadas como um único registro.

O limite comercial é 10.000 registros por arquivo de até 5 MiB, 200 referências distintas e 10.000 variações na seleção final. Arquivos comerciais acima do limite são bloqueados com o motivo, sem gravação truncada. A importação de cadastro mestre conserva seu fluxo anterior, que informa o total do arquivo e pede confirmação explícita do lote limitado a 10.000 linhas.

Mesclar atualiza combinações presentes e mantém as demais; somar acrescenta às quantidades conhecidas; substituir mantém somente o conteúdo revisado, mediante confirmação. Observações vazias não apagam as existentes sem escolha explícita. Duplicidades exigem consolidação e observações divergentes exigem resolução. Quantidades manuais ausentes permanecem ausentes: a apresentação informa peças conhecidas e pendências, sem inventar zero ou total completo.

O acervo mestre e suas imagens não são reescritos pela seleção comercial. As preferências fotográficas pertencem ao catálogo. Fotografias explicitamente removidas ficam sem substituição silenciosa. A revisão utiliza cadastros completos e impede que buscas resumidas apaguem a seleção de imagens.

## Persistência e recuperação

A migração é aditiva e mantém catálogos anteriores. A gravação utiliza envio em partes, identidade persistida de tentativa, validação do usuário, revisão do catálogo e confirmação SQL atômica. Repetir uma tentativa concluída não soma as quantidades outra vez. Edições concorrentes a partir da mesma revisão não se sobrescrevem silenciosamente.

O rascunho usa IndexedDB, isolado por usuário e sessão da aba. Falha de persistência da tentativa bloqueia o início da gravação para evitar perda da identidade de recuperação. Trocar o destino conclui todas as consultas antes de alterar identificação, revisão e seleção.

Detalhes: `catalog-selection-storage.md`.

## Verificação no navegador

Testes realizados no Chrome do ambiente de desenvolvimento, usando somente dados e imagens demonstrativos. Nenhum registro de produção foi usado como massa de teste.

| Cenário | Resultado observado |
| --- | --- |
| Download do modelo e do exemplo pela interface | Arquivos UTF-8 com BOM e cabeçalhos corretos; exemplo baixado e reimportado |
| Exemplo comercial | 4 referências, 5 variações, 440 peças; subtotal A1341 de 200 peças |
| Quantidade zero e cor fora do acervo | Erro de quantidade e aviso de cor exibidos; avanço bloqueado até correção ou confirmação aplicável |
| Observação com ponto e vírgula | Texto preservado na revisão, gravação, CSV e PDF |
| Ordem das fotografias | Foto de abertura alterada e restaurada pela interface; 4 fotos selecionadas |
| Recuperação de rascunho pequeno | Recarregamento e reabertura restauraram dados, etapa e fotografias |
| Catálogo pequeno salvo | PDF real baixado: 5 páginas, 523.736 bytes; texto e composição da primeira página inspecionados |
| CSV do catálogo salvo | 5 linhas, 440 peças e observação comercial integralmente preservados |
| Planilha de capacidade | 10.000 linhas, 200 referências, 10.000 variações reconhecidas sem pendências |
| Recuperação de rascunho grande | Recarregamento restaurou as 10.000 linhas e o total de 50.005.000 peças |
| Gravação do catálogo grande | Concluída pela API do preview; interface apresentou a seleção salva |
| Exportação CSV de capacidade | 10.000 linhas e 200 códigos conferidos; última linha QA199 / Cor 49 / 10000 |
| PDF de capacidade no navegador | Download concluído: 1.009 páginas, 4.480.253 bytes, sem fotos; primeira e última referência e total final verificados |
| Correção de referência inexistente | Busca e vinculação ao cadastro A1341; marcador de ausência removido e suas quatro fotos preservadas |
| Consolidação de duplicidade | Código 0042 preservado; Preto / PRETO consolidados de 100 + 50 em 150; observações distintas combinadas por escolha explícita |
| Combinação com seleção manual | B4006# incluída sem quantidade; catálogo salvo mostrou 1.160 peças informadas e uma referência pendente |
| Edição de catálogo salvo | Reabertura preservou dados e fotos; quantidade de 0042 alterada de 150 para 160 e notas gerais atualizadas; gravação confirmou 1.170 peças informadas e a pendência original |

A automação do navegador excedeu seu próprio tempo de observação durante a geração extensa. A aplicação continuou o processamento, apresentou o estado concluído e o arquivo foi baixado pelo link de recuperação, sem iniciar nova geração. Não foi medida uma latência end-to-end precisa desse caso.

Evidências visuais: `catalogo-comercial-pdf-pronto.png`, `catalogo-comercial-pdf-real.png`, `catalogo-10000-revisao.png` e `catalogo-10000-pdf-pronto.png`. Métricas do download real: `browser-catalog-capacity.json`.

## Verificação automatizada

- `node scripts/test-catalog-commercial.mjs`: 18/18 aprovados.
- `node scripts/test-catalog-selection-store.mjs`: 13/13 aprovados, com SQLite real em memória e adaptador D1.
- `node scripts/test-csv-import.mjs`: 16/16 aprovados, preservando importação do acervo.
- `node scripts/test-catalog-pdf.mjs`: 11/11 aprovados.
- `node scripts/test-catalog-pdf-client.mjs`: 8/8 aprovados.
- `python3 scripts/check-catalog-pdf-layout.py`: sete documentos sem violações de margem/rodapé.
- TypeScript sem emissão e build de produção aprovados.

A suíte cobre formatos CSV, cabeçalhos, linhas malformadas, codificação, 10.000 registros, zeros/sufixos, totais, mistura de quantidades ausentes, modos de aplicação, notas, fotografias, isolamento de usuários, concorrência, retomada, perda de resposta, autenticação, cancelamento e codificação de imagens com prazo limitado.

## Limites da evidência

Os testes de UI utilizaram o preview local, não a base de dados real do usuário. A publicação é verificada pelo serviço Sites. O Excel desktop e navegadores móveis não estavam disponíveis neste ambiente; a compatibilidade de CSV foi verificada por conteúdo, BOM e reimportação no aplicativo. O perfil Consulta no Excel reduz interpretação de fórmulas; o CSV de reimportação preserva os valores originais.

O PDF utiliza geração no navegador, texto selecionável, fontes incorporadas e processamento de imagens em sequência. Catálogos extremos podem gerar centenas de páginas e exigir memória de desktop. O ensaio separado com 200 fotografias e 10.000 variações está documentado em `pdf-export-validation.md`; não comprova 800 imagens nem desempenho móvel. O cancelamento e as mensagens de falha permanecem disponíveis, e a geração não declara sucesso antes do arquivo completo.
