---
paths:
  - "**/*.gs"
  - "**/appsscript.json"
  - "**/.clasp.json"
  - "**/apps-script/**"
---

# Google Apps Script

- Runtime V8; projeto versionado com `clasp` (TypeScript quando passar de um arquivo).
- Leitura e escrita em bloco (`getValues`/`setValues`), nunca célula a célula dentro de loop.
- Respeite as cotas vigentes (tempo por execução, gatilhos, chamadas UrlFetch): processe em lotes, com continuação por gatilho e checkpoint em `PropertiesService`.
- Segredos em script properties (`PropertiesService`), nunca no código.
- `LockService` em funções acionadas por gatilho ou formulário.
- Planilha é interface, não banco: dados de negócio vivem no Firestore; a planilha lê e exporta.
- Fuso do projeto em `appsscript.json`: `America/Sao_Paulo`.
