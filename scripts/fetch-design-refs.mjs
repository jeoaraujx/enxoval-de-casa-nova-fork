#!/usr/bin/env node
/**
 * Consulta sob demanda arquivos DESIGN.md do catálogo VoltAgent/awesome-design-md
 * como referência estrutural e de UX para melhorias visuais no Casa Mia.
 *
 * Nunca grava arquivos de terceiros dentro do repositório Git — quando salva
 * localmente para leitura por linha, grava apenas em os.tmpdir().
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO_URL = 'https://github.com/VoltAgent/awesome-design-md';
export const API_CONTENTS_URL =
  'https://api.github.com/repos/VoltAgent/awesome-design-md/contents/design-md';
export const RAW_BASE_URL =
  'https://raw.githubusercontent.com/VoltAgent/awesome-design-md/main/design-md';
export const README_RAW_URL =
  'https://raw.githubusercontent.com/VoltAgent/awesome-design-md/main/README.md';
export const DEFAULT_RANDOM_COUNT = 3;
export const TIMEOUT_MS = 15000;
export const SAFE_SLUG_RE = /^[a-zA-Z0-9._-]+$/;

function splitCsvValues(raw) {
  return String(raw ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseNonNegativeInt(raw, flagName) {
  const value = String(raw ?? '').trim();
  if (!/^\d+$/.test(value)) {
    throw new Error(`Valor inválido para ${flagName}: "${raw}". Informe um inteiro >= 0.`);
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error(`Valor inválido para ${flagName}: "${raw}". Informe um inteiro >= 0.`);
  }
  return parsed;
}

/**
 * Interpreta argumentos da linha de comando.
 */
export function parseArgs(argv) {
  const picks = [];
  const sections = [];
  let explicitRandomCount = null;
  let list = false;
  let full = false;
  let noSave = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === '--') {
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }

    if (arg === '--list') {
      list = true;
      continue;
    }

    if (arg === '--full') {
      full = true;
      continue;
    }

    if (arg === '--no-save') {
      noSave = true;
      continue;
    }

    if (arg === '--pick') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error('A flag --pick exige um valor (ex.: --pick anthropic,linear).');
      }
      picks.push(...splitCsvValues(next));
      i += 1;
      continue;
    }

    if (arg.startsWith('--pick=')) {
      const raw = arg.slice('--pick='.length);
      const values = splitCsvValues(raw);
      if (values.length === 0) {
        throw new Error('A flag --pick= exige ao menos um slug.');
      }
      picks.push(...values);
      continue;
    }

    if (arg === '--random' || arg === '--count') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error(`A flag ${arg} exige um número inteiro >= 0.`);
      }
      explicitRandomCount = parseNonNegativeInt(next, arg);
      i += 1;
      continue;
    }

    if (arg.startsWith('--random=') || arg.startsWith('--count=')) {
      const eqIndex = arg.indexOf('=');
      const flagName = arg.slice(0, eqIndex);
      explicitRandomCount = parseNonNegativeInt(arg.slice(eqIndex + 1), flagName);
      continue;
    }

    if (arg === '--sections') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error('A flag --sections exige um valor (ex.: --sections Layout,Components).');
      }
      sections.push(...splitCsvValues(next));
      i += 1;
      continue;
    }

    if (arg.startsWith('--sections=')) {
      const values = splitCsvValues(arg.slice('--sections='.length));
      if (values.length === 0) {
        throw new Error('A flag --sections= exige ao menos um nome de seção.');
      }
      sections.push(...values);
      continue;
    }

    if (arg.startsWith('-')) {
      throw new Error(`Opção desconhecida: ${arg}. Use --help para ver os parâmetros aceitos.`);
    }

    picks.push(...splitCsvValues(arg));
  }

  const randomCount =
    explicitRandomCount !== null
      ? explicitRandomCount
      : picks.length === 0
        ? DEFAULT_RANDOM_COUNT
        : 0;

  return {
    picks,
    randomCount,
    list,
    full,
    sections,
    noSave,
    help,
  };
}

function assertSafeSlug(slug) {
  if (!slug || slug === '.' || slug.includes('..') || !SAFE_SLUG_RE.test(slug)) {
    throw new Error(`Slug inválido ou inseguro: "${slug}".`);
  }
}

/**
 * Extrai slugs de links locais `design-md/<slug>/DESIGN.md` no README do catálogo.
 */
