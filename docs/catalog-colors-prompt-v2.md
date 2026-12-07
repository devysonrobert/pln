# PLN — Catálogos editáveis e Tabelas de cores
## Prompt mestre para implementação

**Versão:** 2.0 — 12/11/2026  
**Aplicação:** PLN Referências — Acervo, Catálogos e Comercial  
**Estado deste documento:** especificação revisada e autorizada para implementação, incluindo a limpeza editorial do catálogo solicitada em 12/11/2026.

---

# PARTE I — DECISÕES E EVIDÊNCIAS

## 1. Resultado desejado

Transformar as cartelas recebidas em uma biblioteca de cores organizada por coleção, permitir que a PLN associe cores aos tecidos e monte tabelas personalizadas, e integrar essas amostras aos catálogos comerciais. Tornar a edição de catálogos evidente e permitir ocultar observações sem apagar informações do acervo.

A direção visual adotada é **clara, limpa e profissional**. As amostras principais serão retangulares, com cantos suavemente arredondados, área ampla de cor e nome/código em superfície neutra. Círculos ficam reservados às visualizações compactas.

## 2. Arquivos analisados

Cada arquivo contém uma página. A contagem abaixo considera o que está efetivamente visível na renderização, conferido contra os objetos e o texto do PDF.

| Arquivo | Coleção | Amostras visíveis | Com Pantone explícito | Sem Pantone explícito |
| --- | --- | ---: | ---: | ---: |
| CORES ALTO VERÃO 27.pdf | Alto Verão 2027 | 17 | 16 | 1 |
| CARTELA DE CORES INVERNO 2027.pdf | Inverno 2027 | 12 | 10 | 2 |
| CARTELA DE CORES INVERNO 2026.pdf | Inverno 2026 | 17 | 11 | 6 |
| **Total de ocorrências** | — | **46** | **37** | **9** |

As 46 ocorrências não equivalem a 46 cores únicas. Inverno 2027 contém dois cartões PRETO. Retirar apenas essa repetição resultaria em 45 entradas distribuídas entre as coleções, ainda sem deduplicação global.

Os arquivos não informam tecidos, códigos internos de cor da PLN, estoque, quantidade disponível ou prazo de entrega. Esses atributos não podem ser inferidos pela posição dos cartões, pelo nome da coleção ou pela aparência da cor.

## 3. Divergências que o projeto precisa preservar

| Caso | Evidência nos arquivos | Tratamento |
| --- | --- | --- |
| CAQUI PEDREIRA | Alto Verão 2027: 19-0414 TPG; Inverno 2027: 15-1304 TPG | Manter as duas declarações, com suas fontes e coleções; solicitar revisão na associação, sem decidir qual está correta. |
| Mesmo código, nomes diferentes | 19-0414 TPG identifica CAQUI PEDREIRA no Alto Verão 2027 e VERDE MUSGO no Inverno 2027 | Não fundir os registros apenas pelo código Pantone. |
| MARINHO | Inverno 2026: 19-3921 TPG; cartelas de 2027: 19-3927 TPG | Preservar versões por coleção; não substituir o registro de 2026. |
| PRETO repetido | Duas ocorrências visíveis em Inverno 2027, ambas sem Pantone | Oferecer consolidação rastreável após conferir os atributos, preservando as duas ocorrências de origem. |
| ARENA oculto | O texto extraído de Inverno 2027 contém ARENA / 14-1116 TPG, mas esse cartão foi coberto por PRETO no conteúdo final | Não importar ARENA como cor visível dessa cartela. ARENA continua válida no Alto Verão 2027, onde está visível. |
| Pantone ausente | Há cores sem código, especialmente em 2026 | Manter a ausência. Não completar a partir de outra coleção só porque o nome coincide. |
| Sufixos diferentes | Os documentos incluem TPG, TCX e TPX | Preservar o código completo e o sufixo; não converter ou equiparar automaticamente. |
| Aparência digital diferente | Há preenchimentos diferentes entre documentos para nomes e códigos iguais | Guardar o preenchimento com sua origem e versão; não escolher um HEX universal sem revisão. |

Os PDFs contêm formas vetoriais coloridas. Seus preenchimentos podem ser usados como **aparência digital extraída do arquivo fornecido**, mas não são prova de uma conversão oficial Pantone para RGB/HEX.

A própria Pantone distingue a simulação digital do padrão físico. O sistema deve preservar nomes e códigos com fidelidade e tratar a amostra em tela/PDF como referência digital. Não prometer equivalência exata entre monitor, impressão e tecido.

---

# PARTE II — COMANDO DE IMPLEMENTAÇÃO

## 1. Papel, objetivo e contexto

Atue como engenheiro de software sênior responsável pela arquitetura, experiência de uso, integridade dos dados e entrega completa da evolução da aplicação PLN.

