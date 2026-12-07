# Interface PLN — Dark Onyx / Emerald

Refatoração visual da aplicação PLN Referências — Acervo e Catálogos.

## Direção visual

O ambiente de trabalho usa fundos Slate/Onyx, superfícies Forest em camadas e verde esmeralda nos pontos de ação. Gradientes angulares, sombras externas sobrepostas e linhas de luz internas dão relevo discreto aos componentes. Os efeitos não interferem nas fotos originais das peças.

A navegação lateral mantém o logo da PLN, identifica a seção ativa por uma barra de luz esmeralda e reúne as orientações em um cartão translúcido. A área principal prioriza o título da seção, suas ações, a busca e o conteúdo.

Os estados vazios apresentam uma composição de cartões em perspectiva feita com HTML, SVG e CSS. Eles orientam a primeira importação e a criação dos catálogos sem representar produtos cadastrados.

## Onde editar

| Arquivo | Responsabilidade |
| --- | --- |
| `app/globals.css` | Tokens, superfícies, tipografia, navegação, campos, botões, cards, estados, responsividade e impressão. |
| `components/catalog/catalog-app.tsx` | Estrutura principal, referências, busca, filtros, seleção, catálogos e ajuda. |
| `components/catalog/product-editor.tsx` | Formulário da peça e gerenciamento de fotos. |
| `components/catalog/import-panel.tsx` | Importação de fotos, pastas e CSV com revisão. |
| `components/catalog/ui.tsx` | Diálogos acessíveis e componentes compartilhados. |
| `lib/catalog-mcp-view.ts` | Interface da biblioteca dentro da conversa, com SVG incorporado. |
| `app/layout.tsx` | Identidade da página, cor do navegador, favicon e carregamento da fonte. |

## Identidade e assets

- `public/pln-logo.svg`: vetor em curvas Bézier traçado a partir do arquivo enviado. Mantém o símbolo e as letras; fundo transparente. O filtro CSS de inversão cria a versão clara para o fundo escuro, e é removido na impressão.
- `public/pln-symbol.svg`: símbolo original isolado em vetor.
- `public/pln-logo-original.png`: arquivo original, preservado sem alteração.
- `public/favicon.svg`: aplicação do símbolo vetorial em superfície Onyx.
- `public/fonts/InterVariable.woff2`: fonte Inter variável hospedada com a aplicação.
- `public/fonts/Inter-LICENSE.txt`: licença da fonte.
- `scripts/trace-pln-logo.py`: processo reprodutível de vetorização do anexo. Requer Pillow e libpotrace apenas para refazer os vetores; não é uma dependência da aplicação publicada.

A vetorização suaviza os contornos rasterizados do PNG. Não substitui as letras por uma fonte aproximada e não incorpora uma imagem raster dentro do SVG.

Fonte obtida no [repositório oficial da Inter](https://github.com/rsms/inter/blob/master/docs/font-files/InterVariable.woff2), blob `5a8d3e72ad7ffb62af3b146e1b1f54ab5813a212`. Licença SIL Open Font License incluída no projeto.

## Interação e acessibilidade

Os botões têm estados de foco, hover, clique e indisponibilidade. A seleção dos controles é anunciada com `aria-pressed`; a navegação usa `aria-current`, e as áreas expansíveis usam `aria-expanded`. Os diálogos nativos mantêm foco e identificação pelo título. O tema respeita a preferência de redução de movimento.

O CSS responsivo adapta navegação, ferramentas, formulários e grades. As fotografias mantêm proporção e conteúdo originais. A versão de impressão usa fundo branco e o logo escuro para apresentar os catálogos com boa legibilidade.

## Revisão realizada

- Navegação entre Referências, Catálogos e Importar, abertura do formulário de referência e do diálogo de novo catálogo.
- Filtro de fotos, expansão de filtros, busca em lista e indicação explícita de códigos ausentes; limpeza da busca.
- Alternância entre importação de imagens/pastas e CSV.
- Viewports de celular (390 px) e tablet (768 px), incluindo formulário com rolagem interna e ações acessíveis. As duas telas ficaram sem transbordamento horizontal.
- Verificação de tipos TypeScript e validação de sintaxe do JavaScript da visualização MCP.

As capturas em `docs/` mostram o ambiente de revisão com acervo vazio. Nenhum produto ou cliente fictício foi incluído no acervo publicado.

## Execução

As dependências e o lockfile estão no código completo. No ambiente Sites, use os helpers indicados no README para instalar, construir e publicar, preservando a identidade do projeto. Os scripts `dev` e `build` executam a aplicação Vinext com os bindings D1/R2 existentes.

Verificação de tipos:

```sh
node node_modules/typescript/bin/tsc --noEmit
```

Não há credenciais, banco de dados, fotos privadas de clientes ou dependências instaladas no pacote de código. Os assets de identidade e a fonte necessários à interface estão incluídos.
