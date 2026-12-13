// Ferramentas do Nino. As de leitura respondem na hora sobre uma cópia da lista; as de escrita nunca gravam:
// viram uma proposta que a pessoa confirma no app. Regras fixas (limites do plano, item repetido, ambiente) ficam
// aqui, em código, e não no modelo.
import { randomUUID } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { foldText } from '../../src/catalog/normalize.ts';
import { ITEM_STATUS_META, type ItemStatus } from '../../src/itemStatus.ts';
import { MAX_ITEM_NAME_LENGTH } from '../../src/data.ts';
import type {
  NinoAction,
  NinoCategoryRef,
  NinoCreateAction,
  NinoProposal,
  NinoReadTool,
  NinoWriteTool
} from '../../shared/nino.ts';
import { NINO_READ_TOOLS, NINO_WRITE_TOOLS } from '../../shared/nino.ts';

export interface NinoItem {
  id: string;
  name: string;
  categoryId: string;
  status: ItemStatus;
  priceCents: number | null;
  quantity: number;
}

export interface NinoSnapshot {
  categories: NinoCategoryRef[];
  items: NinoItem[];
  /** Limites do plano do dono do enxoval (nulo: sem limite). */
  limits: { environments: number | null; itemsPerEnvironment: number | null };
  /** Cômodos trancados no plano gratuito: dá para consultar, não para mudar. */
  lockedCategoryIds?: string[];
  /** Vagas livres para abrir ou criar cômodo no gratuito (nulo ou ausente: sem limite, ou desconhecido). */
  freeRoomSlots?: number | null;
}

export const LOCKED_ROOM_WARNING = 'Este cômodo está trancado no plano gratuito.';

function isLocked(snapshot: NinoSnapshot, categoryId: string | null | undefined) {
  return Boolean(categoryId) && (snapshot.lockedCategoryIds ?? []).includes(categoryId!);
}

/** Palpite de ambiente e de item repetido para um nome novo: catálogo primeiro, depois o Jev. */
export interface NinoAssessment {
  category: NinoCategoryRef | null;
  source: 'catalogo' | 'jev' | null;
  overlapsWith: string | null;
}
export type NinoAssessor = (name: string, snapshot: NinoSnapshot) => Promise<NinoAssessment>;

export type ToolOutcome =
  | { kind: 'result'; content: string }
  | { kind: 'error'; content: string }
  | { kind: 'proposal'; proposal: NinoProposal };

const MAX_PRICE_REAIS = 1_000_000;
const MAX_QUANTITY = 999;

/** Situação como a pessoa fala, e como o app grava. */
export const STATUS_WORDS: Record<string, ItemStatus> = {
  pesquisando: 'researching',
  comprado: 'bought',
  recebido: 'received',
  ja_tenho: 'owned'
};
const STATUS_ENUM = Object.keys(STATUS_WORDS);

const itemParam = {
  type: 'string',
  description: 'Nome do item como está na lista (ou o id que apareceu numa busca).'
} as const;