Implemente, na aplicação existente:

1. Edição clara e completa de catálogos.
2. Controle persistente de exibição das observações.
3. Novo módulo **Tabelas de cores**.
4. Biblioteca de cores, cartelas por coleção e associação entre tecidos e cores.
5. Montagem, edição e download de tabelas personalizadas.
6. Amostras das cores selecionadas nas referências dos catálogos.
7. Importação inicial rastreável dos três PDFs e atualização futura por arquivos estruturados.

Reutilize a arquitetura, autenticação, componentes, persistência e geração de PDF existentes. Antes de alterar, inspecione o código atual e confirme os contratos de dados. Não crie uma aplicação paralela nem apresente uma interface demonstrativa como funcionalidade concluída.

Mantenha a identidade clara já escolhida pela PLN: superfícies brancas, fundo neutro suave, tipografia legível, texto em grafite e acento discreto nas ações. Use o logotipo existente sem distorção. A preferência anterior por verde escuro foi substituída pelo layout claro.

## 2. Escopo e compatibilidade

Preserve os módulos Comercial, Carteira, Referências, Catálogos e Importar. Acrescente **Tabelas de cores** à navegação principal, próximo de Referências e Catálogos.

Preserve os comportamentos comerciais já definidos: cliente digitado livremente quando permitido; proposta sem dependência obrigatória de catálogo; geração de catálogo a partir da proposta; cores e quantidades por referência; revisão com continuação confirmada; importações e limites já implementados; indicadores da Carteira por ENTREGA e tratamento separado da coleção SALDOS.

Não altere valores, quantidades, fotografias ou relações comerciais existentes como efeito colateral desta entrega. O novo vínculo tecido/cor informa quais cores a PLN trabalha naquele tecido; ele não declara saldo, estoque, pronta entrega ou faturamento.

Organize a entrega em etapas internas verificáveis, mas conclua o fluxo funcional completo deste escopo.

## 3. Edição dos catálogos

Torne a ação **Editar catálogo** acessível:

- No menu de ações de cada card da biblioteca.
- No cabeçalho do catálogo aberto.
- Após salvar ou reabrir um catálogo, sem exigir recriação.

A aplicação já possui edição de seleção/CSV; aproveite esse fluxo e torne a ação mais clara. Carregue os dados salvos: título, cliente, referências, cores, quantidades, observações, fotos selecionadas, ordem e preferências de apresentação.

Permita modificar esses dados e salvar sobre o mesmo catálogo. **Duplicar catálogo** deve ser uma ação distinta, que gera outro registro com identidade própria.

Ao sair com alterações não salvas, ofereça salvar, descartar ou continuar editando. Preserve o mecanismo de rascunho e evite perda por navegação ou recarregamento. Evite que duas edições concorrentes sobrescrevam dados silenciosamente; aproveite o controle de revisão existente.

Editar o catálogo não deve alterar automaticamente a proposta que o originou, o cadastro mestre dos produtos ou um PDF já baixado. Uma eventual atualização entre documentos precisa ser explícita.

## 4. Observações: apresentação separada do cadastro

Adicione uma seção **Apresentação do catálogo**, com controles independentes:

| Preferência | Origem do conteúdo | Padrão para novos catálogos |
| --- | --- | --- |
| Exibir observações técnicas do acervo | Observações do produto | Desativada |
| Exibir observações comerciais | Observações das variações/itens | Ativada quando houver conteúdo |
| Exibir observações gerais do catálogo | Texto geral do catálogo | Ativada quando houver conteúdo |
| Exibir amostras de cores | Cores selecionadas nas referências | Ativada |
| Exibir códigos Pantone | Referência Pantone disponível | Ativada |

Ofereça **Ocultar todas as observações** como ação rápida, mantendo os controles individuais acessíveis. Catálogos antigos devem conservar seu comportamento até uma escolha explícita do usuário; documente o padrão da migração.

Ocultar significa retirar da apresentação o título, o texto e o espaço reservado. Não apague as observações do produto, da variação ou do catálogo. A opção precisa funcionar ao salvar, reabrir, visualizar e exportar em PDF.

O caso da captura deve funcionar literalmente: desativar as observações técnicas remove **OBSERVAÇÕES TÉCNICAS DO ACERVO**, **SEM ESTAMPA** e o espaço desse bloco.

Instruções internas como **Use Ficha do acervo para revisar o cadastro** devem aparecer apenas no ambiente de edição. Elas não devem integrar o documento destinado ao cliente, mesmo quando as observações técnicas estiverem visíveis.

## 5. Estrutura do módulo Tabelas de cores

Separe quatro conceitos na experiência e na persistência:

