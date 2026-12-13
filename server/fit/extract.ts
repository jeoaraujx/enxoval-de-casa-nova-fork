// Medidas do produto lidas da página da loja, sem IA: dados estruturados (JSON-LD schema.org), fichas técnicas em
// tabela/lista e, por fim, padrões no texto ("60 x 170 x 65 cm"). Também separa um trecho curto do texto da página,
// para a leitura com o Claude Haiku quando nada disso achou medidas (server/fit/reader.ts).
import type * as cheerio from 'cheerio';
import {
  PACKAGE_WORDS,
  hasAnyDimension,
  parseDecimal,
  parseDimensionsText,
  roundCm,
  MAX_CM,
  MIN_CM,
  type Dimensions,
} from '../../shared/fit.ts';

export interface DimensionsExtraction {
  dimensions: Dimensions | null;
  sourceText: string | null;
  /** Trecho do texto da página que fala de medidas (ou a descrição), para a leitura com IA. Nunca vai ao navegador. */
  measureText: string | null;
}

/** Tamanho máximo do trecho enviado ao modelo. */
export const MEASURE_TEXT_LIMIT = 2000;

const UNIT_CODES: Record<string, number> = { CMT: 1, MMT: 0.1, MTR: 100, INH: 2.54, cm: 1, mm: 0.1, m: 100, in: 2.54 };
const DIMENSION_LINE = /dimens|medida|largura|altura|profundidade|comprimento|tamanho|\bLxAxP\b|\bAxLxP\b/i;

type LdNode = Record<string, unknown>;

function collectLdNodes(value: unknown, out: LdNode[], depth = 0) {
  if (depth > 6 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const entry of value) collectLdNodes(entry, out, depth + 1);
    return;
  }
  out.push(value as LdNode);
  collectLdNodes((value as LdNode)['@graph'], out, depth + 1);
}

function isProduct(node: LdNode) {
  const declared = node['@type'];
  return (Array.isArray(declared) ? declared : [declared]).some(entry => typeof entry === 'string' && /product(group|model)?$/i.test(entry));
}

/** `{ value: 60, unitCode: "CMT" }`, `"60 cm"` ou `60` (sem unidade: cm). */
function quantitativeCm(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return inRange(value);
  if (typeof value === 'string') {
    const match = value.trim().match(/^(\d+(?:[.,]\d+)?)\s*(mm|cm|m|in)?\b/i);
    if (!match) return null;
    const number = parseDecimal(match[1]);
    return number === null ? null : inRange(number * (UNIT_CODES[(match[2] ?? 'cm').toLowerCase()] ?? 1));
  }
  if (typeof value === 'object') {
    const node = value as LdNode;
    const raw = typeof node.value === 'number' ? node.value : typeof node.value === 'string' ? parseDecimal(node.value) : null;
    if (raw === null) return null;
    const code = typeof node.unitCode === 'string' ? node.unitCode : typeof node.unitText === 'string' ? node.unitText.toLowerCase() : 'CMT';
    const factor = UNIT_CODES[code] ?? UNIT_CODES[code.toUpperCase()];
    return factor ? inRange(raw * factor) : null;
  }
  return null;
}

function inRange(cm: number) {
  const value = roundCm(cm);
  return value >= MIN_CM && value <= MAX_CM ? value : null;
}

function fromJsonLd($: cheerio.CheerioAPI): { dimensions: Dimensions; sourceText: string } | null {
  const nodes: LdNode[] = [];
  $('script[type="application/ld+json"]').each((_, element) => {
    try {
      collectLdNodes(JSON.parse($(element).contents().text().trim()), nodes);
    } catch {
      // JSON-LD malformado: as outras fontes cobrem.
    }
  });
  for (const product of nodes.filter(isProduct)) {
    const dimensions: Dimensions = {
      widthCm: quantitativeCm(product.width),
      heightCm: quantitativeCm(product.height),
      depthCm: quantitativeCm(product.depth),
    };
    if (hasAnyDimension(dimensions)) return { dimensions, sourceText: 'Ficha do produto informada pela loja' };
    // additionalProperty: [{ name: "Largura", value: "60", unitText: "cm" }]
    const properties = (Array.isArray(product.additionalProperty) ? product.additionalProperty : [product.additionalProperty])
      .filter((entry): entry is LdNode => Boolean(entry) && typeof entry === 'object');
    const lines = properties.flatMap(entry => {
      const name = typeof entry.name === 'string' ? entry.name : '';
      const raw = entry.value;
      const value = typeof raw === 'number' || typeof raw === 'string' ? String(raw) : '';
      const unit = typeof entry.unitText === 'string' ? entry.unitText : typeof entry.unitCode === 'string' ? ({ CMT: 'cm', MMT: 'mm', MTR: 'm' } as Record<string, string>)[entry.unitCode] ?? '' : '';
      return name && value ? [`${name}: ${value}${unit && !/[a-z]$/i.test(value) ? ` ${unit}` : ''}`] : [];
    });
    const parsed = parseLines(lines);
    if (parsed) return parsed;
  }
  return null;
}

