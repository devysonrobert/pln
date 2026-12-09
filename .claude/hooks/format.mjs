#!/usr/bin/env node
// PLN Central — formata o arquivo recém-editado (hook PostToolUse em Edit|Write).
// Usa o formatter do próprio projeto: Biome (se houver biome.json ou biome.jsonc) ou Prettier instalado.
// Sem formatter instalado, não faz nada. Erro de sintaxe volta para o Claude (código 2).

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const EXT_PRETTIER = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts',
  '.json', '.jsonc', '.css', '.scss', '.html', '.yml', '.yaml',
]);
const EXT_BIOME = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json', '.jsonc', '.css']);
const IGNORAR =
  /(^|[\\/])(node_modules|dist|build|coverage|\.next|\.firebase|\.turbo|\.git)([\\/]|$)|[\\/]functions[\\/]lib[\\/]|(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;

async function lerEntrada() {
  const partes = [];
  for await (const parte of process.stdin) partes.push(parte);
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    return null;
  }
}

function dentroDe(raiz, arquivo) {
  const relativo = path.relative(raiz, arquivo);
  return relativo !== '' && !relativo.startsWith('..') && !path.isAbsolute(relativo);
}

/** Procura, do diretório do arquivo até a raiz do projeto, o primeiro caminho existente da lista. */
function subirAte(inicio, raiz, candidatos) {
  let dir = path.resolve(inicio);
  for (;;) {
    for (const candidato of candidatos) {
      const alvo = path.join(dir, candidato);
      if (existsSync(alvo)) return { dir, arquivo: alvo };
    }
    if (path.relative(raiz, dir) === '') return null;
    const pai = path.dirname(dir);
    if (pai === dir) return null;
    dir = pai;
  }
}

const entrada = await lerEntrada();
const bruto = entrada?.tool_input?.file_path;
if (typeof bruto !== 'string' || bruto.length === 0) process.exit(0);

const raiz = path.resolve(process.env.CLAUDE_PROJECT_DIR || entrada.cwd || process.cwd());
const arquivo = path.resolve(raiz, bruto);
if (!existsSync(arquivo) || IGNORAR.test(arquivo) || !dentroDe(raiz, arquivo)) process.exit(0);

const extensao = path.extname(arquivo).toLowerCase();
const pasta = path.dirname(arquivo);
const configBiome = subirAte(pasta, raiz, ['biome.json', 'biome.jsonc']);

let execucao = null;
if (configBiome) {
  const bin = subirAte(pasta, raiz, [path.join('node_modules', '@biomejs', 'biome', 'bin', 'biome')]);
  if (bin && EXT_BIOME.has(extensao)) {
    execucao = { nome: 'Biome', args: [bin.arquivo, 'format', '--write', arquivo], cwd: configBiome.dir };
  }
} else if (EXT_PRETTIER.has(extensao)) {
  const bin = subirAte(pasta, raiz, [
    path.join('node_modules', 'prettier', 'bin', 'prettier.cjs'),
    path.join('node_modules', 'prettier', 'bin-prettier.js'),
  ]);
  if (bin) execucao = { nome: 'Prettier', args: [bin.arquivo, '--write', '--ignore-unknown', arquivo], cwd: raiz };
}
if (!execucao) process.exit(0);

const resultado = spawnSync(process.execPath, execucao.args, {
  cwd: execucao.cwd,
  encoding: 'utf8',
  timeout: 45_000,
  windowsHide: true,
});
if (resultado.error || resultado.status === 0) process.exit(0);

const saida = `${resultado.stderr ?? ''}\n${resultado.stdout ?? ''}`.trim();
if (/SyntaxError|\bparse\b|Expected/.test(saida)) {
  const trecho = saida.split(/\r?\n/).slice(0, 25).join('\n');
  process.stderr.write(
    `${execucao.nome} não conseguiu formatar ${path.relative(raiz, arquivo)} por erro de sintaxe:\n${trecho}\n`,
  );
  process.exit(2);
}
process.exit(0);