| Conceito | Responsabilidade |
| --- | --- |
| Biblioteca de cores | Identidades das cores, nomes, códigos, referências Pantone, amostras digitais e origem. |
| Cartelas de coleção | Organização das ocorrências por coleção e versão documental. |
| Tecidos e cores | Associações que a PLN configura entre tecidos e cores/variantes. |
| Tabelas personalizadas | Seleções montadas para um cliente, apresentação ou finalidade interna. |

A entrada do módulo deve priorizar **Minhas tabelas**, com ações Nova tabela e Importar cores, busca e filtros. A biblioteca e as associações com tecidos ficam acessíveis por abas ou navegação secundária curta.

Permita criar, abrir, editar, renomear, duplicar, arquivar, restaurar, excluir e baixar tabelas. Mostre nome, coleção quando informada, tecidos, quantidade de cores e data de atualização. Excluir uma tabela não deve excluir as cores da biblioteca.

Use arquivamento para retirar do uso corrente cores ou tecidos já utilizados em documentos. Preserve os registros históricos e as referências existentes.

## 6. Identidade e cadastro das cores

Cada cor precisa ter um identificador interno imutável, separado de nome comercial, código interno da PLN e referência Pantone.

Armazene, quando disponíveis:

- Nome comercial original e nome de apresentação.
- Código interno da PLN, opcional.
- Referência Pantone completa, com número e sufixo separados para validação.
- Valor digital, espaço de cor e origem dessa representação.
- Coleção, versão da amostra e participação nas cartelas de origem.
- Sinônimos/aliases confirmados pela PLN.
- Estado ativo/arquivado.
- Estado de conferência e observações internas.
- Arquivo, página, posição visual e texto original que sustentam o cadastro.

Não utilize nome ou Pantone isoladamente como chave única da cor comercial. Nomes iguais podem representar variantes diferentes por coleção; nomes diferentes podem citar o mesmo Pantone.

Uma referência Pantone pode ser compartilhada como entidade técnica, mas isso não autoriza fundir as identidades comerciais. Cores sem Pantone ou sem valor digital são registros válidos. Não gere códigos fictícios e não utilize preto como preenchimento padrão de uma cor desconhecida.

Normalize espaços e formatos de código sem apagar o texto original. Preserve grafias como AMARELO VAUXHAL e VERDE FARTO até alteração explícita pela PLN.

## 7. Importação inicial dos arquivos recebidos

Use a Parte I e o Anexo A como conferência de origem. Crie três cartelas independentes: Alto Verão 2027, Inverno 2027 e Inverno 2026.

Prepare uma prévia com as **46 ocorrências visíveis**, distinguindo repetição, ausência de código e divergências. Não transforme esse total em uma declaração de cores únicas.

Confirme visualmente a relação entre nome, código e amostra. A extração de texto isolada não é suficiente. Em particular, exclua ARENA do conteúdo visível de Inverno 2027, pois foi coberta por PRETO.

Guarde a origem de cada ocorrência e registre toda consolidação. Ofereça a deduplicação do PRETO repetido de Inverno 2027 quando os atributos relevantes coincidirem; mantenha a rastreabilidade das duas ocorrências.

Não complete códigos ausentes de 2026 com dados de 2027. Não escolha automaticamente entre os códigos de CAQUI PEDREIRA. Não sobrescreva MARINHO de 2026.

Extraia as amostras vetoriais como aparência digital do documento, preservando a origem. Registre separadamente uma eventual representação digital posteriormente validada pela PLN. Não apresente a extração do PDF como certificação Pantone.

Nenhum tecido deve ser associado automaticamente a essas cartelas, porque os arquivos não informam esse vínculo.

## 8. Importações e atualizações futuras

Implemente importação estruturada por CSV com modelo padrão baixável; aproveite suporte a XLSX caso já exista na aplicação. Separe a importação de cores da importação de referências e da Carteira.

Modelo sugerido:

**CorID;VersaoAmostraID;Colecao;Tecido;NomeCor;CodigoInterno;Pantone;HEX;OrigemAmostra;ObservacoesInternas**

NomeCor é obrigatório; os demais campos aceitam ausência conforme o caso. CorID e VersaoAmostraID são opcionais para novos registros e devem vir preenchidos nas exportações do próprio sistema. Valide no servidor que os IDs pertencem ao proprietário autenticado. Arquivos sem IDs exigem correspondência explícita antes de atualizar registros existentes. O sufixo deve permanecer no campo Pantone. HEX vazio não equivale a preto. Uma cor sem tecido pode entrar na biblioteca e ser associada depois.

Mostre mapeamento de colunas, prévia, erros por linha, conflitos e resultado previsto antes de gravar. Detecte separador, BOM e acentuação; não faça conversões silenciosas que corrompam nomes ou códigos.

