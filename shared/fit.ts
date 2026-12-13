// "Cabe no meu apê": medidas dos espaços de cada ambiente e dos itens, e a regra que diz se o item cabe.
// Tudo aqui é puro (sem rede, sem banco, sem React): o servidor valida com as mesmas funções que o app usa para avisar.
// Unidade de trabalho: centímetros, com no máximo uma casa decimal.

/** `comodo`: o cômodo inteiro. `nicho`: um espaço com nome ("nicho da geladeira"). `porta`: uma passagem. */
export const SPACE_KINDS = ['comodo', 'nicho', 'porta'] as const;
export type SpaceKind = (typeof SPACE_KINDS)[number];

export const SPACE_KIND_LABEL: Record<SpaceKind, string> = {
  comodo: 'Cômodo inteiro',
  nicho: 'Nicho ou vão',
  porta: 'Porta ou passagem',
};

export const MIN_CM = 1;
export const MAX_CM = 2000;
/** Espaços por ambiente: o cômodo, alguns nichos e as portas cabem com folga. */
export const MAX_SPACES_PER_ROOM = 12;
export const MAX_SPACE_NAME_LENGTH = 40;
/** Folga abaixo da qual o resultado é "justo". */
export const TIGHT_GAP_CM = 2;

/**
 * Leituras automáticas de medidas por link (Claude Haiku) por pessoa e por dia, no fuso de São Paulo. Vale o plano de
 * quem é dono do enxoval, como no Nino. A leitura da ficha técnica da loja (sem IA) não conta e não tem limite.
 */
export const MEASURE_READS_DAILY = { free: 5, paid: 100 } as const;

export function isSpaceKind(value: unknown): value is SpaceKind {
  return typeof value === 'string' && (SPACE_KINDS as readonly string[]).includes(value);
}

export type Dimension = 'width' | 'height' | 'depth';
export const DIMENSIONS: readonly Dimension[] = ['width', 'height', 'depth'];

export const DIMENSION_LABEL: Record<Dimension, string> = { width: 'largura', height: 'altura', depth: 'profundidade' };
export const DIMENSION_SHORT: Record<Dimension, string> = { width: 'L', height: 'A', depth: 'P' };

export interface Dimensions {
  widthCm: number | null;
  heightCm: number | null;
  depthCm: number | null;
}

export interface RoomSpace extends Dimensions {
  id: string;
  categoryId: string;
  kind: SpaceKind;
  name: string;
  sortOrder: number;
}

/** Espaço sem identidade: o formato para copiar as medidas de um ambiente para outro (ou de um enxoval para outro). */
export interface PortableSpace extends Dimensions {
  kind: SpaceKind;
  name: string;
}

export interface RoomSpacesExport {
  version: 1;
  spaces: PortableSpace[];
}

/** De onde vieram as medidas do item: digitadas, lidas da ficha da loja ou lidas pelo Claude no texto da página. */
export const MEASUREMENT_SOURCES = ['manual', 'loja', 'ia'] as const;
export type MeasurementSource = (typeof MEASUREMENT_SOURCES)[number];

export interface ItemMeasurement extends Dimensions {
  itemId: string;
  /** Onde o item vai ficar: um espaço do mesmo ambiente. */
  spaceId: string | null;
  source: MeasurementSource;
}

export interface FitData {
  spaces: RoomSpace[];
  measurements: ItemMeasurement[];
}

/** Medidas lidas de um link. `sourceText` é a frase da página de onde saíram (para a pessoa conferir). */
export interface MeasureReading {
  dimensions: Dimensions | null;
  source: 'loja' | 'ia' | null;
  sourceText: string | null;
  /** Por que não veio nada: não achou, limite do dia, leitura indisponível (sem chave) ou link que não abriu. */
  reason?: 'not_found' | 'limit' | 'unavailable' | 'unreadable';
  /** Leituras com IA que ainda restam hoje no plano gratuito; `null` nos planos pagos. */
  remainingToday?: number | null;
}

export const dimensionKey = (dimension: Dimension) => `${dimension}Cm` as const;

