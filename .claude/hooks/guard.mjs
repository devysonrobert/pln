#!/usr/bin/env node
// PLN Central — guarda de segurança (hook PreToolUse).
// Bloqueia com código de saída 2; o motivo vai para o Claude pelo stderr:
//   • leitura, cópia ou envio de segredos (.env, .dev.vars do Wrangler, certificado A1, chaves, service accounts, tokens de CLI);
//   • push forçado; deploy ou firestore:delete sem --project; exclusão de todas as coleções;
//   • remoção ampla (raiz, pasta do usuário, ".", "*") e despejo de todas as variáveis de ambiente.
// Falha aberta: entrada ilegível não bloqueia (as regras de permissão continuam valendo).

const BLOQUEIO = 2;
const SUFIXO_EXEMPLO = /(^|\.)(example|sample|template|exemplo|modelo)$/i;
const ORIENTACAO_SEGREDO =
  'Segredos não entram no contexto. Peça ao Zé para configurar o valor; para documentar variáveis, use .env.example.';

async function lerEntrada() {
  const partes = [];
  for await (const parte of process.stdin) partes.push(parte);
  try {
    return JSON.parse(Buffer.concat(partes).toString('utf8'));
  } catch {
    return null;
  }
}

function bloquear(motivo, orientacao) {
  process.stderr.write(`Bloqueado pelo guard da PLN Central: ${motivo}.\n${orientacao}\n`);
  process.exit(BLOQUEIO);
}