A atualização deve usar identidade resolvida ou chave de importação documentada. Não una cores por similaridade textual. Reenviar o mesmo lote não deve duplicar registros; ofereça atualização, criação de versão ou manutenção do existente de maneira explícita.

Para PDFs futuros, priorize um fluxo assistido de extração e conferência visual. O escopo obrigatório desta entrega é a importação rastreável dos três arquivos recebidos e a atualização por CSV. Um importador universal de PDF/OCR, se exigir infraestrutura adicional, é evolução posterior e não condiciona a conclusão do módulo. Use texto e vetores quando disponíveis; resultados de OCR devem ser identificados e revisados. Não introduza dependência paga sem necessidade e autorização.

Guarde resumo de incluídos, atualizados, ignorados e pendentes. Um erro de linha não pode produzir sucesso falso ou ocultar perdas.

## 9. Associação entre tecidos e cores

Ofereça uma tela simples para selecionar um tecido do acervo e associar várias cores de uma vez, filtradas por coleção.

Quando o cadastro existente usar tecido como texto livre, preserve esse texto e crie uma correspondência revisável com o novo registro de tecido. Não faça migração destrutiva nem una tecidos apenas por semelhança de nome.

Um tecido pode ter várias cores; uma cor pode estar associada a vários tecidos. Quando o vínculo variar por coleção, preserve esse contexto.

Apresente **Vínculo com tecido não configurado** quando necessário e uma ação **Associar cores**. Para montar uma tabela ainda sem vínculo, permita configurar a associação no próprio fluxo, de forma explícita.

A associação confirma a combinação trabalhada pela PLN. Não deve criar quantidades nem inferir disponibilidade física.

## 10. Montagem de uma tabela personalizada

Adote uma tela de trabalho em dois painéis no desktop:

**Biblioteca à esquerda:** seleção de tecido, coleção, busca e grade de cores.  
**Sua tabela à direita:** nome editável, seções por tecido, cores adicionadas, ordem e total.

Fluxo principal:

1. Criar a tabela e informar seu nome.
2. Escolher o tecido e, se necessário, a coleção.
3. Selecionar uma ou mais cores.
4. Usar **Adicionar selecionadas**.
5. Repetir para outros tecidos ou coleções.
6. Conferir a prévia, salvar e baixar.

Cliente é opcional e pode ser digitado livremente. Não exigir cadastro de cliente para montar uma tabela.

Adicionar copia a associação para a seleção; a cor permanece na biblioteca. Trocar o filtro ou o tecido não apaga a seleção atual.

Permita seleção individual, Selecionar todas filtradas, remoção individual ou em lote, reordenação e alteração do nome. Dê alternativa por botões/teclado ao arrastar e soltar.

Impeça duplicação acidental da mesma combinação tecido + cor/versão + contexto de coleção dentro de uma seção. A mesma cor pode aparecer em tecidos distintos. Quando variantes de coleções diferentes coexistirem, mostre essa diferença claramente.

No celular ou em janela estreita, empilhe as áreas e mantenha a seleção acessível por resumo persistente. Nenhuma ação essencial deve depender de hover.

Salve rascunhos e informe o estado de gravação. Permita reabrir, editar e duplicar sem perder ordem, vínculos ou nomes.

## 11. Direção visual e interação

Use amostras principais retangulares em proporção aproximada de 4:3, cantos de 8–12 px e dimensões consistentes. Coloque nome e Pantone abaixo, em fundo neutro. Dê área suficiente para comparar cores próximas.

Não aplique gradiente, brilho, textura, filtro, transparência ou sombra interna sobre a superfície colorida. A seleção deve usar contorno e ícone externo, mantendo o preenchimento da amostra.

Cores brancas ou muito claras precisam de limite visual discreto. Cores escuras não podem esconder o estado de seleção. Nomes e códigos devem continuar legíveis sem depender da distinção entre matizes.

Reserve círculos para indicadores compactos em listas e variações de produtos. Nos documentos de apresentação, priorize a leitura e o espaço de comparação.

Use tipografia e componentes consistentes com a aplicação; evite excesso de badges, cartões promocionais e textos técnicos no fluxo principal. Mostre detalhes de origem e conferência em painel secundário.

Garanta foco visível, controles nomeados, navegação por teclado, estados de carregamento, vazio e erro. O editor de tabelas deve funcionar na aplicação instalada no Windows e no navegador.

## 12. Busca e descoberta

Inclua busca progressiva por nome, alias confirmado, código interno, Pantone, tecido, coleção e nome da tabela, respeitando o contexto de cada tela.

Ignore diferenças de caixa e acentuação na busca, preservando a forma original na exibição. Priorize código completo exato; depois correspondências parciais e sugestões aproximadas.