export function hasAnyDimension(dimensions: Partial<Dimensions> | null | undefined) {
  return Boolean(dimensions && DIMENSIONS.some(dimension => typeof dimensions[dimensionKey(dimension)] === 'number'));
}

// ---------------------------------------------------------------------------------------------
// Leitura de medidas digitadas: "1,80 m", "180cm", "1800 mm", "60,5"
// ---------------------------------------------------------------------------------------------

export function roundCm(value: number) {
  return Math.round(value * 10) / 10;
}

export function isValidCm(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_CM && value <= MAX_CM && roundCm(value) === value;
}

/** "1.234,5" ou "1,80" ou "1.80" viram número. Ponto seguido de três dígitos é separador de milhar. */
export function parseDecimal(text: string): number | null {
  let clean = text.trim().replace(/\s+/g, '');
  if (!clean) return null;
  if (clean.includes(',')) clean = clean.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(clean)) clean = clean.replace(/\./g, '');
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  const value = Number(clean);
  return Number.isFinite(value) ? value : null;
}

const UNIT_FACTOR: Record<string, number> = { mm: 0.1, cm: 1, m: 100 };

export type LengthParse = { ok: true; value: number | null } | { ok: false; error: string };

/**
 * Lê um comprimento digitado e devolve em centímetros (uma casa). Sem unidade vale cm, com uma exceção: número com
 * vírgula abaixo de 10 ("1,80", "2,5") é lido como metros, porque ninguém mede um nicho de 1,8 cm. O campo mostra o
 * valor convertido ao sair dele, então a pessoa vê a interpretação.
 */
export function parseLengthCm(input: string | number | null | undefined): LengthParse {
  if (input === null || input === undefined) return { ok: true, value: null };
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { ok: false, error: 'Medida inválida.' };
    return checkRange(roundCm(input));
  }
  const text = input.trim().toLowerCase().replace(/metros?$/, 'm').replace(/cent[ií]metros?$/, 'cm').replace(/mil[ií]metros?$/, 'mm');
  if (!text) return { ok: true, value: null };
  const match = text.match(/^([\d.,\s]+?)\s*(mm|cm|m)?\.?$/);
  if (!match) return { ok: false, error: 'Use só números, em centímetros. Ex.: 180 ou 1,80 m.' };
  const number = parseDecimal(match[1]);
  if (number === null) return { ok: false, error: 'Use só números, em centímetros. Ex.: 180 ou 1,80 m.' };
  let unit = match[2];
  if (!unit) unit = /[.,]/.test(match[1]) && number < 10 && !/^\d{1,3}\.\d{3}$/.test(match[1].trim()) ? 'm' : 'cm';
  return checkRange(roundCm(number * UNIT_FACTOR[unit]));
}

function checkRange(value: number): LengthParse {
  if (value < MIN_CM || value > MAX_CM) return { ok: false, error: `A medida vai de ${MIN_CM} a ${MAX_CM} cm.` };
  return { ok: true, value };
}

/** "60", "60,5" (sem unidade): para o valor dentro do campo. */
export function cmNumberText(value: number | null | undefined) {
  if (value === null || value === undefined) return '';
  return String(roundCm(value)).replace('.', ',');
}

/** "60 cm", "60,5 cm". */
export function formatCm(value: number) {
  return `${cmNumberText(value)} cm`;
}

/** "60 × 170 × 65 cm" (L × A × P), com "?" no que falta. */
export function formatDimensions(dimensions: Partial<Dimensions>) {
  const parts = DIMENSIONS.map(dimension => {
    const value = dimensions[dimensionKey(dimension)];
    return typeof value === 'number' ? cmNumberText(value) : '?';
  });
  return `${parts.join(' × ')} cm`;
}

// ---------------------------------------------------------------------------------------------
// Respiro: itens que precisam de folga além do próprio tamanho
// ---------------------------------------------------------------------------------------------

/**
 * Folga mínima recomendada por tipo de item, achada por palavra-chave no nome. Os números são o total de folga na
 * dimensão (somando os dois lados), em cm. Geladeira e freezer soltam calor pelas laterais e pelo fundo: com menos de
 * 5 cm sobrando eles cabem, mas o resultado é "justo" e a explicação diz o porquê. Para mudar, edite só esta lista.
 */