/** Definições enviadas ao modelo. A ordem é fixa para o cache do prompt valer entre pedidos. */
export const NINO_TOOLS: Anthropic.Tool[] = [
  {
    name: 'buscar_itens',
    description: 'Procura itens na lista do enxoval. Use antes de editar, mover ou marcar um item quando não tiver certeza do nome exato, e para responder perguntas sobre a lista.',
    input_schema: {
      type: 'object',
      properties: {
        termo: { type: 'string', description: 'Parte do nome do item.' },
        ambiente: { type: 'string', description: 'Nome do ambiente para filtrar.' },
        situacao: { type: 'string', enum: STATUS_ENUM, description: 'Filtra pela situação.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'resumo_da_lista',
    description: 'Totais da lista: quantos itens por ambiente e situação, quanto já foi comprado e quanto falta, em reais.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'criar_item',
    description: 'Propõe um item novo na lista. Não salva: a pessoa confirma no app. Chame uma vez por item. Deixe ambiente vazio se a pessoa não disse e você não tem certeza: o app decide ou pergunta.',
    input_schema: {
      type: 'object',
      properties: {
        nome: { type: 'string', description: 'Nome curto do produto, sem preço nem quantidade. Ex.: "Jogo de toalhas".' },
        ambiente: { type: 'string', description: 'Ambiente da lista em que o item entra, se a pessoa disse ou se é óbvio.' },
        criar_ambiente: { type: 'boolean', description: 'true só quando a pessoa pediu para criar um ambiente que ainda não existe.' },
        quantidade: { type: 'integer', minimum: 1, maximum: MAX_QUANTITY },
        preco_reais: { type: 'number', minimum: 0, description: 'Preço em reais, se a pessoa disse. Ex.: 89.9' },
        situacao: { type: 'string', enum: STATUS_ENUM, description: 'Padrão: pesquisando.' }
      },
      required: ['nome'],
      additionalProperties: false
    }
  },
  {
    name: 'editar_item',
    description: 'Propõe mudar nome, preço ou quantidade de um item que já está na lista. Não salva: a pessoa confirma.',
    input_schema: {
      type: 'object',
      properties: {
        item: itemParam,
        novo_nome: { type: 'string' },
        preco_reais: { type: 'number', minimum: 0, description: 'Novo preço em reais.' },
        remover_preco: { type: 'boolean', description: 'true para deixar o item sem preço.' },
        quantidade: { type: 'integer', minimum: 1, maximum: MAX_QUANTITY }
      },
      required: ['item'],
      additionalProperties: false
    }
  },
  {
    name: 'mover_item',
    description: 'Propõe mudar um item de ambiente. Não salva: a pessoa confirma.',
    input_schema: {
      type: 'object',
      properties: {
        item: itemParam,
        para_ambiente: { type: 'string', description: 'Ambiente de destino, que já existe na lista.' }
      },
      required: ['item', 'para_ambiente'],
      additionalProperties: false
    }
  },
  {
    name: 'marcar_situacao',
    description: 'Propõe mudar a situação de um item: comprado, recebido (presente), ja_tenho ou de volta para pesquisando. Não salva: a pessoa confirma.',
    input_schema: {
      type: 'object',
      properties: {
        item: itemParam,
        situacao: { type: 'string', enum: STATUS_ENUM },
        preco_pago_reais: { type: 'number', minimum: 0, description: 'Quanto a pessoa pagou, se disse.' }
      },
      required: ['item', 'situacao'],
      additionalProperties: false
    }
  }
];

export function isWriteTool(name: string): name is NinoWriteTool {
  return (NINO_WRITE_TOOLS as readonly string[]).includes(name);
}
export function isReadTool(name: string): name is NinoReadTool {
  return (NINO_READ_TOOLS as readonly string[]).includes(name);
}

export function formatCents(cents: number | null) {
  if (cents === null) return 'sem preço';
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function statusLabel(status: ItemStatus) {
  return ITEM_STATUS_META[status]?.label ?? status;
}

class ToolInputError extends Error {}

function text(input: Record<string, unknown>, key: string, max = MAX_ITEM_NAME_LENGTH): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ToolInputError(`"${key}" precisa ser texto.`);
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  if (trimmed.length > max) throw new ToolInputError(`"${key}" pode ter no máximo ${max} caracteres.`);
  return trimmed;
}

function reaisToCents(input: Record<string, unknown>, key: string): number | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > MAX_PRICE_REAIS)
    throw new ToolInputError(`"${key}" precisa ser um valor em reais entre 0 e ${MAX_PRICE_REAIS}.`);
  return Math.round(value * 100);
}

function quantity(input: Record<string, unknown>, key: string): number | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_QUANTITY)
    throw new ToolInputError(`"${key}" precisa ser um número inteiro de 1 a ${MAX_QUANTITY}.`);
  return value;
}

function status(input: Record<string, unknown>, key: string): ItemStatus | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || !(value in STATUS_WORDS))
    throw new ToolInputError(`"${key}" precisa ser uma destas: ${STATUS_ENUM.join(', ')}.`);
  return STATUS_WORDS[value];
}

function categoryName(snapshot: NinoSnapshot, id: string) {
  return snapshot.categories.find(category => category.id === id)?.name ?? 'sem ambiente';
}

/** Acha o ambiente pelo nome: igual (sem acento e maiúsculas) primeiro, depois um que contenha o termo. */
export function findCategory(snapshot: NinoSnapshot, name: string): NinoCategoryRef | undefined {
  const wanted = foldText(name);
  return snapshot.categories.find(category => foldText(category.name) === wanted)
    ?? (wanted.length >= 3 ? snapshot.categories.filter(category => foldText(category.name).includes(wanted) || wanted.includes(foldText(category.name)))[0] : undefined);
}