A busca pode sugerir; não pode alterar vínculos nem confirmar equivalências automaticamente. Mostrar duas opções de MARINHO com códigos diferentes deve permitir distinguir coleção, origem e versão antes de escolher.

Filtros devem combinar tecido, coleção, situação e presença de Pantone. Informe quantidade de resultados e ofereça Limpar filtros. Mantenha a interface responsiva com paginação ou virtualização quando o volume justificar.

## 13. Integração com referências e catálogos

Ao selecionar uma cor para uma referência, apresente a amostra, o nome e o Pantone quando conhecidos. Mantenha a quantidade junto à cor correspondente.

A visualização do produto deve mostrar **as cores efetivamente selecionadas para aquela referência**, na ordem escolhida. Não acrescente automaticamente toda a cartela do tecido.

Quando a cor vier digitada no CSV, busque correspondência pelo código ou por alias confirmado, considerando tecido e coleção. Associe automaticamente apenas quando o resultado for exato e inequívoco.

Em caso de ambiguidade ou ausência, preserve nome e quantidade originais, ofereça sugestões e permita continuar com o texto informado. Se não houver amostra confiável, utilize um marcador neutro identificado como amostra não definida; não invente uma cor ou Pantone.

Avisos de conferência não devem voltar a bloquear o catálogo indefinidamente. Use a confirmação de continuação já existente, explicando o que ficará sem correspondência visual. Nunca descarte linhas, cores ou quantidades silenciosamente.

Ofereça uma página complementar de cartela como opção de apresentação. Por padrão ela deve reunir as cores utilizadas no catálogo; uma cartela mais ampla deve ser inserida explicitamente e identificada como seleção complementar.

Não recolora fotografias de peças automaticamente. A fotografia e a amostra de cor devem ter funções claras na apresentação.

## 14. Histórico e estabilidade de documentos salvos

Ao salvar um catálogo ou tabela personalizada, registre uma versão dos atributos usados na apresentação: nome da cor, código interno, Pantone completo, amostra digital, origem, tecido, coleção, ordem e preferências de exibição. No catálogo, preserve também a relação com referência e quantidade.

Mantenha o vínculo com a biblioteca para consulta, mas renderize documentos salvos com sua versão registrada. Alterar, renomear ou arquivar uma cor não deve recolorir ou quebrar um catálogo já enviado.

Ofereça **Atualizar cores a partir da biblioteca**, com prévia das diferenças, aplicação explícita e nova revisão do documento.

Duplicar uma tabela ou catálogo cria um registro independente. Editar uma tabela de origem não deve modificar os catálogos que já usaram sua versão.

## 15. Downloads e PDF

Disponibilize para as tabelas:

- **PDF** como apresentação principal.
- **PNG** em boa resolução, uma imagem por página, para compartilhamento.
- **CSV** com dados estruturados, ordem e agrupamento, para reutilização.

O PDF deve ter página A4, fundo branco, logotipo PLN, título, coleção quando pertinente, seções por tecido, amostras regulares, nomes e códigos legíveis. Use paginação consistente e rodapé discreto. Evite enormes áreas vazias e quebras que separem amostra de legenda.

O catálogo comercial deve seguir o mesmo sistema visual. Nas cores, mostre quantidades apenas quando pertencerem aos itens da proposta/catálogo; não invente quantidade para uma cartela independente.

Use uma nota curta de apresentação, como: **As cores exibidas são referências digitais. Confirme a tonalidade na amostra física.**

Compartilhe a mesma resolução de dados, ordenação e preferências entre editor, prévia e exportações. Ocultar elementos apenas por CSS não resolve a geração de PDF; o conteúdo exportado deve respeitar as mesmas configurações.

Trate carregamento de fontes e imagens com prazo limitado, progresso real, erro compreensível e possibilidade de tentar novamente. Não deixe o usuário em carregamento indefinido. Proteja também a exportação quando uma imagem falhar.

Não exporte botões, menus, instruções internas, mensagens de revisão ou campos ocultos. O CSV deve preservar acentuação e códigos e tratar células que possam ser interpretadas como fórmulas por planilhas, sem corromper os dados de origem.

## 16. Arquitetura e persistência

Adapte os nomes à base existente. A modelagem deve representar estes conceitos, em tabelas ou estruturas equivalentes:

| Entidade | Informação principal |
| --- | --- |
| Cor comercial | ID estável, nome, código interno, status, aliases. |
| Referência Pantone | Sistema/número/sufixo, sem equivalência automática. |
| Versão da amostra | Valor digital, espaço de cor, origem, conferência, versão. |
| Cartela de origem | Coleção, arquivo, versão documental. |
| Ocorrência de origem | Página, posição, nome/código originais, vínculo com a cor/versão. |
| Tecido | Identidade e correspondências revisadas com o acervo. |
| Associação tecido/cor | Cor/versão e contexto de coleção trabalhados naquele tecido. |
| Tabela personalizada | Nome, cliente livre opcional, status, revisão e preferências. |
| Seção/item da tabela | Tecido, cor/versão, ordem e dados de apresentação salvos. |
| Lote de importação | Hash/identidade do lote, resultado por linha e pendências. |
| Configuração do catálogo | Preferências de observações e cores. |
| Cores do catálogo | Vínculos e cópia dos atributos utilizados na apresentação. |