function parseLines(lines: string[]) {
  const relevant = lines.filter(line => DIMENSION_LINE.test(line) && !PACKAGE_WORDS.test(line));
  return relevant.length ? parseDimensionsText(relevant.join('. ')) : null;
}

/** Fichas técnicas: linhas de tabela (rótulo | valor), listas de definição e itens "Rótulo: valor". */
function fromSpecTables($: cheerio.CheerioAPI) {
  const lines: string[] = [];
  $('tr').slice(0, 400).each((_, row) => {
    const cells = $(row).find('th, td').map((__, cell) => $(cell).text().replace(/\s+/g, ' ').trim()).get().filter(Boolean);
    if (cells.length >= 2) lines.push(`${cells[0]}: ${cells.slice(1).join(' ')}`);
  });
  $('dt').slice(0, 200).each((_, term) => {
    const value = $(term).next('dd').text().replace(/\s+/g, ' ').trim();
    if (value) lines.push(`${$(term).text().replace(/\s+/g, ' ').trim()}: ${value}`);
  });
  $('li').slice(0, 600).each((_, item) => {
    const text = $(item).text().replace(/\s+/g, ' ').trim();
    if (text.length < 160 && text.includes(':')) lines.push(text);
  });
  return parseLines(lines);
}

function visibleText($: cheerio.CheerioAPI) {
  const clone = $.root().clone();
  clone.find('script, style, noscript, template, svg, nav, header, footer').remove();
  return clone.text().replace(/\s+/g, ' ').trim().slice(0, 300_000);
}

/** Trecho de até 2000 caracteres em volta das menções a medidas; sem menção, a descrição da página. */
export function measureExcerpt(text: string, description?: string | null): string | null {
  const windows: [number, number][] = [];
  const pattern = new RegExp(DIMENSION_LINE.source, 'gi');
  for (const match of text.matchAll(pattern)) {
    const start = Math.max(0, (match.index ?? 0) - 120);
    const end = Math.min(text.length, (match.index ?? 0) + 280);
    const lastWindow = windows.at(-1);
    if (lastWindow && start <= lastWindow[1]) lastWindow[1] = end;
    else windows.push([start, end]);
    if (windows.reduce((total, [from, to]) => total + to - from, 0) > MEASURE_TEXT_LIMIT) break;
  }
  const excerpt = windows.map(([from, to]) => text.slice(from, to).trim()).join(' … ').slice(0, MEASURE_TEXT_LIMIT).trim();
  if (excerpt) return excerpt;
  const fallback = (description ?? '').replace(/\s+/g, ' ').trim().slice(0, MEASURE_TEXT_LIMIT);
  return fallback || null;
}

/** Medidas do produto e o trecho para a leitura com IA. Recebe a página já carregada pelo cheerio. */
export function extractDimensions($: cheerio.CheerioAPI): DimensionsExtraction {
  const text = visibleText($);
  const description = $('meta[name="description"], meta[property="og:description"]').first().attr('content') ?? null;
  const found = fromJsonLd($) ?? fromSpecTables($) ?? (() => {
    // No texto corrido, só perto de uma palavra de medida: "60 x 170 x 65 cm" solto pode ser outra coisa.
    const excerpt = measureExcerpt(text);
    return excerpt ? parseDimensionsText(excerpt) : null;
  })();
  return {
    dimensions: found?.dimensions ?? null,
    sourceText: found?.sourceText ?? null,
    measureText: found ? null : measureExcerpt(text, description),
  };
}