/** Acha um item pelo id ou pelo nome. Mais de um parecido vira erro com as opções, para o modelo perguntar. */
export function findItem(snapshot: NinoSnapshot, reference: string): NinoItem {
  const byId = snapshot.items.find(item => item.id === reference);
  if (byId) return byId;
  const wanted = foldText(reference);
  const exact = snapshot.items.filter(item => foldText(item.name) === wanted);
  if (exact.length === 1) return exact[0];
  const partial = exact.length > 1 ? exact : snapshot.items.filter(item => {
    const name = foldText(item.name);
    return wanted.length >= 3 && (name.includes(wanted) || wanted.includes(name));
  });
  if (partial.length === 1) return partial[0];
  if (partial.length === 0)
    throw new ToolInputError(`Não há item parecido com "${reference}" na lista. Pergunte à pessoa qual item é, ou use buscar_itens.`);
  const options = partial.slice(0, 6).map(item => `${item.name} (${categoryName(snapshot, item.categoryId)}, id ${item.id})`).join('; ');
  throw new ToolInputError(`Há mais de um item que combina com "${reference}": ${options}. Pergunte à pessoa qual deles.`);
}

function itemLine(snapshot: NinoSnapshot, item: NinoItem) {
  const qty = item.quantity > 1 ? ` · ${item.quantity} un.` : '';
  return `- ${item.name} · ${categoryName(snapshot, item.categoryId)} · ${statusLabel(item.status)} · ${formatCents(item.priceCents)}${qty} · id ${item.id}`;
}

function runSearch(snapshot: NinoSnapshot, input: Record<string, unknown>) {
  const term = text(input, 'termo');
  const environment = text(input, 'ambiente');
  const wantedStatus = status(input, 'situacao');
  const category = environment ? findCategory(snapshot, environment) : undefined;
  if (environment && !category) return `Não há ambiente "${environment}". Ambientes: ${snapshot.categories.map(c => c.name).join(', ')}.`;
  const folded = term ? foldText(term) : '';
  const found = snapshot.items.filter(item =>
    (!folded || foldText(item.name).includes(folded))
    && (!category || item.categoryId === category.id)
    && (!wantedStatus || item.status === wantedStatus));
  if (found.length === 0) return 'Nenhum item encontrado.';
  const shown = found.slice(0, 25).map(item => itemLine(snapshot, item));
  return `${found.length} item(ns):\n${shown.join('\n')}${found.length > 25 ? '\n(mostrando os 25 primeiros)' : ''}`;
}

function runSummary(snapshot: NinoSnapshot) {
  const lines = snapshot.categories.map(category => {
    const inside = snapshot.items.filter(item => item.categoryId === category.id);
    const done = inside.filter(item => item.status !== 'researching').length;
    return `- ${category.name}: ${inside.length} itens, ${done} resolvidos`;
  });
  const bought = snapshot.items.filter(item => item.status === 'bought').reduce((sum, item) => sum + (item.priceCents ?? 0), 0);
  const pending = snapshot.items.filter(item => item.status === 'researching');
  const planned = pending.reduce((sum, item) => sum + (item.priceCents ?? 0), 0);
  const unpriced = pending.filter(item => item.priceCents === null).length;
  return [
    `${snapshot.items.length} itens em ${snapshot.categories.length} ambientes.`,
    ...lines,
    `Já comprado: ${formatCents(bought)}.`,
    `Falta comprar: ${formatCents(planned)} em ${pending.length} itens${unpriced ? ` (${unpriced} ainda sem preço)` : ''}.`
  ].join('\n');
}

function itemsInCategory(snapshot: NinoSnapshot, categoryId: string) {
  return snapshot.items.filter(item => item.categoryId === categoryId).length;
}

function limitWarning(snapshot: NinoSnapshot, categoryId: string | null) {
  const limit = snapshot.limits.itemsPerEnvironment;
  if (limit === null || !categoryId) return null;
  return itemsInCategory(snapshot, categoryId) >= limit
    ? `Este ambiente já tem ${limit} itens, o máximo do plano gratuito.`
    : null;
}