Aplique migrações aditivas e documentadas. Preserve identificadores existentes e valide campos no servidor. Mantenha todas as consultas e mutações vinculadas ao proprietário autenticado.

Use transações ou operações recuperáveis para salvar seções/itens, importações e versões. Faça prevenção de gravação duplicada e controle de concorrência. Não use apenas armazenamento local como fonte definitiva dos dados.

Aproveite o banco e o armazenamento de arquivos já adotados no projeto. Não exponha arquivos privados ou informações comerciais de outros usuários; não introduza credenciais no cliente.

## 17. Critérios de aceite

A entrega só estará concluída quando estes cenários funcionarem:

1. Abrir um catálogo existente, editar título, cliente, referências, cores, quantidades, fotos e ordem, salvar e reabrir sem perdas.
2. Ocultar observações técnicas e verificar que título, SEM ESTAMPA, orientação interna e espaço reservado desaparecem da prévia e do PDF, mantendo o dado original no acervo.
3. Reativar as observações e recuperar o conteúdo, sem redigitação.
4. Conferir 17 ocorrências do Alto Verão 2027, 12 do Inverno 2027 e 17 do Inverno 2026, preservando a separação entre ocorrências e cores únicas.
5. Não importar ARENA como cor visível de Inverno 2027; manter ARENA no Alto Verão 2027.
6. Identificar o PRETO repetido e preservar a origem ao consolidar.
7. Manter as duas declarações de CAQUI PEDREIRA e as versões de MARINHO, sem sobrescrita silenciosa.
8. Preservar TPG, TCX e TPX e aceitar cores sem Pantone sem inventar um código.
9. Não criar vínculos tecido/cor por suposição; permitir associação em lote pela PLN.
10. Montar uma tabela com dois tecidos, trocar filtros sem perder seleções, remover, reordenar, renomear, salvar e reabrir.
11. Duplicar uma tabela e editar a cópia sem alterar a original.
12. Exibir no catálogo somente as cores selecionadas por referência, com as quantidades correspondentes.
13. Preservar a cor textual e a quantidade de uma linha CSV sem correspondência; permitir continuação confirmada com a limitação visual informada.
14. Alterar uma amostra na biblioteca sem modificar um catálogo salvo; atualizar esse catálogo apenas pela ação explícita.
15. Exportar PDF e PNG com várias páginas, sem cortes de legendas, espaços indevidos, controles internos ou carregamento infinito.
16. Reimportar o mesmo lote sem criar duplicatas involuntárias e relatar conflitos de maneira verificável.
17. Garantir separação de dados entre proprietários e manter os fluxos existentes de Comercial, Carteira, Referências, Catálogos e Importar.

Faça testes orientados a esses riscos e verificações visuais dos documentos gerados. Use dados temporários ou fixtures para validar; não altere registros comerciais reais apenas para demonstrar a funcionalidade.

## 18. Entregáveis da implementação

Entregue código funcional integrado, migrações, modelo CSV, importação inicial rastreável, biblioteca e ferramenta de associação com tecidos, editor de tabelas, configurações do catálogo, exportações e verificações dos critérios de aceite. Preencha vínculos com tecidos somente a partir de definição da PLN; a ausência dessa definição não impede entregar a biblioteca e o módulo funcional.

Apresente ao final:

- O que mudou e onde o usuário encontra cada função.
- Os registros importados, consolidados e mantidos para conferência.
- As diferenças entre fonte documental, escolha da PLN e amostra digital.
- Os testes executados e suas limitações.
- As pendências que dependem de escolha de tecido ou resolução de divergência documental.

Não declare funcionalidade pronta se existir apenas layout, protótipo, dado temporário ou arquivo sem persistência.

---

## 19. Revisão editorial do catálogo: fotografia em primeiro plano

Esta seção complementa as anteriores e prevalece nas decisões de apresentação do catálogo. A referência visual enviada pelo usuário marca fundos cinza criados pela diagramação em torno das fotografias. Remova esses fundos e seus contornos, ampliando a presença das fotos. Preserve as fotografias originais do acervo, inclusive tecido, estampa, modelagem e cor. Remoção do cenário dentro de um arquivo fotográfico é um tratamento de imagem separado; não execute recorte destrutivo ou reconstituição de roupa para resolver um problema de layout.

### Hierarquia da página

