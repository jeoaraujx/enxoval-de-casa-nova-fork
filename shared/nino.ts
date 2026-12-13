// Contrato do Nino entre servidor e app. O servidor só propõe: quem grava é o app, pelas rotas de sempre,
// depois que a pessoa confirma. Assim os limites do plano, as validações e o desfazer valem igual para o Nino.
import type { ItemStatus } from '../src/itemStatus.ts';

export const NINO_MODES = ['box', 'chat'] as const;
export type NinoMode = (typeof NINO_MODES)[number];

/** Ferramentas que mudam a lista. Cada uma vira uma proposta para a pessoa confirmar. */
export const NINO_WRITE_TOOLS = ['criar_item', 'editar_item', 'mover_item', 'marcar_situacao'] as const;
export type NinoWriteTool = (typeof NINO_WRITE_TOOLS)[number];

/** Ferramentas de leitura: o servidor responde na hora, sem mudar nada. */
export const NINO_READ_TOOLS = ['buscar_itens', 'resumo_da_lista'] as const;
export type NinoReadTool = (typeof NINO_READ_TOOLS)[number];

export const NINO_MAX_MESSAGE_LENGTH = 500;
/** Mensagens anteriores que o app manda junto no chat (as mais recentes). */
export const NINO_MAX_HISTORY = 12;

export interface NinoCategoryRef {
  id: string;
  name: string;
}

export interface NinoCreateAction {
  type: 'create';
  name: string;
  /** Ambiente escolhido. Nulo quando ninguém teve certeza: o app pede para a pessoa escolher entre `categoryOptions`. */
  category: NinoCategoryRef | null;
  /** Ambiente novo, quando a pessoa pediu um que ainda não existe. */
  newCategoryName?: string;
  quantity: number;
  priceCents: number | null;
  status: ItemStatus;
  /** De onde veio o ambiente: dito pela pessoa, catálogo, Jev ou modelo. */
  categorySource: 'pedido' | 'catalogo' | 'jev' | 'modelo' | null;
}

export interface NinoUpdateAction {
  type: 'update';
  itemId: string;
  itemName: string;
  changes: { name?: string; priceCents?: number | null; quantity?: number };
}

export interface NinoMoveAction {
  type: 'move';
  itemId: string;
  itemName: string;
  from: NinoCategoryRef;
  to: NinoCategoryRef;
}

export interface NinoStatusAction {
  type: 'status';
  itemId: string;
  itemName: string;
  status: ItemStatus;
  /** Preço pago, quando a pessoa contou ao marcar como comprado. */
  priceCents?: number | null;
}

export type NinoAction = NinoCreateAction | NinoUpdateAction | NinoMoveAction | NinoStatusAction;

export interface NinoProposal {
  id: string;
  tool: NinoWriteTool;
  action: NinoAction;
  /** Uma frase do que vai acontecer, para o cartão de confirmação. */
  summary: string;
  /** Avisos que a pessoa precisa ver antes de confirmar (item parecido, limite do plano). */
  warnings: string[];
  /** Ambientes para escolher quando o ambiente ficou em aberto. */
  categoryOptions?: NinoCategoryRef[];
  /**
   * A ação mexe num cômodo trancado do plano gratuito (ou precisaria de uma vaga que não há): o servidor recusaria.
   * O app mostra o aviso e troca "Confirmar" pelo convite para abrir todos os cômodos.
   */
  lockedRoom?: boolean;
}

export interface NinoHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface NinoReply {
  /** O que o Nino diz. Sempre presente, mesmo com proposta. */
  text: string;
  proposals: NinoProposal[];
  /** Quantos pedidos ainda cabem hoje (nulo: sem limite). */
  remainingToday: number | null;
}

export interface NinoStatus {
  available: boolean;
  remainingToday: number | null;
  dailyLimit: number | null;
}

/** Desfecho de uma proposta no app, para as métricas (taxa de desfazer, de confirmação). */
export const NINO_ACTION_OUTCOMES = ['proposed', 'confirmed', 'cancelled', 'undone', 'failed'] as const;
export type NinoActionOutcome = (typeof NINO_ACTION_OUTCOMES)[number];