export function parseSlugsFromReadme(markdown) {
  const slugs = new Set();
  const re =
    /(?:\(\s*|href=["'])(?:https:\/\/(?:github\.com|raw\.githubusercontent\.com)\/VoltAgent\/awesome-design-md\/(?:(?:blob|tree)\/[^/\s"')]+\/|main\/))?design-md\/([a-zA-Z0-9._-]+)\/DESIGN\.md(?=[)"'\s#?])/g;

  // Desde 2026 o README lista cada referência pelo site getdesign.md (https://getdesign.md/<slug>/design-md); o arquivo
  // continua em design-md/<slug>/DESIGN.md no repositório, que é de onde o script baixa.
  const getdesign = /\(\s*https:\/\/getdesign\.md\/([a-zA-Z0-9._-]+)\/design-md\/?(?=[)\s#?])/g;
  const text = String(markdown ?? '');
  for (const match of [...text.matchAll(re), ...text.matchAll(getdesign)]) {
    const slug = match[1];
    if (slug && slug !== '.' && !slug.includes('..') && SAFE_SLUG_RE.test(slug)) {
      slugs.add(slug);
    }
  }

  return [...slugs].sort((a, b) => a.localeCompare(b));
}

function stripDomainSuffix(slug) {
  return slug.replace(/\.(app|com|io|dev|ai|org|co)$/i, '');
}

/**
 * Resolve uma indicação do usuário para um slug exato do catálogo.
 */
export function resolveSlug(input, availableSlugs) {
  const raw = String(input ?? '').trim();
  assertSafeSlug(raw);

  if (availableSlugs.includes(raw)) {
    return raw;
  }

  const lower = raw.toLowerCase();

  const ciMatches = availableSlugs.filter((slug) => slug.toLowerCase() === lower);
  if (ciMatches.length === 1) {
    return ciMatches[0];
  }
  if (ciMatches.length > 1) {
    throw new Error(
      `Slug "${raw}" é ambíguo (${ciMatches.slice(0, 5).join(', ')}). Especifique o nome exato.`,
    );
  }

  const withoutDomainMatches = availableSlugs.filter(
    (slug) => stripDomainSuffix(slug).toLowerCase() === lower,
  );
  if (withoutDomainMatches.length === 1) {
    return withoutDomainMatches[0];
  }
  if (withoutDomainMatches.length > 1) {
    throw new Error(
      `Slug "${raw}" corresponde a múltiplas entradas (${withoutDomainMatches.slice(0, 5).join(', ')}). Especifique o sufixo.`,
    );
  }

  const prefixMatches = availableSlugs.filter((slug) => slug.toLowerCase().startsWith(lower));
  if (prefixMatches.length === 1) {
    return prefixMatches[0];
  }
  if (prefixMatches.length > 1) {
    throw new Error(
      `Slug "${raw}" é ambíguo; correspondências encontradas: ${prefixMatches.slice(0, 5).join(', ')}.`,
    );
  }

  const suggestions = availableSlugs
    .filter((slug) => {
      const slugLower = slug.toLowerCase();
      return slugLower.includes(lower) || lower.includes(stripDomainSuffix(slugLower));
    })
    .slice(0, 5);

  const hint =
    suggestions.length > 0
      ? ` Sugestões próximas: ${suggestions.join(', ')}.`
      : ' Rode com --list para ver os slugs disponíveis.';
  throw new Error(`Slug "${raw}" não encontrado no catálogo.${hint}`);
}

/**
 * Sorteia até `count` slugs distintos excluindo `excludeSlugs`.
 */
export function selectRandomSlugs(availableSlugs, count, excludeSlugs = []) {
  if (count <= 0) {
    return [];
  }

  const excluded = new Set(excludeSlugs);
  const pool = [...new Set(availableSlugs)].filter((slug) => !excluded.has(slug));
  const target = Math.min(count, pool.length);

  for (let i = 0; i < target; i += 1) {
    const swapIndex = crypto.randomInt(i, pool.length);
    [pool[i], pool[swapIndex]] = [pool[swapIndex], pool[i]];
  }

  return pool.slice(0, target);
}

function unquoteYamlValue(raw) {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Extrai metadados do frontmatter YAML e o índice de seções `##` (linhas 1-based).
 */
export function extractMetadataAndSections(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  let description = '';
  let contentStartIdx = 0;

  if (lines[0]?.trim() === '---') {
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i].trim() === '---') {
        for (let fmIdx = 1; fmIdx < i; fmIdx += 1) {
          const fmMatch = lines[fmIdx].match(/^description\s*:\s*(.+)$/);
          if (fmMatch) {
            description = unquoteYamlValue(fmMatch[1]);
          }
        }
        contentStartIdx = i + 1;
        break;
      }
    }
  }

  const sections = [];
  let activeFence = null;
  let currentSection = null;

  for (let idx = contentStartIdx; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const lineNumber = idx + 1;

    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!activeFence) {
        activeFence = marker;
      } else if (activeFence === marker) {
        activeFence = null;
      }
      continue;
    }

    if (activeFence) {
      continue;
    }

    const headingMatch = line.match(/^##\s+(.+?)\s*$/);
    if (headingMatch) {
      if (currentSection) {
        currentSection.endLine = lineNumber - 1;
        currentSection.content = lines
          .slice(currentSection.startLine - 1, currentSection.endLine)
          .join('\n');
        sections.push(currentSection);
      }

      currentSection = {
        title: headingMatch[1],
        startLine: lineNumber,
        endLine: lines.length,
        content: '',
      };
    }
  }

  if (currentSection) {
    currentSection.endLine = lines.length;
    currentSection.content = lines
      .slice(currentSection.startLine - 1, currentSection.endLine)
      .join('\n');
    sections.push(currentSection);
  }

  return {
    description,
    sections,
    lineCount: lines.length,
    charCount: String(markdown ?? '').length,
  };
}

/** Cabeçalhos para a API do GitHub. O token só serve para o limite da API: arquivos públicos (raw) vão sem ele. */
function buildGithubHeaders(extra = {}, withToken = true) {
  const token = withToken ? process.env.GITHUB_TOKEN || process.env.GH_TOKEN : '';
  return {
    'User-Agent': 'casamia-design-refs',
    ...extra,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/**
 * Busca os slugs disponíveis em `VoltAgent/awesome-design-md`.
 * Usa a API do GitHub e cai para o README.md em caso de rate limit ou falha na API.
 */
export async function fetchCatalogSlugs() {
  let apiReason = '';

  try {
    const res = await fetch(API_CONTENTS_URL, {
      headers: buildGithubHeaders({ Accept: 'application/vnd.github+json' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) {
        const slugs = data
          .filter(
            (entry) =>
              entry?.type === 'dir' &&
              typeof entry.name === 'string' &&
              entry.name !== '.' &&
              !entry.name.includes('..') &&
              SAFE_SLUG_RE.test(entry.name),
          )
          .map((entry) => entry.name)
          .sort((a, b) => a.localeCompare(b));

        if (slugs.length > 0) {
          return slugs;
        }
      }
      apiReason = 'resposta sem diretórios válidos';
    } else {
      apiReason = `HTTP ${res.status}`;
    }
  } catch (err) {
    apiReason = err?.message || 'falha de rede';
  }

  console.error(
    `[design:refs] Aviso: API do GitHub indisponível (${apiReason}); usando lista parcial do README.md.`,
  );

  const readmeRes = await fetch(README_RAW_URL, {
    headers: buildGithubHeaders({}, false),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!readmeRes.ok) {
    throw new Error(
      `Falha ao obter catálogo via API (${apiReason}) e via README.md (HTTP ${readmeRes.status}).`,
    );
  }

  const readmeText = await readmeRes.text();
  const fallbackSlugs = parseSlugsFromReadme(readmeText);
  if (fallbackSlugs.length === 0) {
    throw new Error('Nenhum slug encontrado no fallback do README.md.');
  }

  return fallbackSlugs;
}

/**
 * Baixa o arquivo DESIGN.md de um slug específico via raw.githubusercontent.com.
 */
export async function fetchDesignMd(slug) {
  assertSafeSlug(slug);
  const url = `${RAW_BASE_URL}/${encodeURIComponent(slug)}/DESIGN.md`;
  const res = await fetch(url, {
    headers: buildGithubHeaders({}, false),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Falha ao baixar DESIGN.md de "${slug}" (HTTP ${res.status}).`);
  }

  return res.text();
}

function printHelp() {
  console.log(`Uso: npm run design:refs -- [slugs...] [opções]

Consulta sob demanda arquivos DESIGN.md de ${REPO_URL}
sem copiar arquivos de terceiros para o repositório.

Exemplos:
  npm run design:refs
    Sortear 3 referências aleatórias (padrão sem indicação).

  npm run design:refs -- anthropic linear
    Buscar apenas os slugs indicados (resolve "linear" para "linear.app").

  npm run design:refs -- anthropic --random 3
    Buscar "anthropic" + 3 referências aleatórias distintas.

  npm run design:refs -- --pick anthropic,notion --sections Layout,Components
    Exibir diretamente as seções filtradas.

Opções:
  --pick <a,b>      Indicar slugs (pode repetir a flag ou separar por vírgula)
  --random <n>      Quantidade adicional de slugs aleatórios (--count <n> é sinônimo)
  --list            Listar todos os slugs disponíveis no catálogo
  --sections <a,b>  Imprimir seções ## que contenham os termos (case-insensitive)
  --full            Imprimir o conteúdo completo de cada DESIGN.md
  --no-save         Não gravar cópias no diretório temporário do sistema
  -h, --help        Exibir esta ajuda`);
}

function filterMatchingSections(sections, terms) {
  const lowerTerms = terms.map((term) => term.toLowerCase());
  return sections.filter((section) =>
    lowerTerms.some((term) => section.title.toLowerCase().includes(term)),
  );
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  const availableSlugs = await fetchCatalogSlugs();

  if (options.list) {
    console.log(`Total: ${availableSlugs.length} referências em ${REPO_URL}`);
    for (const slug of availableSlugs) {
      console.log(slug);
    }
    return;
  }

  const pickedSlugs = [];
  const pickedSet = new Set();
  for (const rawPick of options.picks) {
    const resolved = resolveSlug(rawPick, availableSlugs);
    if (!pickedSet.has(resolved)) {
      pickedSet.add(resolved);
      pickedSlugs.push(resolved);
    }
  }

  const randomSlugs = selectRandomSlugs(availableSlugs, options.randomCount, pickedSlugs);
  const selected = [
    ...pickedSlugs.map((slug) => ({ slug, reason: 'indicado' })),
    ...randomSlugs.map((slug) => ({ slug, reason: 'aleatório' })),
  ];

  if (selected.length === 0) {
    console.log('Nenhuma referência selecionada (--random 0 sem slugs indicados).');
    return;
  }

  const fetched = await Promise.all(
    selected.map(async (item) => {
      const markdown = await fetchDesignMd(item.slug);
      const meta = extractMetadataAndSections(markdown);
      return {
        ...item,
        url: `${REPO_URL}/blob/main/design-md/${item.slug}/DESIGN.md`,
        markdown,
        ...meta,
      };
    }),
  );

  if (!options.noSave) {
    const outDir = path.join(os.tmpdir(), 'casamia-design-refs');
    await fs.mkdir(outDir, { recursive: true });
    await Promise.all(
      fetched.map(async (item) => {
        const targetPath = path.join(outDir, `${item.slug}.md`);
        await fs.writeFile(targetPath, item.markdown, 'utf8');
        item.savedPath = targetPath;
      }),
    );
  }

  console.log(`Origem: ${REPO_URL}`);
  console.log(
    `Selecionados (${fetched.length}): ${fetched.map((r) => `${r.slug} [${r.reason}]`).join(', ')}`,
  );
  console.log('');

  for (const item of fetched) {
    console.log(`=== ${item.slug} (${item.reason}) ===`);
    console.log(`URL: ${item.url}`);
    if (item.savedPath) {
      console.log(`Arquivo temporário: ${item.savedPath}`);
    }
    console.log(`Tamanho: ${item.lineCount} linhas, ${item.charCount} caracteres`);
    if (item.description) {
      console.log(`Descrição: ${item.description}`);
    }
    console.log('Seções:');
    if (item.sections.length === 0) {
      console.log('- (nenhuma seção ## encontrada)');
    } else {
      for (const sec of item.sections) {
        console.log(`- ${sec.title} (L${sec.startLine}-L${sec.endLine})`);
      }
    }

    if (options.sections.length > 0) {
      const matched = filterMatchingSections(item.sections, options.sections);
      console.log('');
      if (matched.length === 0) {
        console.log(`(nenhuma seção correspondente a: ${options.sections.join(', ')})`);
      } else {
        for (const sec of matched) {
          console.log(sec.content);
          console.log('');
        }
      }
    } else if (options.full) {
      console.log('');
      console.log(item.markdown);
    }

    console.log('');
  }

  console.log(
    'Referência estrutural/UX apenas — traduzir para DESIGN.md (--cm-*, Linho Terracota, Fraunces + Nunito) e docs/branding-casa-mia.md; não copiar cores/fontes nem salvar este arquivo no repositório.',
  );
}

const isDirectRun = Boolean(
  process.argv[1] &&
    (process.platform === 'win32'
      ? path.resolve(process.argv[1]).toLowerCase() ===
        path.resolve(fileURLToPath(import.meta.url)).toLowerCase()
      : path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))),
);

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[design:refs] Erro: ${err.message}`);
    process.exitCode = 1;
  });
}
