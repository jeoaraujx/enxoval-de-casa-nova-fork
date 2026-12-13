import { foldText, normalizeText } from "../catalog/normalize";
import { categoryForRoom, ROOM_CATEGORY_NAME } from "../catalog/rooms";
import { MAX_ENVIRONMENT_NAME_LENGTH, MAX_ITEM_NAME_LENGTH } from "../data";
import { DEFAULT_ITEM_QUANTITY, isValidQuantity } from "../itemQuantity";
import { DEFAULT_ITEM_STATUS, type ItemStatus } from "../itemStatus";
import type { RoomKey } from "../onboarding/types";
import { roomOfCategory } from "../planning/purchasePlan";
import type { CatalogNameMatch } from "../types";
import { parseMoneyToCents } from "./importItems";

/**
 * "Cole a lista que você já tem": texto livre (ChatGPT, bloco de notas, WhatsApp) vira itens e cômodos.
 *
 * Tudo aqui é determinístico e sem rede. Uma linha por item; títulos de cômodo ("Cozinha:", "## Quarto", "QUARTO",
 * "Banheiro -") valem para as linhas seguintes. Quantidade, preço e "comprado" saem do texto; o que sobra vira o nome.
 * Quem decide o cômodo de uma linha sem título é o catálogo (como na importação de planilha), no diálogo.
 */

export const PASTE_LIMITS = {
  /** Texto colado além disso é cortado (uma lista de 200 itens tem bem menos que isso). */
  maxChars: 20_000,
  /** Linha mais longa que isso não é item: é um parágrafo. */
  maxLineLength: 120,
  /** Itens por colagem: o app cria um por vez, como na planilha. */
  maxItems: 200,
  /** Frase com mais palavras que isso é explicação, não item. */
  maxWords: 14,
  /** Observação que vai para a descrição do item. */
  maxNoteLength: 500,
};

export interface PastedItem {
  /** Linha no texto colado (a primeira é 1). */
  line: number;
  name: string;
  /** Título de cômodo em vigor (ou a coluna de cômodo de uma tabela); null quando a lista não disse. */
  room: string | null;
  quantity: number;
  priceCents: number | null;
  status: ItemStatus;
  /** Sobra do texto: explicação depois de "Item:" ou o nome inteiro quando ele passa do tamanho do app. */
  note: string;
}

/** long: linha longa demais · text: frase, não item · no-letters: sem letras · duplicate: repetido · limit: passou do máximo. */
export type PasteSkipReason = "long" | "text" | "no-letters" | "duplicate" | "limit";

export interface PasteListResult {
  items: PastedItem[];
  /** Títulos de cômodo encontrados, na ordem e sem repetir. */
  rooms: string[];
  skipped: { line: number; reason: PasteSkipReason }[];
  /** O texto passou do tamanho máximo e o fim foi ignorado. */
  truncated: boolean;
}

// ───────────────────────────── vocabulário ─────────────────────────────

/** Começos de nome de cômodo (texto sem acento). Também valem grupos comuns em listas: "Cama, mesa e banho", "Limpeza". */
const ROOM_START =
  /^(cozinha|copa|quartos?|suite|banheiros?|lavabo|sala|salas|living|lavanderia|area de servico|area externa|area gourmet|area de lazer|varanda|sacada|quintal|jardim|garagem|escritorio|home office|closet|corredor|hall|entrada|despensa|churrasqueira|eletro|eletros|eletrodomesticos|eletroportateis|cama mesa e banho|cama mesa banho|cama e banho|limpeza|produtos de limpeza|decoracao|utensilios|moveis|organizacao|ferramentas|enxoval de cama|roupa de cama|roupas de cama|enxoval de banho)\b/;

/** Títulos que agrupam, mas não são cômodo ("Essenciais", "Lista de compras"): não trocam o cômodo em vigor. */
const GENERIC_HEADING =
  /^(lista( .*)?|(minha|nossa|a) lista( .*)?|enxoval( .*)?|casa nova|meu enxoval( .*)?|nosso enxoval( .*)?|itens|itens (essenciais|basicos|importantes|opcionais|extras)|compras|essenciais|essencial|basicos?|basico|opcionais?|extras?|prioridades?|prioridade (alta|media|baixa)|urgente|depois|mais tarde|primeiro mes|primeira semana|para comprar|a comprar|comprar|ja temos|ja tenho|outros?|diversos|geral|observacoes|obs|dicas?|resumo|total|subtotal|orcamento|orcamento total|valor total|custo total|soma)$/;

/** Linhas de conversa do ChatGPT ou do WhatsApp que não são item. */
const CHATTER = /^(claro|aqui esta|aqui vai|segue|seguem|espero|obs|observacao|dica|nota|lembre|lembrando|se quiser|posso|quer que|bom dia|boa tarde|boa noite|oi|ola|valeu|obrigad|total|subtotal|orcamento|soma)\b/;

const NUMBER_WORDS: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, "meia duzia": 6, "uma duzia": 12, duzia: 12,
};

