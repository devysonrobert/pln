#!/usr/bin/env node
// PLN Central — modo rigoroso (opcional): impede o Claude de encerrar o turno com erro de tipos.
// Hook Stop. Ativação em docs/KIT-CLAUDE-CODE.md. Só roda se houver script "typecheck"
// no package.json da raiz e arquivos .ts/.tsx alterados no git. Timeout ou falta de git não bloqueiam.

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

for await (const _ of process.stdin) {
  // Consome a entrada do hook; o conteúdo não é necessário aqui.
}

const raiz = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const caminhoPacote = path.join(raiz, 'package.json');
if (!existsSync(caminhoPacote)) process.exit(0);

let pacote;
try {
  pacote = JSON.parse(readFileSync(caminhoPacote, 'utf8'));
} catch {
  process.exit(0);
}
if (!pacote?.scripts?.typecheck) process.exit(0);

const status = spawnSync('git', ['status', '--porcelain'], { cwd: raiz, encoding: 'utf8', windowsHide: true });
if (status.error || status.status !== 0) process.exit(0);
const alterouTs = status.stdout
  .split(/\r?\n/)
  .some((linha) => /\.(ts|tsx|mts|cts)"?$/i.test(linha.trim()));
if (!alterouTs) process.exit(0);

const gerenciador = existsSync(path.join(raiz, 'pnpm-lock.yaml'))
  ? 'pnpm'
  : existsSync(path.join(raiz, 'yarn.lock'))
    ? 'yarn'
    : existsSync(path.join(raiz, 'bun.lock')) || existsSync(path.join(raiz, 'bun.lockb'))
      ? 'bun'
      : 'npm';

// shell: true com string fixa (sem entrada externa), necessário para npm.cmd/pnpm.cmd no Windows.
const resultado = spawnSync(`${gerenciador} run typecheck`, {
  cwd: raiz,
  encoding: 'utf8',
  shell: true,
  timeout: 240_000,
  windowsHide: true,
});
if (resultado.error || resultado.status === 0) process.exit(0);

const saida = `${resultado.stdout ?? ''}\n${resultado.stderr ?? ''}`.trim().split(/\r?\n/).slice(-60).join('\n');
process.stderr.write(
  `Typecheck falhou. Corrija antes de encerrar, ou explique ao Zé por que não dá agora:\n${saida}\n`,
);
process.exit(2);