Organize a leitura nesta ordem: fotografia do produto, referência e nome, informações essenciais de tecido/tamanho/coleção, cores e quantidades. Use fundo branco contínuo, alinhamentos consistentes e áreas de respiro intencionais. Retire molduras de fotografias, cards cinza, sombras decorativas e faixas preenchidas que disputem atenção com a peça.

Mantenha o cabeçalho compacto com logo, título e cliente. Reduza legendas repetitivas, rótulos longos e orientações internas. Exiba a referência com boa presença; o nome do produto acompanha sem competir. A contagem de referência e o rodapé devem ser discretos.

### Fotografias maiores e proporções fiéis

Substitua os grandes retângulos fixos que criam faixas vazias por uma composição que considere a proporção real das imagens. Uma foto deve receber destaque amplo; duas fotos devem se equilibrar; com três ou quatro, utilize a principal maior e os detalhes em uma faixa lateral proporcional. Ajuste as dimensões ao conteúdo e à área disponível.

Preserve a peça inteira e a proporção da fotografia. Não estique imagens nem corte cabeça, mangas, barra, gola ou aviamentos apenas para preencher uma caixa. Não aplique filtros ou recoloração. Aumente o espaço útil destinado às fotos quando houver poucas informações comerciais, mantendo textos e quantidades legíveis. Havendo muitas variações, pagine o conteúdo comercial sem reduzir a fotografia a uma miniatura e sem perder linhas.

Retire legendas automáticas como Frente/Outro ângulo quando redundantes. Mantenha texto alternativo acessível na tela. Fotografias ausentes devem receber um aviso honesto, sem placeholders enormes que dominem a página.

### Informação técnica condensada

Agrupe tecido, tamanhos e coleção em uma faixa textual compacta com separadores discretos, omitindo campos vazios. Evite repetir Categoria e Coleção quando os valores forem iguais. Categoria fica oculta por padrão em novos catálogos, mantendo controle para exibi-la.

Observações técnicas ficam ocultas por padrão nos novos catálogos, com controles independentes para observações técnicas, comerciais e gerais. Não elimine conteúdo cadastral nem quantidades para obter uma aparência minimalista.

### Cores pequenas e pouco chamativas

No catálogo de produtos, diferentemente da biblioteca de cores, utilize uma pequena amostra ao lado do nome da cor e da quantidade. Referência inicial de dimensão: 12–14 px na tela e 8–10 pt no PDF, ajustada após inspeção visual. Use cantos levemente arredondados ou pequenos círculos, preenchimento plano e borda fina somente quando necessária para cores claras.

Não use grandes cartelas, blocos coloridos, badges saturados ou painéis adicionais na ficha do produto. O código Pantone é secundário, em texto menor, com opção para ocultá-lo. Mantenha amostra, nome e quantidade na mesma unidade visual; quantidades alinhadas e total compacto, sem faixa cinza de fundo.

Substitua a tabela pesada por linhas simples, sem zebra e sem cabeçalhos preenchidos. Reduza rótulos a Cor e Qtd., mantendo boa leitura. O usuário pode incluir um resumo comercial completo como opção; novos catálogos não devem acrescentá-lo automaticamente quando apenas duplicar informações já apresentadas.

### Coerência e validação

Prévia e PDF devem refletir as mesmas escolhas. Não entregue uma tela limpa acompanhada de PDF antigo. Valide uma referência com 1, 2, 3 e 4 fotos, fotos verticais/horizontais, nomes extensos, cores claras/escuras e múltiplas páginas de variações.

O aceite visual exige: ausência das faixas cinza marcadas pelo usuário; produto maior; informações técnicas mais compactas; amostras discretas; nenhuma distorção de imagem; nenhuma quantidade omitida; nenhum texto cortado; controles de observação funcionando; exportação finalizada sem carregamento infinito.

### Fundamentação da revisão

Aplicar os princípios de escala e hierarquia discutidos pela Nielsen Norman Group para tornar a fotografia o elemento dominante; usar alinhamento e espaço livre, conforme a linguagem de design da IBM, para agrupar informações com menos elementos decorativos; reduzir distrações ao redor do produto, em linha com a orientação de fotografia de produto da Shopify. Esses princípios orientam a composição; as dimensões concretas acima são decisões de projeto para a PLN, a validar na exportação real.

Referências consultadas:

- Nielsen Norman Group — 5 Principles of Visual Design in UX: https://www.nngroup.com/articles/principles-visual-design/
- Nielsen Norman Group — Why Does a Design Look Good?: https://www.nngroup.com/articles/why-does-design-look-good/
- IBM Design Language — Tips and techniques: https://www.ibm.com/design/language/layout/tips-and-techniques/
- Shopify Help Center — Taking product photographs: https://help.shopify.com/en/manual/products/product-media/product-photography