async function proposeCreate(snapshot: NinoSnapshot, input: Record<string, unknown>, assess: NinoAssessor): Promise<NinoProposal> {
  const name = text(input, 'nome');
  if (!name) throw new ToolInputError('"nome" é obrigatório.');
  const requested = text(input, 'ambiente', 60);
  const wantsNewCategory = input.criar_ambiente === true;
  const warnings: string[] = [];
  let lockedRoom = false;

  let category: NinoCategoryRef | null = null;
  let newCategoryName: string | undefined;
  let source: NinoCreateAction['categorySource'] = null;
  if (requested) {
    category = findCategory(snapshot, requested) ?? null;
    if (category) source = 'pedido';
    else if (wantsNewCategory) {
      newCategoryName = requested;
      source = 'pedido';
      const limit = snapshot.limits.environments;
      const free = snapshot.freeRoomSlots ?? (limit === null ? null : limit - snapshot.categories.length);
      if (limit !== null && free !== null && free <= 0) {
        warnings.push(`No plano gratuito, ${limit} cômodos ficam abertos para editar, e não há vaga livre para um novo.`);
        lockedRoom = true;
      }
    } else {
      throw new ToolInputError(`Não há ambiente "${requested}" na lista. Ambientes: ${snapshot.categories.map(c => c.name).join(', ')}. Use um deles, ou pergunte se a pessoa quer criar esse ambiente.`);
    }
  }

  // O catálogo e o Jev também dizem se a pessoa já tem algo que faz o mesmo papel.
  const assessment = await assess(name, snapshot).catch((): NinoAssessment => ({ category: null, source: null, overlapsWith: null }));
  if (!category && !newCategoryName && assessment.category) {
    category = snapshot.categories.find(candidate => candidate.id === assessment.category!.id) ?? null;
    if (category) source = assessment.source;
  }

  const same = snapshot.items.find(item => foldText(item.name) === foldText(name));
  if (same) warnings.push(`Você já tem "${same.name}" em ${categoryName(snapshot, same.categoryId)}.`);
  else if (assessment.overlapsWith) warnings.push(`Parece com "${assessment.overlapsWith}", que já está na lista.`);
  if (category && isLocked(snapshot, category.id)) {
    warnings.push(LOCKED_ROOM_WARNING);
    lockedRoom = true;
  } else {
    const limit = limitWarning(snapshot, category?.id ?? null);
    if (limit) warnings.push(limit);
  }

  const itemStatus = status(input, 'situacao') ?? 'researching';
  const action: NinoAction = {
    type: 'create',
    name,
    category,
    ...(newCategoryName ? { newCategoryName } : {}),
    quantity: quantity(input, 'quantidade') ?? 1,
    priceCents: reaisToCents(input, 'preco_reais') ?? null,
    status: itemStatus,
    categorySource: source
  };
  const where = category?.name ?? newCategoryName;
  return {
    id: randomUUID(),
    tool: 'criar_item',
    action,
    summary: where ? `Adicionar ${name} em ${where}` : `Adicionar ${name}`,
    warnings,
    ...(lockedRoom ? { lockedRoom } : {}),
    // Para escolher, só os cômodos abertos.
    ...(category || newCategoryName ? {} : { categoryOptions: snapshot.categories.filter(option => !isLocked(snapshot, option.id)) })
  };
}

/** Aviso e marca de cômodo trancado para editar, mover ou marcar um item. */
function lockedExtras(snapshot: NinoSnapshot, ...categoryIds: string[]) {
  return categoryIds.some(id => isLocked(snapshot, id)) ? { warnings: [LOCKED_ROOM_WARNING], lockedRoom: true } : null;
}

function proposeUpdate(snapshot: NinoSnapshot, input: Record<string, unknown>): NinoProposal {
  const item = findItem(snapshot, text(input, 'item') ?? '');
  const changes: { name?: string; priceCents?: number | null; quantity?: number } = {};
  const newName = text(input, 'novo_nome');
  if (newName && newName !== item.name) changes.name = newName;
  const price = reaisToCents(input, 'preco_reais');
  if (input.remover_preco === true) changes.priceCents = null;
  else if (price !== undefined && price !== item.priceCents) changes.priceCents = price;
  const qty = quantity(input, 'quantidade');
  if (qty !== undefined && qty !== item.quantity) changes.quantity = qty;
  if (Object.keys(changes).length === 0)
    throw new ToolInputError(`Nada muda em "${item.name}": ele já está assim. Diga isso à pessoa ou pergunte o que ela quer mudar.`);
  const parts = [
    changes.name ? `nome para ${changes.name}` : '',
    'priceCents' in changes ? (changes.priceCents === null ? 'sem preço' : `preço para ${formatCents(changes.priceCents!)}`) : '',
    changes.quantity ? `quantidade para ${changes.quantity}` : ''
  ].filter(Boolean);
  return {
    id: randomUUID(),
    tool: 'editar_item',
    action: { type: 'update', itemId: item.id, itemName: item.name, changes },
    summary: `Mudar ${item.name}: ${parts.join(', ')}`,
    warnings: [],
    ...lockedExtras(snapshot, item.categoryId)
  };
}