/** Segredo identificado pelo caminho de um arquivo (Read, Edit, Write, NotebookEdit). */
function segredoNoCaminho(bruto) {
  const caminho = String(bruto).replace(/\\/g, '/');
  const nome = caminho.split('/').pop() ?? '';
  if (/^\.env$/i.test(nome)) return 'arquivo .env';
  const env = /^\.env\.(.+)$/i.exec(nome);
  if (env && !SUFIXO_EXEMPLO.test(env[1])) return `arquivo ${nome}`;
  if (/^\.dev\.vars$/i.test(nome)) return 'segredos locais do Wrangler (.dev.vars)';
  const devVars = /^\.dev\.vars\.(.+)$/i.exec(nome);
  if (devVars && !SUFIXO_EXEMPLO.test(devVars[1])) return `segredos locais do Wrangler (${nome})`;
  if (/\.(pfx|p12)$/i.test(nome)) return 'certificado digital (A1)';
  if (/\.(key|pem)$/i.test(nome)) return 'chave ou certificado privado';
  if (/^id_(rsa|ed25519|ecdsa|dsa)$/i.test(nome)) return 'chave SSH privada';
  if (/firebase-adminsdk.*\.json$/i.test(nome)) return 'chave de service account do Firebase';
  if (/^service[-_]?account.*\.json$/i.test(nome)) return 'chave de service account';
  if (/^firebase-tools\.json$/i.test(nome)) return 'token do Firebase CLI';
  if (/^(application_default_credentials\.json|credentials\.db|access_tokens\.db)$/i.test(nome)) {
    return 'credenciais do gcloud';
  }
  if (/^\.secret\.local$/i.test(nome)) return 'segredos locais das Functions';
  if (/^\.runtimeconfig\.json$/i.test(nome)) return 'configuração legada das Functions';
  if (/(^|\/)(secrets|segredos|\.ssh)\//i.test(caminho)) return 'pasta de segredos';
  return null;
}

/** Referências a segredos dentro de um comando de shell. */
const SEGREDOS_EM_COMANDO = [
  [
    /(^|[\s"'=:/\\(`])\.env(?:\.(?!(?:[\w-]+\.)*(?:example|sample|template|exemplo|modelo)(?![\w.-]))[\w.-]+)?(?=$|[\s"';|&)<>,`])/i,
    'arquivo .env',
  ],
  [
    /(^|[\s"'=:/\\(`])\.dev\.vars(?:\.(?!(?:[\w-]+\.)*(?:example|sample|template|exemplo|modelo)(?![\w.-]))[\w.-]+)?(?=$|[\s"';|&)<>,`])/i,
    'segredos locais do Wrangler (.dev.vars)',
  ],
  [/\.(pfx|p12)\b/i, 'certificado digital (A1)'],
  [/firebase-adminsdk[\w.-]*\.json/i, 'chave de service account do Firebase'],
  [/service[-_]?account[\w.-]*\.json/i, 'chave de service account'],
  [/firebase-tools\.json/i, 'token do Firebase CLI'],
  [/application_default_credentials\.json|credentials\.db|access_tokens\.db/i, 'credenciais do gcloud'],
  [/\.secret\.local\b/i, 'segredos locais das Functions'],
  [/\.runtimeconfig\.json/i, 'configuração legada das Functions'],
  [/\bid_(rsa|ed25519|ecdsa|dsa)\b(?!\.pub)/i, 'chave SSH privada'],
  [/(^|[\s"'/\\])(secrets|segredos|\.ssh)[\\/]/i, 'pasta de segredos'],
];

/** Comandos que leem, copiam, transformam ou transmitem conteúdo de arquivo. */
const VERBO_LEITURA =
  /(^|[\s;|&(`$])(cat|type|more|less|head|tail|bat|nl|tac|strings|xxd|od|hexdump|base64|certutil|openssl|gpg|gc|get-content|select-string|sls|findstr|grep|egrep|fgrep|rg|ag|awk|sed|cut|sort|uniq|cp|copy|copy-item|cpi|xcopy|robocopy|mv|move|move-item|mi|scp|rsync|curl|wget|invoke-webrequest|iwr|invoke-restmethod|irm|tar|zip|compress-archive|7z|import-csv|get-item|gi)(?=$|[\s;|&)])/i;

/** Leitura embutida em código inline (node -e, python -c, PowerShell .NET) ou exposição via git. */
const LEITURA_EMBUTIDA =
  /readFileSync|readFile\s*\(|ReadAllText|ReadAllLines|ReadAllBytes|\bopen\s*\(|fs\.read|\bgit\s+(add|show|diff|cat-file|log\s+-p)\b/i;

const COMANDOS_COPIA = new Set(['cp', 'copy', 'copy-item', 'cpi']);
const COMANDOS_REMOCAO = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir']);

function segmentos(comando) {
  return comando
    .split(/\r?\n|;|&&|\|\||\|/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function tokens(segmento) {
  return (segmento.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((t) => t.replace(/^["']|["']$/g, ''));
}

function nomeBase(caminho) {
  return caminho.replace(/\\/g, '/').split('/').pop() ?? '';
}

/** Permite o passo comum de setup: copiar .env.example → .env ou .dev.vars.example → .dev.vars (conteúdo não secreto). */
function copiaDeExemploParaEnv(t) {
  if (t.length === 0 || !COMANDOS_COPIA.has(t[0].toLowerCase())) return false;
  const valores = t.slice(1).filter((x) => !x.startsWith('-'));
  if (valores.length !== 2) return false;
  const [origem, destino] = valores.map(nomeBase);
  return (
    (/^\.env\.(.+\.)?(example|sample|template|exemplo|modelo)$/i.test(origem) && /^\.env(\.[\w-]+)?$/i.test(destino)) ||
    (/^\.dev\.vars\.(.+\.)?(example|sample|template|exemplo|modelo)$/i.test(origem) && /^\.dev\.vars(\.[\w-]+)?$/i.test(destino))
  );
}

function alvoPerigoso(bruto) {
  const a = bruto
    .replace(/\\/g, '/')
    .replace(/\/\*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (['', '*', '.', '..', '~', '$home', '${home}', '$env:userprofile', '$env:homepath', '%userprofile%'].includes(a)) {
    return true;
  }
  if (/^[a-z]:$/.test(a)) return true;
  if (/^[a-z]:\/(users|windows|programdata|program files( \(x86\))?)$/.test(a)) return true;
  return /^\/(home|users|etc|var|usr|opt|root)$/.test(a);
}

function verificarSegmento(segmento) {
  const t = tokens(segmento);
  if (t.length === 0) return;
  const comando = t[0].toLowerCase();
  const resto = t.slice(1);

  // Segredos lidos, copiados ou enviados.
  if (!copiaDeExemploParaEnv(t)) {
    for (const [padrao, motivo] of SEGREDOS_EM_COMANDO) {
      if (padrao.test(segmento) && (VERBO_LEITURA.test(segmento) || LEITURA_EMBUTIDA.test(segmento))) {
        bloquear(`o comando lê, copia ou envia ${motivo}`, ORIENTACAO_SEGREDO);
      }
    }
  }

  // Push forçado (--force, -f e combinações como -fu, refspec com +, --mirror).
  const indicePush = t.findIndex((x) => x.toLowerCase() === 'push');
  if (indicePush > 0 && t.slice(0, indicePush).some((x) => x.toLowerCase() === 'git')) {
    const argumentos = t.slice(indicePush + 1);
    const forcado = argumentos.some(
      (a) => /^--(force|mirror)$/i.test(a) || /^-[a-z]*f[a-z]*$/i.test(a) || /^\+\S+/.test(a),
    );
    if (forcado) {
      bloquear(
        'push forçado reescreve o histórico remoto',
        'Use um novo commit ou git revert. Se o Zé quiser mesmo forçar, ele executa o comando.',
      );
    }
  }

  // Firebase: deploy e firestore:delete exigem projeto explícito.
  if (t.some((x) => /^(firebase|firebase-tools)$/i.test(x))) {
    const temProjeto = /(^|\s)(--project(=|\s+)\S+|-P\s+\S+)/.test(segmento);
    if (t.some((x) => /(^|:)deploy$/i.test(x)) && !temProjeto) {
      bloquear(
        'deploy sem projeto explícito',
        'Rode /checklist-deploy e use firebase deploy --project <alias> (dev, staging ou prod).',
      );
    }
    if (t.some((x) => /^firestore:delete$/i.test(x))) {
      if (t.some((x) => /^--all-collections$/i.test(x))) {
        bloquear(
          'exclusão de todas as coleções do Firestore',
          'Exclua caminhos específicos. Para limpar o emulador, reinicie-o sem --import.',
        );
      }
      if (!temProjeto) {
        bloquear('firestore:delete sem projeto explícito', 'Informe --project <alias> e confirme o caminho com o Zé.');
      }
    }
  }

  // Remoção ampla.
  if (COMANDOS_REMOCAO.has(comando)) {
    const alvos = resto.filter((x) => !x.startsWith('-') && !/^\/[a-z]$/i.test(x));
    const perigoso = alvos.find(alvoPerigoso);
    if (perigoso !== undefined) {
      bloquear(
        `remoção ampla (${perigoso || '/'})`,
        'Remova caminhos específicos dentro do projeto; nunca a raiz, a pasta do usuário, "." ou "*".',
      );
    }
  }

  // Despejo de todas as variáveis de ambiente.
  const despejo =
    (t.length === 1 && ['printenv', 'env', 'set'].includes(comando)) ||
    (['get-childitem', 'gci', 'dir', 'ls'].includes(comando) && resto.some((x) => /^env:[\\/]?\*?$/i.test(x)));
  if (despejo) {
    bloquear(
      'listar todas as variáveis de ambiente pode expor tokens',
      'Consulte só a variável necessária, sem imprimir valores secretos.',
    );
  }
}

const entrada = await lerEntrada();
if (!entrada || typeof entrada !== 'object') process.exit(0);

const ferramenta = String(entrada.tool_name ?? '');
const parametros = entrada.tool_input && typeof entrada.tool_input === 'object' ? entrada.tool_input : {};

if (ferramenta === 'Bash' || ferramenta === 'PowerShell') {
  const comando = String(parametros.command ?? '');
  for (const segmento of segmentos(comando)) verificarSegmento(segmento);
  // Leitura embutida que atravessa separadores (ex.: código inline com ";").
  for (const [padrao, motivo] of SEGREDOS_EM_COMANDO) {
    if (padrao.test(comando) && LEITURA_EMBUTIDA.test(comando)) {
      bloquear(`o comando lê, copia ou envia ${motivo}`, ORIENTACAO_SEGREDO);
    }
  }
} else {
  const caminho = parametros.file_path ?? parametros.notebook_path;
  if (typeof caminho === 'string' && caminho.length > 0) {
    const motivo = segredoNoCaminho(caminho);
    if (motivo) bloquear(`acesso a ${motivo} (${caminho})`, ORIENTACAO_SEGREDO);
  }
}

process.exit(0);