---

# ANEXO A — TRANSCRIÇÃO VISUAL DAS CARTELAS

Esta transcrição acompanha a especificação. Ela não resolve divergências entre fontes e não equivale à importação já executada na aplicação. Todos os registros abaixo são da página 1 do arquivo indicado; a ordem segue a leitura visual da esquerda para a direita, de cima para baixo.

## A.1. CORES ALTO VERÃO 27.pdf

| Ordem | Nome conforme fonte | Pantone explícito |
| --- | --- | --- |
| 1 | PRETO | Não informado |
| 2 | CHUMBO | 19-3906 TPG |
| 3 | CINZA | 14-4107 TPG |
| 4 | BRANCO | 11-4001 TPG |
| 5 | STERLING BLUE | 15-4309 TPG |
| 6 | MARINHO | 19-3927 TPG |
| 7 | VERMELHO SAVAGE | 19-1934 TCX |
| 8 | MARSALA | 19-1534 TPG |
| 9 | CAQUI PEDREIRA | 19-0414 TPG |
| 10 | MARROM ACORN | 18-1314 TPG |
| 11 | AMARELO VAUXHAL | 12-0715 TPG |
| 12 | ARENA | 14-1116 TPG |
| 13 | CREME | 12-0602 TPG |
| 14 | VERDE NAVAS | 19-4726 TPG |
| 15 | CARAFE | 19-1116 TPG |
| 16 | DENIM | 18-4027 TPG |
| 17 | ICEBERG GREEN | 16-5808 TPG |

Na fonte, MARROM ACORN aparece como **18-1314TPG**, sem espaço. O espaço acima é uma normalização de formato; preservar a grafia original no registro de origem.

## A.2. CARTELA DE CORES INVERNO 2027.pdf

| Ordem | Nome conforme fonte | Pantone explícito |
| --- | --- | --- |
| 1 | PRETO | Não informado |
| 2 | CREME | 12-0602 TPG |
| 3 | CHUMBO | 19-3906 TPG |
| 4 | CARAFE | 19-1116 TPG |
| 5 | CAQUI PEDREIRA | 15-1304 TPG |
| 6 | PRETO | Não informado — repetição visível |
| 7 | BAUNILHA | 13-0907 TPG |
| 8 | MARINHO | 19-3927 TPG |
| 9 | VERDE MUSGO | 19-0414 TPG |
| 10 | MARSALA | 19-1534 TPG |
| 11 | VERDE FARTO | 19-5414 TPG |
| 12 | CINZA | 14-4107 TPG |

ARENA / 14-1116 TPG existe na camada de texto/objetos, mas foi coberta por outro cartão. Ela não integra esta lista do conteúdo visível.

## A.3. CARTELA DE CORES INVERNO 2026.pdf

| Ordem | Nome conforme fonte | Pantone explícito |
| --- | --- | --- |
| 1 | PRETO | Não informado |
| 2 | BRANCO | Não informado |
| 3 | CHUMBO | Não informado |
| 4 | ARGENTO | 14-0002 TPG |
| 5 | MARINHO | 19-3921 TPG |
| 6 | VERMELHO | 19-1664 TPG |
| 7 | CHINCHILLA | 17-1009 TPG |
| 8 | OCRE | 16-1438 TPG |
| 9 | CARAFE | 19-1116 TPG |
| 10 | MARSALA | 19-1534 TPG |
| 11 | MUSTANG | 19-1230 TPG |
| 12 | LILAS | 15-3807 TPX |
| 13 | VERDE BURNETE | 18-5308 TPG |
| 14 | DENIM | Não informado |
| 15 | CREME | Não informado |
| 16 | VERDE CANION | Não informado |
| 17 | OLD ROSE | 17-1518 TPX |

# ANEXO B — FONTES E LIMITES DA CONFERÊNCIA

**Fontes primárias fornecidas pela PLN:** CORES ALTO VERÃO 27.pdf, CARTELA DE CORES INVERNO 2027.pdf e CARTELA DE CORES INVERNO 2026.pdf; página 1 de cada documento. Foram comparadas a apresentação renderizada e a extração dos conteúdos dos arquivos.

**Referências técnicas do fabricante:**

- Pantone Color Finder: https://www.pantone.com/color-finder
- Pantone Color Systems Explained: https://www.pantone.com/color-systems/pantone-color-systems-explained
- Pantone for Coatings & Pigments: https://www.pantone.com/uk/en-gb/color-systems/for-coatings-pigments

A conferência identifica o que cada arquivo declara; não certifica que a relação nome/Pantone fornecida esteja correta nem que os preenchimentos digitais correspondam ao padrão físico. Códigos divergentes e associações com tecidos devem permanecer rastreáveis e editáveis pela PLN.