export interface ClearanceRule {
  id: string;
  /** Como o item é chamado na explicação ("geladeira pede 5 cm de respiro"). */
  label: string;
  keywords: string[];
  widthCm: number;
  depthCm: number;
  heightCm: number;
}

export const CLEARANCE_RULES: ClearanceRule[] = [
  {
    id: 'refrigeracao',
    label: 'geladeira',
    keywords: ['geladeira', 'refrigerador', 'freezer', 'frigobar', 'adega', 'cervejeira', 'side by side', 'french door'],
    widthCm: 5,
    depthCm: 5,
    heightCm: 0,
  },
];

const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function clearanceFor(name: string | null | undefined, rules: ClearanceRule[] = CLEARANCE_RULES): ClearanceRule | null {
  if (!name) return null;
  const text = plain(name);
  return rules.find(rule => rule.keywords.some(keyword => text.includes(plain(keyword)))) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Cabe ou não cabe
// ---------------------------------------------------------------------------------------------

export type FitVerdict = 'fits' | 'tight' | 'doesnt_fit' | 'unknown';

export interface DimensionCheck {
  dimension: Dimension;
  itemCm: number;
  spaceCm: number;
  /** Espaço menos item: negativo quando falta. */
  gapCm: number;
  /** Folga mínima pedida pelo tipo do item nessa dimensão (0 sem regra). */
  neededGapCm: number;
  status: 'ok' | 'tight' | 'short';
}

export interface FitResult {
  verdict: FitVerdict;
  kind: SpaceKind;
  spaceId: string | null;
  spaceName: string;
  checks: DimensionCheck[];
  /** Medidas que faltam para comparar: do item ou do espaço. */
  missing: { item: Dimension[]; space: Dimension[] };
  /** Frases prontas para a pessoa ("Faltam 3 cm na largura."). */
  messages: string[];
  /** Porta: o item passa deitado ou de lado (girado). */
  rotated?: boolean;
}

type SpaceLike = Dimensions & { kind: SpaceKind; name?: string; id?: string | null };

const VERDICT_WEIGHT: Record<FitVerdict, number> = { fits: 0, unknown: 1, tight: 2, doesnt_fit: 3 };

/** O pior entre vários resultados: "não cabe" vence "justo", que vence "não dá para saber", que vence "cabe". */
export function worstVerdict(verdicts: FitVerdict[]): FitVerdict {
  return verdicts.reduce<FitVerdict>((worst, verdict) => (VERDICT_WEIGHT[verdict] > VERDICT_WEIGHT[worst] ? verdict : worst), 'fits');
}

function valueOf(dimensions: Partial<Dimensions>, dimension: Dimension) {
  const value = dimensions[dimensionKey(dimension)];
  return typeof value === 'number' && value > 0 ? value : null;
}

function cmText(value: number) {
  return formatCm(Math.abs(roundCm(value)));
}

function missingMessages(missing: FitResult['missing'], spaceWord: string) {
  const messages: string[] = [];
  if (missing.item.length) messages.push(`Falta medir ${listDimensions(missing.item)} do item.`);
  if (missing.space.length) messages.push(`Falta medir ${listDimensions(missing.space)} ${spaceWord}.`);
  return messages;
}

function listDimensions(dimensions: Dimension[]) {
  const words = dimensions.map(dimension => `a ${DIMENSION_LABEL[dimension]}`);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} e ${words.at(-1)}` : words[0];
}

/**
 * Item dentro de um nicho (ou vão): cada dimensão do item precisa caber na mesma dimensão do nicho. O que não foi medido
 * não reprova, mas aparece em `missing`. "Justo" quando sobra menos de 2 cm, ou menos que o respiro pedido pelo tipo.
 */
export function fitInNiche(item: Partial<Dimensions>, space: SpaceLike, itemName?: string, rules?: ClearanceRule[]): FitResult {
  const rule = clearanceFor(itemName, rules);
  const checks: DimensionCheck[] = [];
  const missing: FitResult['missing'] = { item: [], space: [] };
  for (const dimension of DIMENSIONS) {
    const itemCm = valueOf(item, dimension);
    const spaceCm = valueOf(space, dimension);
    if (itemCm === null) missing.item.push(dimension);
    if (spaceCm === null) missing.space.push(dimension);
    if (itemCm === null || spaceCm === null) continue;
    const gapCm = roundCm(spaceCm - itemCm);
    const neededGapCm = rule ? rule[dimensionKey(dimension)] : 0;
    const status = gapCm < 0 ? 'short' : gapCm < Math.max(TIGHT_GAP_CM, neededGapCm) ? 'tight' : 'ok';
    checks.push({ dimension, itemCm, spaceCm, gapCm, neededGapCm, status });
  }
  const messages: string[] = [];
  for (const check of checks) {
    const label = DIMENSION_LABEL[check.dimension];
    if (check.status === 'short') messages.push(`Faltam ${cmText(check.gapCm)} na ${label}.`);
    else if (check.status === 'tight' && check.neededGapCm > TIGHT_GAP_CM && check.gapCm < check.neededGapCm && rule)
      messages.push(`Sobra${check.gapCm === 1 ? '' : 'm'} ${cmText(check.gapCm)} na ${label}; ${rule.label} pede ${formatCm(check.neededGapCm)} de respiro.`);
    else if (check.status === 'tight') messages.push(`Fica justo na ${label}: sobra${check.gapCm === 1 ? '' : 'm'} ${cmText(check.gapCm)}.`);
  }
  const verdict: FitVerdict = checks.some(check => check.status === 'short')
    ? 'doesnt_fit'
    : checks.some(check => check.status === 'tight')
      ? 'tight'
      : checks.length === 0
        ? 'unknown'
        : 'fits';
  if (verdict === 'fits') messages.push('Cabe com folga nas medidas anotadas.');
  messages.push(...missingMessages(missing, 'do espaço'));
  return { verdict, kind: space.kind, spaceId: space.id ?? null, spaceName: space.name ?? '', checks, missing, messages };
}

/**
 * Item passando por uma porta: dá para girar, então basta que as duas menores medidas do item caibam na largura e na
 * altura da porta, em qualquer ordem. Com só duas medidas do item, se essas duas passam, as duas menores também passam.
 */
export function fitThroughDoor(item: Partial<Dimensions>, door: SpaceLike): FitResult {
  const known = DIMENSIONS.map(dimension => valueOf(item, dimension)).filter((value): value is number => value !== null).sort((a, b) => a - b);
  const doorWidth = valueOf(door, 'width');
  const doorHeight = valueOf(door, 'height');
  const missing: FitResult['missing'] = {
    item: DIMENSIONS.filter(dimension => valueOf(item, dimension) === null),
    space: (['width', 'height'] as Dimension[]).filter(dimension => valueOf(door, dimension) === null),
  };
  const base = { kind: door.kind, spaceId: door.id ?? null, spaceName: door.name ?? '', checks: [] as DimensionCheck[], missing };
  if (known.length < 2 || doorWidth === null || doorHeight === null) {
    return { ...base, verdict: 'unknown', messages: missingMessages(missing, 'da porta') };
  }
  // Com três medidas, as duas menores; com duas, as próprias (se elas passam, as duas menores também passam).
  const [small, large] = known;
  const narrow = Math.min(doorWidth, doorHeight);
  const wide = Math.max(doorWidth, doorHeight);
  const gapNarrow = roundCm(narrow - small);
  const gapWide = roundCm(wide - large);
  // Largura e altura da porta comparadas com as duas menores medidas do item (a maior das duas vai na altura).
  const checks: DimensionCheck[] = [
    { dimension: narrow === doorWidth ? 'width' : 'height', itemCm: small, spaceCm: narrow, gapCm: gapNarrow, neededGapCm: 0, status: gapNarrow < 0 ? 'short' : gapNarrow < TIGHT_GAP_CM ? 'tight' : 'ok' },
    { dimension: narrow === doorWidth ? 'height' : 'width', itemCm: large, spaceCm: wide, gapCm: gapWide, neededGapCm: 0, status: gapWide < 0 ? 'short' : gapWide < TIGHT_GAP_CM ? 'tight' : 'ok' },
  ];
  const itemWidth = valueOf(item, 'width');
  const itemHeight = valueOf(item, 'height');
  const upright = itemWidth !== null && itemHeight !== null && itemWidth <= doorWidth && itemHeight <= doorHeight;
  const verdict: FitVerdict = checks.some(check => check.status === 'short') ? 'doesnt_fit' : checks.some(check => check.status === 'tight') ? 'tight' : 'fits';
  const messages: string[] = [];
  if (verdict === 'doesnt_fit') {
    messages.push(`Não passa pela porta, nem girando: precisa de ${formatCm(small)} × ${formatCm(large)} e a porta tem ${formatCm(doorWidth)} × ${formatCm(doorHeight)}.`);
  } else if (verdict === 'tight') {
    messages.push(`Passa justo pela porta: sobra menos de ${formatCm(TIGHT_GAP_CM)}.`);
  } else {
    messages.push(upright ? 'Passa pela porta em pé.' : 'Passa pela porta de lado ou deitado.');
  }
  return { ...base, verdict, checks, messages, rotated: !upright };
}

/**
 * Item no cômodo: só avisa quando alguma medida passa do cômodo. O item pode girar no chão (largura e profundidade
 * trocam), mas a altura é a altura.
 */
export function fitInRoom(item: Partial<Dimensions>, room: SpaceLike): FitResult {
  const width = valueOf(item, 'width');
  const depth = valueOf(item, 'depth');
  const height = valueOf(item, 'height');
  const roomWidth = valueOf(room, 'width');
  const roomDepth = valueOf(room, 'depth');
  const roomHeight = valueOf(room, 'height');
  const missing: FitResult['missing'] = {
    item: DIMENSIONS.filter(dimension => valueOf(item, dimension) === null),
    space: DIMENSIONS.filter(dimension => valueOf(room, dimension) === null),
  };
  const checks: DimensionCheck[] = [];
  const messages: string[] = [];
  if (height !== null && roomHeight !== null) {
    const gapCm = roundCm(roomHeight - height);
    checks.push({ dimension: 'height', itemCm: height, spaceCm: roomHeight, gapCm, neededGapCm: 0, status: gapCm < 0 ? 'short' : 'ok' });
    if (gapCm < 0) messages.push(`É ${cmText(gapCm)} mais alto que o pé-direito do cômodo.`);
  }
  const floorItem = [width, depth].filter((value): value is number => value !== null).sort((a, b) => b - a);
  const floorRoom = [roomWidth, roomDepth].filter((value): value is number => value !== null).sort((a, b) => b - a);
  if (floorItem.length && floorRoom.length) {
    // Maior com maior e menor com menor é o melhor jeito de girar no chão.
    const pairs = Math.min(floorItem.length, floorRoom.length);
    for (let index = 0; index < pairs; index += 1) {
      const gapCm = roundCm(floorRoom[index] - floorItem[index]);
      const dimension: Dimension = floorRoom[index] === roomWidth ? 'width' : 'depth';
      checks.push({ dimension, itemCm: floorItem[index], spaceCm: floorRoom[index], gapCm, neededGapCm: 0, status: gapCm < 0 ? 'short' : 'ok' });
      if (gapCm < 0) messages.push(`Passa ${cmText(gapCm)} da ${DIMENSION_LABEL[dimension]} do cômodo.`);
    }
  }
  const verdict: FitVerdict = checks.some(check => check.status === 'short') ? 'doesnt_fit' : checks.length ? 'fits' : 'unknown';
  if (verdict === 'fits') messages.push('Cabe no cômodo.');
  return { verdict, kind: room.kind, spaceId: room.id ?? null, spaceName: room.name ?? '', checks, missing, messages };
}

/** Escolhe a regra pelo tipo do espaço. */
export function fitInSpace(item: Partial<Dimensions>, space: SpaceLike, itemName?: string, rules?: ClearanceRule[]): FitResult {
  if (space.kind === 'porta') return fitThroughDoor(item, space);
  if (space.kind === 'comodo') return fitInRoom(item, space);
  return fitInNiche(item, space, itemName, rules);
}

export interface ItemFitAssessment {
  /** O pior resultado entre o lugar do item e as portas do ambiente. */
  verdict: FitVerdict;
  /** Onde vai ficar (nicho escolhido) ou o cômodo, quando medido. */
  place: FitResult | null;
  doors: FitResult[];
}

/**
 * Avalia um item contra os espaços do ambiente dele: o lugar escolhido (ou o cômodo inteiro) e todas as portas.
 * O resultado só avisa; nunca impede salvar.
 */
export function assessItemFit(
  item: { name?: string; dimensions: Partial<Dimensions> | null | undefined; spaceId?: string | null },
  spaces: RoomSpace[],
  rules?: ClearanceRule[],
): ItemFitAssessment | null {
  if (!item.dimensions || !hasAnyDimension(item.dimensions)) return null;
  const dimensions = item.dimensions;
  const chosen = item.spaceId ? spaces.find(space => space.id === item.spaceId && space.kind !== 'porta') ?? null : null;
  const room = spaces.find(space => space.kind === 'comodo') ?? null;
  const target = chosen ?? room;
  const place = target ? fitInSpace(dimensions, target, item.name, rules) : null;
  const doors = spaces.filter(space => space.kind === 'porta').map(door => fitThroughDoor(dimensions, door));
  const results = [place, ...doors].filter((result): result is FitResult => result !== null);
  if (!results.length) return null;
  // "Não dá para saber" de uma porta sem medida não deve esconder um "cabe" do nicho; vale o pior resultado conhecido.
  const known = results.filter(result => result.verdict !== 'unknown').map(result => result.verdict);
  const verdict = known.length ? worstVerdict(known) : 'unknown';
  return { verdict, place, doors };
}

// ---------------------------------------------------------------------------------------------
// Medidas escritas em texto de loja: "60 x 170 x 65 cm", "Largura: 60 cm", "Altura 1,70 m"
// ---------------------------------------------------------------------------------------------

const NUMBER = String.raw`\d+(?:[.,]\d+)?`;
const UNIT = String.raw`(?:mm|cm|m)\b`;
const DIMENSION_WORDS: Record<Dimension, RegExp> = {
  width: /^(largura|larg\.?|l|comprimento|frente|width|w)$/i,
  height: /^(altura|alt\.?|a|h|height)$/i,
  depth: /^(profundidade|prof\.?|p|d|depth)$/i,
};

/** Rótulos de medidas da embalagem ou de peças avulsas: não são o tamanho do produto. */
export const PACKAGE_WORDS = /embalagem|caixa|pacote|packag|box|porta aberta|com a porta|interna|internas|interior|abertura|gaveta|prateleira|cuba|assento|encosto|bra[çc]o/i;

function toCm(value: string, unit: string | undefined, fallbackUnit: 'mm' | 'cm' | 'm' = 'cm') {
  const number = parseDecimal(value);
  if (number === null) return null;
  const cm = roundCm(number * UNIT_FACTOR[(unit ?? fallbackUnit).toLowerCase()]);
  return cm >= MIN_CM && cm <= MAX_CM ? cm : null;
}

/** Ordem de "a x b x c" pelo cabeçalho ("LxAxP", "A x L x P"); sem cabeçalho, o padrão das lojas brasileiras: L x A x P. */
function orderFromHeader(header: string | undefined): Dimension[] {
  const letters = (header ?? '').toUpperCase().replace(/[^LAPHWD]/g, '');
  const map: Record<string, Dimension> = { L: 'width', W: 'width', A: 'height', H: 'height', P: 'depth', D: 'depth' };
  const order = [...letters].map(letter => map[letter]).filter(Boolean);
  return order.length === 3 && new Set(order).size === 3 ? order : ['width', 'height', 'depth'];
}

/**
 * Acha as medidas do produto num texto. Devolve as medidas e a frase de onde vieram, ou `null`. Ignora trechos que
 * falam da embalagem. Exportada para teste e para a leitura de páginas.
 */
export function parseDimensionsText(text: string): { dimensions: Dimensions; sourceText: string } | null {
  const flat = text.replace(/\s+/g, ' ');
  // 1. Triplo: "60 x 170 x 65 cm", "60cm x 170cm x 65cm", "(LxAxP) 60 x 170 x 65".
  const triple = new RegExp(
    String.raw`(?:\(?\s*([LAPHWD]\s*[xX×]\s*[LAPHWD]\s*[xX×]\s*[LAPHWD])\s*\)?\s*[:\-]?\s*)?(${NUMBER})\s*(${UNIT})?\s*[xX×]\s*(${NUMBER})\s*(${UNIT})?\s*[xX×]\s*(${NUMBER})\s*(${UNIT})`,
    'g',
  );
  for (const match of flat.matchAll(triple)) {
    const start = match.index ?? 0;
    const before = flat.slice(Math.max(0, start - 50), start);
    if (PACKAGE_WORDS.test(before.split(/[.;|]/).at(-1) ?? '')) continue;
    const unit = match[7];
    const values = [toCm(match[2], match[3] ?? unit), toCm(match[4], match[5] ?? unit), toCm(match[6], unit)];
    if (values.some(value => value === null)) continue;
    const order = orderFromHeader(match[1] ?? before.match(/\(?\s*([LAPHWD]\s*[xX×]\s*[LAPHWD]\s*[xX×]\s*[LAPHWD])\s*\)?[^\d]*$/i)?.[1]);
    const dimensions: Dimensions = { widthCm: null, heightCm: null, depthCm: null };
    order.forEach((dimension, index) => { dimensions[dimensionKey(dimension)] = values[index]; });
    return { dimensions, sourceText: sentenceAround(flat, start, start + match[0].length) };
  }
  // 2. Rotuladas: "Largura: 60 cm", "Altura (cm): 170", "Profundidade 0,65 m".
  const labeled = new RegExp(String.raw`([A-Za-zÀ-ú.]+)(\s*(?:do produto|total|\(?(?:mm|cm|m)\)?))?\s*[:\-]?\s*(${NUMBER})\s*(${UNIT})?`, 'gi');
  const found: Dimensions = { widthCm: null, heightCm: null, depthCm: null };
  let first = -1;
  let last = -1;
  for (const match of flat.matchAll(labeled)) {
    const word = match[1].replace(/\.$/, '');
    const dimension = DIMENSIONS.find(candidate => DIMENSION_WORDS[candidate].test(word) || DIMENSION_WORDS[candidate].test(`${word}.`));
    if (!dimension || word.length < 4) continue;
    const start = match.index ?? 0;
    const context = flat.slice(Math.max(0, start - 30), start + match[0].length);
    if (PACKAGE_WORDS.test(context)) continue;
    const headerUnit = match[2]?.match(/mm|cm|m/i)?.[0];
    const value = toCm(match[3], match[4] ?? headerUnit, 'cm');
    if (value === null || found[dimensionKey(dimension)] !== null) continue;
    found[dimensionKey(dimension)] = value;
    if (first < 0) first = start;
    last = start + match[0].length;
  }
  if (hasAnyDimension(found)) return { dimensions: found, sourceText: sentenceAround(flat, first, last) };
  return null;
}

function sentenceAround(text: string, start: number, end: number) {
  const from = Math.max(0, start - 40);
  const to = Math.min(text.length, end + 10);
  return `${from > 0 ? '…' : ''}${text.slice(from, to).trim()}${to < text.length ? '…' : ''}`.slice(0, 200);
}

/** Medidas que vieram de fora (loja, IA, outro enxoval): só ficam as válidas. */
export function sanitizeDimensions(value: unknown): Dimensions | null {
  if (!value || typeof value !== 'object') return null;
  const source = value as Record<string, unknown>;
  const read = (key: string) => {
    const raw = source[key];
    const parsed = typeof raw === 'number' || typeof raw === 'string' ? parseLengthCm(raw) : null;
    return parsed && parsed.ok ? parsed.value : null;
  };
  const dimensions: Dimensions = { widthCm: read('widthCm'), heightCm: read('heightCm'), depthCm: read('depthCm') };
  return hasAnyDimension(dimensions) ? dimensions : null;
}
