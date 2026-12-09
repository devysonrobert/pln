---
paths:
  - "**/*.py"
  - "**/pyproject.toml"
  - "**/requirements*.txt"
---

# Python (dados, automação, migrações)

- Versão e dependências pelo `pyproject.toml` ou lock do projeto; ambiente virtual isolado (`uv` ou `venv`). Para o Zé, comandos em PowerShell (ex.: `.venv\Scripts\Activate.ps1`).
- Type hints; Pydantic nas fronteiras; `ruff` para lint e formatação.
- Firebase Admin via Application Default Credentials; nunca caminho de chave fixo no código.
- Scripts que escrevem dados: `--dry-run` como padrão, `--execute` explícito, idempotentes, em lotes, com log e contagem final (lidos, gravados, ignorados, erros).
- `pathlib` para caminhos (Windows e Linux); `encoding="utf-8"` explícito; CSV brasileiro com `;` e vírgula decimal tratado de forma explícita.
- Dinheiro com `Decimal` ou centavos inteiros, nunca float.