function proposeMove(snapshot: NinoSnapshot, input: Record<string, unknown>): NinoProposal {
  const item = findItem(snapshot, text(input, 'item') ?? '');
  const targetName = text(input, 'para_ambiente', 60) ?? '';
  const to = findCategory(snapshot, targetName);
  if (!to) throw new ToolInputError(`Não há ambiente "${targetName}". Ambientes: ${snapshot.categories.map(c => c.name).join(', ')}.`);
  if (to.id === item.categoryId) throw new ToolInputError(`"${item.name}" já está em ${to.name}. Diga isso à pessoa.`);
  const from = snapshot.categories.find(category => category.id === item.categoryId) ?? { id: item.categoryId, name: 'sem ambiente' };
  const warning = limitWarning(snapshot, to.id);
  return {
    id: randomUUID(),
    tool: 'mover_item',
    action: { type: 'move', itemId: item.id, itemName: item.name, from, to },
    summary: `Mover ${item.name} de ${from.name} para ${to.name}`,
    warnings: warning ? [warning] : [],
    ...lockedExtras(snapshot, from.id, to.id)
  };
}

function proposeStatus(snapshot: NinoSnapshot, input: Record<string, unknown>): NinoProposal {
  const item = findItem(snapshot, text(input, 'item') ?? '');
  const next = status(input, 'situacao');
  if (!next) throw new ToolInputError('"situacao" é obrigatória.');
  const paid = reaisToCents(input, 'preco_pago_reais');
  if (next === item.status && paid === undefined) throw new ToolInputError(`"${item.name}" já está como ${statusLabel(next)}. Diga isso à pessoa.`);
  return {
    id: randomUUID(),
    tool: 'marcar_situacao',
    action: { type: 'status', itemId: item.id, itemName: item.name, status: next, ...(paid !== undefined ? { priceCents: paid } : {}) },
    summary: `Marcar ${item.name} como ${statusLabel(next).toLowerCase()}${paid !== undefined ? ` por ${formatCents(paid)}` : ''}`,
    warnings: [],
    ...lockedExtras(snapshot, item.categoryId)
  };
}

/** Roda uma ferramenta pedida pelo modelo. Erro de entrada volta ao modelo como texto, para ele corrigir ou perguntar. */
export async function runNinoTool(name: string, rawInput: unknown, snapshot: NinoSnapshot, assess: NinoAssessor): Promise<ToolOutcome> {
  const input = rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput) ? rawInput as Record<string, unknown> : {};
  try {
    switch (name) {
      case 'buscar_itens': return { kind: 'result', content: runSearch(snapshot, input) };
      case 'resumo_da_lista': return { kind: 'result', content: runSummary(snapshot) };
      case 'criar_item': return { kind: 'proposal', proposal: await proposeCreate(snapshot, input, assess) };
      case 'editar_item': return { kind: 'proposal', proposal: proposeUpdate(snapshot, input) };
      case 'mover_item': return { kind: 'proposal', proposal: proposeMove(snapshot, input) };
      case 'marcar_situacao': return { kind: 'proposal', proposal: proposeStatus(snapshot, input) };
      default: return { kind: 'error', content: `Ferramenta desconhecida: ${name}.` };
    }
  } catch (err) {
    if (err instanceof ToolInputError) return { kind: 'error', content: err.message };
    throw err;
  }
}

/** Lista compacta para o contexto do modelo. Acima do teto, o modelo usa buscar_itens. */
export const CONTEXT_ITEM_LIMIT = 120;
export function describeSnapshot(snapshot: NinoSnapshot) {
  const environments = snapshot.categories
    .map(category => `${category.name} (${itemsInCategory(snapshot, category.id)} itens${isLocked(snapshot, category.id) ? ', trancado' : ''})`)
    .join(', ') || 'nenhum';
  const lockedNote = (snapshot.lockedCategoryIds ?? []).length > 0
    ? '\nAmbientes trancados estão no plano gratuito: dá para consultar, mas mudanças neles só valem abrindo todos os cômodos. Se a pessoa pedir uma mudança num deles, proponha mesmo assim: o app avisa e mostra como abrir.'
    : '';
  const header = `Ambientes: ${environments}.${lockedNote}`;
  if (snapshot.items.length > CONTEXT_ITEM_LIMIT)
    return `${header}\nA lista tem ${snapshot.items.length} itens: use buscar_itens para achar um item.`;
  const lines = snapshot.items.map(item => itemLine(snapshot, item));
  return `${header}\nItens (${snapshot.items.length}):\n${lines.join('\n') || '(lista vazia)'}`;
}