/** "2 jogos de toalha" vira "Jogo de toalha" com quantidade 2. */
const CONTAINERS: Record<string, string> = {
  jogo: "Jogo", jogos: "Jogo", par: "Par", pares: "Par", kit: "Kit", kits: "Kit", conjunto: "Conjunto",
  conjuntos: "Conjunto", caixa: "Caixa", caixas: "Caixa", pacote: "Pacote", pacotes: "Pacote", rolo: "Rolo",
  rolos: "Rolo", pote: "Pote", potes: "Pote",
};

const UNIT_AFTER_NUMBER = /^(litros?|l|ml|kg|g|cm|mm|m|metros?|lugares|portas|bocas|polegadas|pol|w|v|watts?|volts?|fios|em\b)/i;
/** Depois de " - ", número até este é quantidade; acima, é preço. */
const SEPARATOR_QUANTITY_MAX = 30;
const QUANTITY_UNIT = "(?:un\\.?|unid\\.?|unidades?|und\\.?)";

// ───────────────────────────── utilidades ─────────────────────────────

const LETTER = /\p{L}/u;
/** Vírgula seguida de número é decimal ("1.299,90"), não separa itens. */
const LIST_SPLIT = /;|,(?!\d)/;
const EMOJI = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}️‍⃣]/gu;
const KEYCAP = /[0-9#*]️?⃣/g;

function collapse(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

/** Primeira letra maiúscula; texto todo em maiúsculas vira minúsculas antes ("QUARTO" → "Quarto"). */
function capitalize(value: string) {
  const letters = value.replace(/[^\p{L}]/gu, "");
  const base = letters.length > 3 && letters === letters.toLocaleUpperCase("pt-BR") ? value.toLocaleLowerCase("pt-BR") : value;
  return base.charAt(0).toLocaleUpperCase("pt-BR") + base.slice(1);
}

/** Tira o que não é texto: emojis, marcação de negrito/itálico, aspas e sobras de pontuação nas pontas. */
function tidy(value: string) {
  return collapse(
    value
      .replace(KEYCAP, " ")
      .replace(EMOJI, " ")
      .replace(/\*\*|__|`/g, "")
      .replace(/(^|\s)[*_]+|[*_]+(?=\s|$)/g, "$1")
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, ""),
  )
    .replace(/^[\s\-–—:;,.=|>]+/, "")
    .replace(/[\s\-–—:;,=|(\[~≈]+$/, "")
    .replace(/\(\s*\)/g, "")
    .trim();
}

function wordCount(value: string) {
  return value.split(/\s+/).filter(Boolean).length;
}

/** Tira o marcador de lista do começo: -, *, •, 1., 1), a), caixas de seleção e afins. */
function stripBullet(value: string) {
  let text = value;
  for (let i = 0; i < 3; i++) {
    const next = text
      .replace(/^(?:[-*•·+–—>▪▫◦○●■□→➔➜►▶✦✧❖◆◇]|\d{1,3}\s*[.)\]º°]|\d{1,3}\s+[-–—]\s|[a-zA-Z][)]\s)\s*/, "")
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
}

/** "Para a cozinha" e "Itens do quarto" viram "cozinha" e "quarto" na hora de reconhecer o cômodo. */
function roomCore(heading: string) {
  return normalizeText(heading).replace(/^(itens|coisas|lista|compras)\s+(de|da|do|das|dos|para|pra|p)\s+(a\s+|o\s+)?/, "").replace(/^(para|pra|p)\s+(a\s+|o\s+)?/, "").replace(/^(a|o|meu|minha|nosso|nossa)\s+/, "");
}

/** O texto é o nome de um cômodo (ou grupo comum de lista)? */
export function isRoomHeading(text: string) {
  const core = roomCore(text);
  return Boolean(core) && wordCount(core) <= 5 && ROOM_START.test(core);
}

function isGenericHeading(text: string) {
  return GENERIC_HEADING.test(normalizeText(text));
}

/** Nome do cômodo como vai para o app: sem "Para a", sem pontuação nas pontas, com a primeira letra maiúscula. */
function roomName(heading: string) {
  const cleaned = tidy(heading)
    .replace(/^(itens|coisas|lista|compras)\s+(de|da|do|das|dos|para|pra)\s+(a\s+|o\s+)?/i, "")
    .replace(/^(para|pra)\s+(a\s+|o\s+)?/i, "");
  return capitalize(cleaned).slice(0, MAX_ENVIRONMENT_NAME_LENGTH).trim();
}

// ───────────────────────────── preço, quantidade e situação ─────────────────────────────

function moneyCents(number: string, thousand?: string) {
  const parsed = parseMoneyToCents(number.replace(/[.,]$/, ""));
  if (!parsed.ok || parsed.cents === null) return null;
  const cents = thousand ? parsed.cents * 1000 : parsed.cents;
  return cents > 0 && cents <= 2_000_000_000 ? cents : null;
}

const NUM = "(\\d[\\d.,]*)";
const THOUSAND = "(?:\\s*(mil|k)\\b)?";
const RANGE_TAIL = new RegExp(`^\\s*(?:a|até|ate|-|–|—|\\/)\\s*(?:R\\$\\s*)?${NUM}${THOUSAND}`, "i");

/** Tira o preço do texto. Faixa ("R$ 100 a 200") vale o maior valor, para o orçamento não ficar curto. */
function extractPrice(text: string): { text: string; priceCents: number | null } {
  const patterns = [
    new RegExp(`(?:R\\$|RS\\b|\\$)\\s*${NUM}${THOUSAND}`, "i"),
    new RegExp(`\\b(?:por|custa|custou|paguei|pago|preço|preco|valor|aprox\\.?|aproximadamente|uns|cerca de|~)\\s*(?:R\\$\\s*)?${NUM}${THOUSAND}(?:\\s*reais)?`, "i"),
    new RegExp(`${NUM}\\s*(?:(mil)\\s*reais|(mil|k)\\b|reais\\b)`, "i"),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) continue;
    const thousand = match.slice(2).find(Boolean);
    let cents = moneyCents(match[1], thousand);
    if (cents === null) continue;
    let end = match.index + match[0].length;
    const range = RANGE_TAIL.exec(text.slice(end));
    if (range) {
      const upper = moneyCents(range[1], range[2] ?? thousand);
      if (upper !== null) {
        cents = Math.max(cents, upper);
        end += range[0].length;
      }
    }
    return { text: `${text.slice(0, match.index)} ${text.slice(end)}`, priceCents: cents };
  }
  // Número solto no fim: com centavos, milhar ou 3 dígitos é preço ("Geladeira 1299"); "TV 50" continua no nome.
  const bare = /(^|\s|[-–—:=])\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+,\d{1,2}|\d{3,7})\s*$/.exec(text);
  if (bare && LETTER.test(text.slice(0, bare.index))) {
    const cents = moneyCents(bare[2]);
    if (cents !== null) return { text: text.slice(0, bare.index + bare[1].length), priceCents: cents };
  }
  // "Panela - 89": depois de um separador, número acima do teto de quantidade é preço.
  const separated = /\s[-–—:=]\s*(\d{2})\s*$/.exec(text);
  if (separated && Number(separated[1]) > SEPARATOR_QUANTITY_MAX && LETTER.test(text.slice(0, separated.index)))
    return { text: text.slice(0, separated.index), priceCents: Number(separated[1]) * 100 };
  return { text, priceCents: null };
}

function quantityOf(value: string) {
  const folded = normalizeText(value);
  const number = /^\d+$/.test(folded) ? Number(folded) : NUMBER_WORDS[folded];
  return isValidQuantity(number) ? number : null;
}

const NUMBER_WORD = "(\\d{1,3}|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|meia d[uú]zia|uma d[uú]zia)";

/** Tira a quantidade do começo ou do fim: "2x", "x2", "2 un", "(2)", "2 jogos de", "- 4". */
function extractQuantity(text: string): { text: string; quantity: number | null } {
  // "2 jogos de toalha" → "Jogo de toalha" ×2.
  const container = new RegExp(`^${NUMBER_WORD}\\s+(${Object.keys(CONTAINERS).join("|")})\\b\\s*`, "i").exec(text);
  if (container) {
    const quantity = quantityOf(container[1]);
    if (quantity !== null) {
      const rest = text.slice(container[0].length);
      return { text: `${CONTAINERS[container[2].toLowerCase()]} ${rest}`, quantity };
    }
  }
  const leading = [
    new RegExp(`^${NUMBER_WORD}\\s*(?:x|×)\\s*`, "i"),
    /^(?:x|×)\s?(\d{1,3})\s+/i,
    new RegExp(`^(\\d{1,3})\\s*${QUANTITY_UNIT}\\s+(?:de\\s+)?`, "i"),
    new RegExp(`^${NUMBER_WORD}\\s+(?=\\p{L})`, "iu"),
  ];
  for (const pattern of leading) {
    const match = pattern.exec(text);
    if (!match) continue;
    const rest = text.slice(match[0].length);
    if (UNIT_AFTER_NUMBER.test(rest) && !/[x×]/i.test(match[0])) continue;
    const quantity = quantityOf(match[1]);
    // "meia dúzia de copos": o "de" fica com a quantidade.
    if (quantity !== null && LETTER.test(rest)) return { text: /d[uú]zia/i.test(match[1]) ? rest.replace(/^de\s+/i, "") : rest, quantity };
  }
  const trailing = [
    /\s*(?:[-–—:,]\s*)?(?:x|×)\s?(\d{1,3})\s*$/i,
    /\s+(\d{1,3})\s?(?:x|×)\s*$/i,
    new RegExp(`\\s*\\(\\s*(?:x\\s?)?(\\d{1,3})\\s*(?:${QUANTITY_UNIT})?\\s*\\)\\s*$`, "i"),
    new RegExp(`\\s*(?:[-–—:,]\\s*)?(\\d{1,3})\\s*${QUANTITY_UNIT}\\s*$`, "i"),
    /\s+[-–—:=]\s*(\d{1,2})\s*$/,
  ];
  for (const [index, pattern] of trailing.entries()) {
    const match = pattern.exec(text);
    if (!match) continue;
    // "Pano de chão - 6" é quantidade; "Panela - 89" é preço (fica para extractPrice).
    if (index === trailing.length - 1 && Number(match[1]) > SEPARATOR_QUANTITY_MAX) continue;
    const quantity = quantityOf(match[1]);
    const rest = text.slice(0, match.index);
    if (quantity !== null && LETTER.test(rest)) return { text: rest, quantity };
  }
  return { text, quantity: null };
}

const BOUGHT_MARK = /[✅✔☑✓]|\[\s*[xX✓✔]\s*\]/;
const OPEN_MARK = /\[\s*\]|[☐⬜🔲]/gu;
const STATUS_WORDS: [RegExp, ItemStatus][] = [
  [/(?:^|[\s\-–—:(,])(?:j[aá]\s+)?(?:comprad[oa]s?|comprei|compramos|ok\s+comprado)\s*\)?\s*[.!]*\s*$/i, "bought"],
  [/(?:^|[\s\-–—:(,])(?:j[aá]\s+)?(?:temos|tenho|possuo|possuimos)\s*\)?\s*[.!]*\s*$/i, "owned"],
  [/(?:^|[\s\-–—:(,])(?:ganhei|ganhamos|ganhou|presente)\s*\)?\s*[.!]*\s*$/i, "received"],
];

/** Tira as marcas de situação: [x], ✅, riscado (~texto~) e "comprado" no fim viram "Comprado". */
function extractStatus(text: string): { text: string; status: ItemStatus } {
  let status: ItemStatus = DEFAULT_ITEM_STATUS;
  let rest = text;
  if (BOUGHT_MARK.test(rest)) {
    status = "bought";
    rest = rest.replace(/\[\s*[xX✓✔]\s*\]/g, " ").replace(/[✅✔☑✓]/g, " ");
  }
  rest = rest.replace(OPEN_MARK, " ");
  // Riscado no WhatsApp (~texto~) ou no Markdown (~~texto~~): já foi resolvido.
  const strike = /^\s*(?:[-*•]\s*)?~~?(.+?)~~?\s*$/.exec(rest);
  if (strike) {
    status = "bought";
    rest = strike[1];
  }
  for (const [pattern, found] of STATUS_WORDS) {
    const match = pattern.exec(rest);
    if (match && LETTER.test(rest.slice(0, match.index))) {
      status = found;
      rest = rest.slice(0, match.index);
      break;
    }
  }
  return { text: rest, status };
}

// ───────────────────────────── linha → item ─────────────────────────────

/** Nome no tamanho do app, cortado numa palavra inteira. O texto inteiro vai para a observação. */
function fitName(name: string): { name: string; overflow: boolean } {
  if (name.length <= MAX_ITEM_NAME_LENGTH) return { name, overflow: false };
  const cut = name.slice(0, MAX_ITEM_NAME_LENGTH + 1);
  const space = cut.lastIndexOf(" ");
  const short = (space >= 12 ? cut.slice(0, space) : cut.slice(0, MAX_ITEM_NAME_LENGTH)).replace(/[\s,;:(\-–—]+$/, "");
  return { name: short, overflow: true };
}

type ParsedLine =
  | { kind: "item"; name: string; quantity: number; priceCents: number | null; status: ItemStatus; note: string }
  | { kind: "skip"; reason: PasteSkipReason };

function parseItemText(input: string, status: ItemStatus, noteIn = ""): ParsedLine {
  let note = noteIn;
  let text = input;
  // Explicação depois de " - " no estilo do ChatGPT ("Liquidificador – para sucos e vitaminas").
  const dash = /^(.{3,}?)\s+[–—]\s+(.{8,})$/.exec(text);
  if (dash && !/\d/.test(dash[2]) && wordCount(dash[2]) >= 2) {
    text = dash[1];
    note = note ? `${dash[2]} · ${note}` : dash[2];
  }
  // Detalhe entre parênteses que não é quantidade nem preço ("(antiaderente)") vai para a observação.
  const price = extractPrice(text);
  const quantity = extractQuantity(price.text);
  let name = tidy(quantity.text);
  const paren = /\s*\(([^()]{3,})\)\s*$/.exec(name);
  if (paren && LETTER.test(paren[1]) && name.slice(0, paren.index).trim().length >= 3) {
    note = note ? `${paren[1]} · ${note}` : paren[1];
    name = tidy(name.slice(0, paren.index));
  }
  name = name.replace(/\s+(?:de|da|do|com|e|para|pra)$/i, "").trim();
  if (!LETTER.test(name)) return { kind: "skip", reason: "no-letters" };
  if (isGenericHeading(name) || CHATTER.test(normalizeText(name))) return { kind: "skip", reason: "text" };
  const full = capitalize(name);
  const fitted = fitName(full);
  if (fitted.overflow) note = note ? `${full} · ${note}` : full;
  return {
    kind: "item",
    name: fitted.name,
    quantity: quantity.quantity ?? DEFAULT_ITEM_QUANTITY,
    priceCents: price.priceCents,
    status,
    note: tidy(note).slice(0, PASTE_LIMITS.maxNoteLength),
  };
}

// ───────────────────────────── tabelas do ChatGPT ─────────────────────────────

type TableColumn = "name" | "room" | "quantity" | "price" | "status" | "note";
const TABLE_HEADERS: Record<string, TableColumn> = {
  item: "name", itens: "name", produto: "name", produtos: "name", nome: "name", "o que": "name", objeto: "name",
  comodo: "room", ambiente: "room", categoria: "room", local: "room", area: "room", setor: "room",
  quantidade: "quantity", qtd: "quantity", qtde: "quantity", quant: "quantity", unidades: "quantity",
  preco: "price", valor: "price", "preco estimado": "price", "valor estimado": "price", custo: "price",
  "custo estimado": "price", "faixa de preco": "price", "preco medio": "price", "valor medio": "price",
  situacao: "status", status: "status", comprado: "status",
  observacao: "note", observacoes: "note", obs: "note", detalhes: "note", descricao: "note", dica: "note", motivo: "note",
};

function tableCells(line: string) {
  return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map((cell) => tidy(cell));
}

// ───────────────────────────── leitura do texto ─────────────────────────────

export function parsePastedList(input: string): PasteListResult {
  const truncated = input.length > PASTE_LIMITS.maxChars;
  const lines = input.slice(0, PASTE_LIMITS.maxChars).split(/\r\n|\n|\r/);
  const items: PastedItem[] = [];
  const rooms: string[] = [];
  const skipped: PasteListResult["skipped"] = [];
  const seen = new Set<string>();
  let room: string | null = null;
  let table: TableColumn[] | null = null;
  // Título só em maiúsculas sem nada embaixo era um item escrito em maiúsculas: decide-se na linha seguinte.
  let pendingCaps: { line: number; text: string; previousRoom: string | null } | null = null;
  const nonEmpty = lines.filter((line) => line.trim()).length;

  const setRoom = (heading: string) => {
    const name = roomName(heading);
    if (!name || !LETTER.test(name)) return;
    room = name;
    if (!rooms.some((known) => foldText(known) === foldText(name))) rooms.push(name);
  };
  const add = (line: number, parsed: ParsedLine, itemRoom = room) => {
    if (parsed.kind === "skip") {
      skipped.push({ line, reason: parsed.reason });
      return;
    }
    const key = `${normalizeText(parsed.name)}|${itemRoom ? foldText(itemRoom) : ""}`;
    if (seen.has(key)) {
      skipped.push({ line, reason: "duplicate" });
      return;
    }
    if (items.length >= PASTE_LIMITS.maxItems) {
      skipped.push({ line, reason: "limit" });
      return;
    }
    seen.add(key);
    items.push({ line, name: parsed.name, room: itemRoom, quantity: parsed.quantity, priceCents: parsed.priceCents, status: parsed.status, note: parsed.note });
  };
  const flushCaps = (nextIsHeading: boolean) => {
    if (!pendingCaps) return;
    const pending = pendingCaps;
    pendingCaps = null;
    if (!nextIsHeading) {
      setRoom(pending.text);
      return;
    }
    // Dois títulos seguidos em maiúsculas: o primeiro era um item.
    room = pending.previousRoom;
    if (rooms.length && foldText(rooms[rooms.length - 1]) === foldText(roomName(pending.text))) rooms.pop();
    add(pending.line, parseItemText(pending.text, DEFAULT_ITEM_STATUS));
  };
  const heading = (text: string, lineNumber: number, caps = false) => {
    if (caps) {
      flushCaps(true);
      pendingCaps = { line: lineNumber, text, previousRoom: room };
      return;
    }
    flushCaps(true);
    if (isRoomHeading(text) || !isGenericHeading(text)) setRoom(text);
  };
  const itemLine = (lineNumber: number, parsed: ParsedLine, itemRoom?: string | null) => {
    flushCaps(false);
    add(lineNumber, parsed, itemRoom === undefined ? room : itemRoom);
  };

  lines.forEach((raw, index) => {
    const lineNumber = index + 1;
    const trimmed = raw.replace(/\t/g, " ").trim();
    if (!trimmed) {
      table = null;
      return;
    }

    // Tabela em Markdown (ChatGPT): a primeira linha diz o que é cada coluna.
    if (/^\|.*\|$/.test(trimmed)) {
      const cells = tableCells(trimmed);
      if (cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, "")) || cell === "")) return;
      if (!table) {
        const columns = cells.map((cell) => TABLE_HEADERS[normalizeText(cell)]);
        if (columns.includes("name")) {
          table = columns as TableColumn[];
          return;
        }
        table = cells.map((_, i) => (i === 0 ? "name" : "note")) as TableColumn[];
      }
      const get = (column: TableColumn) => cells[table!.indexOf(column)] ?? "";
      const name = get("name");
      if (!name) return;
      const statusText = get("status");
      const marked = extractStatus(`${name} ${statusText && /sim|ok|x|comprad|✅|✔/i.test(statusText) ? "✅" : ""}`);
      const priceText = get("price");
      const quantityText = get("quantity");
      const parsed = parseItemText(
        `${quantityText && quantityOf(quantityText.replace(/\D+$/, "")) ? `${quantityOf(quantityText.replace(/\D+$/, ""))}x ` : ""}${marked.text}${priceText ? ` R$ ${priceText.replace(/R\$\s*/i, "")}` : ""}`,
        marked.status,
        get("note"),
      );
      const rowRoom = get("room");
      if (rowRoom && LETTER.test(rowRoom)) setRoom(rowRoom);
      itemLine(lineNumber, parsed, rowRoom && LETTER.test(rowRoom) ? roomName(rowRoom) : room);
      return;
    }
    table = null;

    if (trimmed.length > PASTE_LIMITS.maxLineLength) {
      skipped.push({ line: lineNumber, reason: "long" });
      return;
    }

    // Título em Markdown: "## Quarto", "### Cozinha 🍳".
    const markdown = /^#{1,6}\s*(.+)$/.exec(trimmed);
    if (markdown) {
      const text = tidy(markdown[1].replace(/:\s*$/, ""));
      if (text && LETTER.test(text) && wordCount(text) <= 8) heading(text, lineNumber);
      else skipped.push({ line: lineNumber, reason: "text" });
      return;
    }

    // "*Cozinha*" ou "**Lista da casa nova**" sozinho na linha: título, se for cômodo ou um agrupamento.
    const bold = /^(\*{1,2}|_{1,2})([^*_]{2,60}?)\1\s*:?\s*$/.exec(trimmed);
    if (bold) {
      const text = tidy(bold[2]);
      if (isRoomHeading(text) || isGenericHeading(text) || /:\s*$/.test(trimmed)) {
        heading(text, lineNumber);
        return;
      }
    }

    const marked = extractStatus(trimmed);
    const hadBullet = stripBullet(marked.text) !== marked.text.trim();
    const body = stripBullet(marked.text);
    const plain = tidy(body);
    if (!plain) {
      skipped.push({ line: lineNumber, reason: "no-letters" });
      return;
    }
    if (!LETTER.test(plain)) {
      skipped.push({ line: lineNumber, reason: "no-letters" });
      return;
    }
    const folded = normalizeText(plain);
    if (CHATTER.test(folded) || /\?\s*$/.test(plain) || wordCount(plain) > PASTE_LIMITS.maxWords
      || (/[.!]\s*$/.test(plain) && wordCount(plain) > 7)) {
      skipped.push({ line: lineNumber, reason: "text" });
      return;
    }

    // "Cozinha:" sozinho, ou "Cozinha: panela, pratos, copos".
    const colon = /^([^:]{2,60}?)\s*:\s*(.*)$/.exec(body.replace(/\*\*/g, ""));
    if (colon && !/R\$\s*$/i.test(colon[1])) {
      const left = tidy(colon[1]);
      const right = colon[2].trim();
      if (!right) {
        if (isGenericHeading(left) || isRoomHeading(left) || (!hadBullet && wordCount(left) <= 4)) {
          heading(left, lineNumber);
          return;
        }
        if (!hadBullet) {
          skipped.push({ line: lineNumber, reason: "text" });
          return;
        }
      } else if (isRoomHeading(left) && marked.status === DEFAULT_ITEM_STATUS) {
        heading(left, lineNumber);
        for (const part of right.split(LIST_SPLIT)) {
          if (part.trim()) itemLine(lineNumber, parseItemText(stripBullet(part.trim()), DEFAULT_ITEM_STATUS));
        }
        return;
      } else if (isGenericHeading(left) && /^\s*(R\$|\d)/i.test(right)) {
        skipped.push({ line: lineNumber, reason: "text" });
        return;
      } else if (LETTER.test(left) && wordCount(left) <= 6) {
        // "Geladeira: R$ 2.500", "Toalhas: 4" ou "Liquidificador: para sucos e vitaminas".
        const price = extractPrice(right);
        const quantity = extractQuantity(price.text.trim() ? price.text : "");
        const rest = tidy(quantity.text);
        const extras = `${quantity.quantity ? ` x${quantity.quantity}` : ""}${price.priceCents !== null ? ` R$ ${(price.priceCents / 100).toFixed(2).replace(".", ",")}` : ""}`;
        const bareQuantity = !LETTER.test(rest) ? quantityOf(rest) : null;
        itemLine(lineNumber, parseItemText(`${left}${extras}${bareQuantity && !quantity.quantity ? ` x${bareQuantity}` : ""}`, marked.status, LETTER.test(rest) ? rest : ""));
        return;
      }
    }

    // "Banheiro -" ou "Banheiro –".
    const dashHeading = /^(.{2,60}?)\s*[-–—]+\s*$/.exec(plain);
    if (dashHeading && LETTER.test(dashHeading[1]) && wordCount(dashHeading[1]) <= 6 && !hadBullet) {
      heading(dashHeading[1], lineNumber);
      return;
    }

    // "Cozinha" sozinho numa linha sem marcador: só quando é mesmo o nome de um cômodo.
    if (!hadBullet && marked.status === DEFAULT_ITEM_STATUS && isRoomHeading(plain) && !/\d/.test(plain)) {
      heading(plain, lineNumber);
      return;
    }

    // "QUARTO DO BEBÊ", "CAMA, MESA E BANHO": maiúsculas sem número nem marcador.
    const letters = plain.replace(/[^\p{L}]/gu, "");
    if (!hadBullet && marked.status === DEFAULT_ITEM_STATUS && letters.length >= 4 && letters === letters.toLocaleUpperCase("pt-BR")
      && !/\d/.test(plain) && wordCount(plain) >= 2 && wordCount(plain) <= 5 && nonEmpty > 1) {
      heading(plain, lineNumber, true);
      return;
    }

    // Uma linha só com vírgulas: "panela, pratos, copos, talheres".
    if (nonEmpty === 1 && LIST_SPLIT.test(body)) {
      for (const part of body.split(new RegExp(`${LIST_SPLIT.source}|\\s+e\\s+(?=\\S+$)`))) {
        if (part.trim()) itemLine(lineNumber, parseItemText(stripBullet(part.trim()), marked.status));
      }
      return;
    }

    itemLine(lineNumber, parseItemText(body, marked.status));
  });
  // Maiúsculas na última linha, sem nada depois: era um item.
  if (pendingCaps) flushCaps(true);

  return { items, rooms, skipped, truncated };
}

// ───────────────────────────── cômodo de cada item ─────────────────────────────

export type PasteRoomSource = "heading" | "catalog" | "choice";

export interface PasteEntry {
  key: string;
  item: PastedItem;
  /** Ambiente de destino: um que já existe (com a grafia dele) ou um novo. */
  categoryName: string;
  source: PasteRoomSource;
}

/**
 * Ambiente do enxoval que corresponde a um título da lista: mesmo nome; ou mesmo cômodo quando o título é simples
 * ("Lavanderia" e "Área de Serviço"). "Quarto do bebê" é outro cômodo e vira um ambiente novo.
 */
export function matchHeadingToCategory(heading: string, categoryNames: readonly string[]) {
  const folded = foldText(heading);
  const same = categoryNames.find((name) => foldText(name) === folded);
  if (same) return same;
  const key = roomOfCategory(heading);
  if (!key) return null;
  const simple = wordCount(heading) <= 2 || folded === foldText(ROOM_CATEGORY_NAME[key as RoomKey] ?? "");
  if (!simple) return null;
  return categoryForRoom(categoryNames.map((name) => ({ name })), key as RoomKey)?.name ?? null;
}

/**
 * Decide o ambiente de cada item: o título da lista manda; sem título, o catálogo (`matches`, na ordem de `items`);
 * sem nenhum dos dois, fica `fallback` e a pessoa confere na prévia.
 */
export function resolvePasteRooms(
  items: readonly PastedItem[],
  categoryNames: readonly string[],
  matches: readonly (CatalogNameMatch | null)[],
  fallback: string,
): PasteEntry[] {
  const headingTarget = new Map<string, string>();
  const known = [...categoryNames];
  for (const item of items) {
    if (!item.room || headingTarget.has(foldText(item.room))) continue;
    const target = matchHeadingToCategory(item.room, known) ?? item.room;
    headingTarget.set(foldText(item.room), target);
    if (!known.some((name) => foldText(name) === foldText(target))) known.push(target);
  }
  return items.map((item, index) => {
    const key = `${item.line}:${index}`;
    if (item.room) return { key, item, categoryName: headingTarget.get(foldText(item.room))!, source: "heading" };
    const room = matches[index]?.room;
    if (room) {
      const target = categoryForRoom(known.map((name) => ({ name })), room)?.name ?? ROOM_CATEGORY_NAME[room];
      if (!known.some((name) => foldText(name) === foldText(target))) known.push(target);
      return { key, item, categoryName: target, source: "catalog" };
    }
    return { key, item, categoryName: fallback, source: "choice" };
  });
}

/**
 * Ambiente sugerido para o que ninguém soube dizer: o ambiente aberto na tela; senão, o primeiro do enxoval; senão,
 * o mais usado pela própria lista; senão, "Casa". Com o cadeado, quem chama passa só os cômodos abertos em
 * `categoryNames` e os trancados em `unavailable`, para a sugestão nunca cair num cômodo que não recebe itens.
 */
export function defaultPasteRoom(
  activeCategoryName: string | null | undefined,
  categoryNames: readonly string[],
  resolved: readonly string[],
  unavailable: readonly string[] = [],
) {
  if (activeCategoryName) return activeCategoryName;
  if (categoryNames.length) return categoryNames[0];
  const blocked = new Set(unavailable.map(foldText));
  const counts = new Map<string, number>();
  for (const name of resolved) if (!blocked.has(foldText(name))) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "Casa";
}

// ───────────────────────────── limites do plano ─────────────────────────────

export interface PastePlanLimits {
  environments: number | null;
  itemsPerEnvironment: number | null;
  /**
   * Vagas de cômodo livres (casa toda com cadeado): quantos cômodos novos ainda podem ser criados. `null`: sem limite
   * (plano pago). Sem o campo, vale a conta antiga (limite de ambientes menos os que já existem).
   */
  freeSlots?: number | null;
}

/** locked: cômodo trancado · environments: cômodo novo sem vaga · items: cômodo cheio no gratuito. */
export type PasteBlock = "locked" | "environments" | "items";

export interface PasteRoomState {
  name: string;
  itemCount: number;
  /** Trancado no plano gratuito: não recebe itens. */
  locked?: boolean;
}

export interface PasteRedirect {
  /** Cômodo novo que a lista pediu e não coube. */
  from: string;
  /** Cômodo aberto que recebeu as linhas. */
  to: string;
  count: number;
}

export interface PasteFit {
  /** Por entrada, na ordem: null cabe; senão, o limite que a barra. Entradas desmarcadas ficam null. */
  blocked: (PasteBlock | null)[];
  /** Ambiente que cada entrada vai usar de fato (muda quando o cômodo novo não tem vaga e a linha vai para o sugerido). */
  targets: string[];
  /** Ambientes que a colagem vai criar (só os que cabem). */
  newRooms: string[];
  /** Ambientes novos pedidos pela lista que não cabem no plano (as linhas deles vão para o sugerido, se der). */
  blockedRooms: string[];
  /** Cômodos trancados que a lista pediu (as linhas deles não são enviadas). */
  lockedRooms: string[];
  /** Linhas que iam para um cômodo novo sem vaga e foram para o cômodo sugerido. */
  redirected: PasteRedirect[];
  /** Cômodos abertos (existentes ou novos desta colagem) que ainda aceitam itens, com quantos cabem (null: sem limite). */
  openRooms: { name: string; room: number | null }[];
  /** Quantas entradas marcadas cabem. */
  fitting: number;
}

/**
 * O que cabe no plano, na ordem da lista. Cômodo trancado não recebe nada. Cômodo novo ocupa uma vaga livre; sem
 * vaga, as linhas vão para `fallback` (o cômodo sugerido aberto), com aviso. Cada cômodo aceita até o limite de
 * itens, somando os que já tem. O servidor confere de novo a cada item; isto só explica antes e evita mandar o que
 * ele recusaria.
 */
export function fitPasteToPlan(
  entries: readonly { categoryName: string; included: boolean }[],
  existing: readonly PasteRoomState[],
  limits: PastePlanLimits,
  options: { fallback?: string | null } = {},
): PasteFit {
  const counts = new Map(existing.map((category) => [foldText(category.name), category.itemCount]));
  const names = new Map(existing.map((category) => [foldText(category.name), category.name]));
  const locked = new Set(existing.filter((category) => category.locked).map((category) => foldText(category.name)));
  let freeSlots =
    limits.freeSlots !== undefined
      ? limits.freeSlots
      : limits.environments === null
        ? null
        : Math.max(limits.environments - existing.length, 0);
  const newRooms: string[] = [];
  const blockedRooms: string[] = [];
  const lockedRooms: string[] = [];
  const redirected: PasteRedirect[] = [];
  const targets: string[] = [];
  let fitting = 0;

  /** Garante o cômodo: "ok" se existe aberto ou acabou de ganhar vaga. */
  const ensure = (name: string): "ok" | "locked" | "no-slot" => {
    const key = foldText(name);
    if (locked.has(key)) return "locked";
    if (counts.has(key)) return "ok";
    if (freeSlots !== null && freeSlots <= 0) return "no-slot";
    if (freeSlots !== null) freeSlots -= 1;
    counts.set(key, 0);
    names.set(key, name);
    newRooms.push(name);
    return "ok";
  };
  const fallback = options.fallback?.trim() ? options.fallback : null;

  const blocked = entries.map((entry): PasteBlock | null => {
    targets.push(entry.categoryName);
    if (!entry.included) return null;
    let target = entry.categoryName;
    const state = ensure(target);
    if (state === "locked") {
      if (!lockedRooms.some((name) => foldText(name) === foldText(target))) lockedRooms.push(names.get(foldText(target)) ?? target);
      return "locked";
    }
    if (state === "no-slot") {
      if (!blockedRooms.some((name) => foldText(name) === foldText(target))) blockedRooms.push(target);
      if (!fallback || foldText(fallback) === foldText(target) || ensure(fallback) !== "ok") return "environments";
      const to = names.get(foldText(fallback)) ?? fallback;
      const known = redirected.find((move) => foldText(move.from) === foldText(target));
      if (known) known.count += 1;
      else redirected.push({ from: target, to, count: 1 });
      target = to;
      targets[targets.length - 1] = to;
    }
    const key = foldText(target);
    const count = counts.get(key)!;
    if (limits.itemsPerEnvironment !== null && count >= limits.itemsPerEnvironment) return "items";
    counts.set(key, count + 1);
    fitting += 1;
    return null;
  });

  const openRooms = [...counts]
    .filter(([key]) => !locked.has(key))
    .map(([key, count]) => ({
      name: names.get(key)!,
      room: limits.itemsPerEnvironment === null ? null : Math.max(limits.itemsPerEnvironment - count, 0),
    }))
    .filter((room) => room.room === null || room.room > 0);

  return { blocked, targets, newRooms, blockedRooms, lockedRooms, redirected, openRooms, fitting };
}
