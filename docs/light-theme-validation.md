# PLN — identidade clara

Atualização visual de 11/11/2026, conforme a referência clara enviada pelo usuário.

## Direção visual

- Fundo `#f6f7f9`, superfícies brancas e texto grafite `#20242b`.
- Texto secundário em cinzas neutros; bordas finas e sombras discretas.
- Ouro `#b6862c` usado em pequenos acentos e seleção champanhe `#faf4e6`.
- Botões principais em grafite com texto branco; logo preto original preservado.
- Verdes decorativos, brilhos, gradientes escuros e relevo pesado removidos. Cores semânticas de estado e cores das fotografias foram preservadas.
- Tema consistente no site, biblioteca MCP, favicon, controles nativos e catálogo PDF.

## Escopo

Alterações em `app/globals.css`, metadados visuais de `app/layout.tsx`, CSS e color scheme de `lib/catalog-mcp-view.ts`, cores de `public/favicon.svg` e constantes da paleta de `lib/catalog-pdf-document.ts`.

A revisão confirmou que o SVG original e o logo incorporado foram preservados. O HTML/JavaScript da biblioteca MCP mantém a mesma lógica, exceto a definição intencional do color scheme claro. No PDF, só mudaram as constantes de cor e a renomeação de GREEN para HEADING. Não houve alteração de API, esquema, dados, limites comerciais ou acesso.

Foi corrigida uma sobreposição preexistente de CSS no campo de busca da revisão em telas até 520 px: a declaração final agora mantém 16 px.

## Verificação

- TypeScript: `npx tsc --noEmit` aprovado.
- CSS, HTML incorporado, script MCP e SVG analisados sem erro sintático.
- `git diff --check` aprovado.
- Navegação visual na prévia gerenciada: referências, catálogos, importação CSV, identificação, seleção no acervo, revisão de cores/quantidades e resumo comercial.
- Botões, textos, seleção, campos, tabelas, marca e contraste conferidos em navegador desktop.
- Regras responsivas e de impressão revisadas estaticamente; não foi feita simulação de dispositivo móvel nesta rodada.
- PDF: cenário representativo comercial existente aprovado, com quatro referências, cinco variações, cinco páginas e 440 peças; resumo renderizado e inspecionado. Ver `pdf-light-theme-validation.md`.
- Não foi repetido o ensaio de capacidade de 10.000 variações, pois esta mudança é visual.
- As mensagens observadas no console durante a inspeção referiam-se à extensão do navegador e à inserção de atributos de cursor pela automação; nenhum erro funcional da aplicação foi observado nos fluxos conferidos.

## Evidências

As capturas usam exclusivamente dados demonstrativos da prévia local, sem alteração dos dados do site publicado.

- `pln-tema-claro-importacao.png`
- `pln-tema-claro-resumo.png`
- `pln-tema-claro-revisao.png`
- `pdf-light-theme.png`
