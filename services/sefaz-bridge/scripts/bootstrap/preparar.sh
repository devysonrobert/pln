#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
command -v node >/dev/null || { printf '%s\n' 'Node.js não encontrado. Execute este pacote no Cloud Shell do Firebase.' >&2; exit 1; }
exec node ./bootstrap.mjs
