/**
 * "Da assinatura à chave": catálogo das etapas da entrega das chaves e regras puras de datas, usados pelo
 * servidor (validação e criação preguiçosa das etapas) e pelo app (linha do tempo mês a mês).
 *
 * Meses são sempre "AAAA-MM". Cada etapa do catálogo tem um deslocamento em meses em relação ao mês da chave
 * (`offsetMonths`), ou à mudança (`anchor: 'move'`). Quando a pessoa escolhe um mês à mão, ele vai para
 * `monthOverride` e deixa de acompanhar a previsão; as outras etapas se recalculam sozinhas quando a previsão muda,
 * porque o mês delas nunca é gravado.
 */

export const HANDOVER_TITLE_MAX = 80;
/** Etapas próprias por enxoval: só um teto contra abuso, igual em todos os planos. */
export const HANDOVER_CUSTOM_STEPS_MAX = 20;
/** A previsão aceita de 3 anos atrás (quem já pegou a chave) até 8 anos à frente (obra longa). */
export const HANDOVER_PAST_YEARS = 3;
export const HANDOVER_FUTURE_YEARS = 8;

export type HandoverAnchor = "keys" | "move";
/** Ponto de integração com outras telas, sem depender do código delas. */
export type HandoverActionKey = "measure";

export interface HandoverCatalogStep {
  key: string;
  title: string;
  hint: string;
  offsetMonths: number;
  anchor: HandoverAnchor;
  actionKey?: HandoverActionKey;
  /** Lista curta para levar junto (só leitura). */
  checklist?: readonly string[];
}

/** Catálogo padrão, em ordem. Textos curtos e acolhedores, sem citar empresas. */
export const HANDOVER_STEPS: readonly HandoverCatalogStep[] = [
  {
    key: "cronograma",
    title: "Conferir o cronograma da obra e o contrato",
    hint: "Veja a data prevista e o que vem instalado. O que não vem fica por sua conta, e é bom saber cedo.",
    offsetMonths: -6,
    anchor: "keys",
  },
  {
    key: "medir",
    title: "Medir a planta para armários, cortinas e eletros",
    hint: "Com a planta em mãos, anote as paredes, janelas e vãos. Essas medidas evitam compra que não cabe.",
    offsetMonths: -4,
    anchor: "keys",
    actionKey: "measure",
  },
  {
    key: "orcar",
    title: "Orçar armários planejados e box",
    hint: "Peça dois ou três orçamentos com as medidas da planta. A fabricação costuma levar algumas semanas.",
    offsetMonths: -3,
    anchor: "keys",
  },
  {
    key: "instaladores",
    title: "Escolher e reservar os instaladores",
    hint: "Tela de proteção, box, armários e luminárias: combine as datas para logo depois da chave.",
    offsetMonths: -2,
    anchor: "keys",
  },
  {
    key: "agendar-vistoria",
    title: "Pedir o agendamento da vistoria",
    hint: "A vistoria vem antes da entrega das chaves. Peça a data com antecedência para escolher um bom horário.",
    offsetMonths: -1,
    anchor: "keys",
  },
  {
    key: "vistoria",
    title: "Vistoria de entrega",
    hint: "Vá sem pressa, anote tudo e fotografe o que precisa de reparo antes de assinar.",
    offsetMonths: 0,
    anchor: "keys",
    checklist: [
      "Portas e fechaduras abrem e fecham bem",
      "Janelas vedam e travam",
      "Tomadas e interruptores funcionam",
      "Pisos e revestimentos sem trincas",
      "Sem vazamentos em pias, ralos e registros",
    ],
  },
  {
    key: "luz",
    title: "Pedir a ligação da luz",
    hint: "Com as chaves e o contrato em mãos, peça a ligação no nome de quem vai morar.",
    offsetMonths: 0,
    anchor: "keys",
  },
  {
    key: "gas",
    title: "Pedir a ligação do gás",
    hint: "Se o prédio tem gás encanado, peça a ligação. Se não, combine o botijão antes da mudança.",
    offsetMonths: 0,
    anchor: "keys",
  },
  {
    key: "instalacoes",
    title: "Instalar tela de proteção, box e armários",
    hint: "Comece pelo que traz segurança e pelo banheiro. O resto pode vir aos poucos.",
    offsetMonths: 0,
    anchor: "keys",
  },
  {
    key: "limpeza",
    title: "Fazer a limpeza pós-obra",
    hint: "Depois das instalações, uma limpeza caprichada tira o pó da obra antes de os móveis chegarem.",
    offsetMonths: 1,
    anchor: "keys",
  },
  {
    key: "mudanca",
    title: "Mudança para a casa nova",
    hint: "Chegou a hora de levar tudo. Deixe à mão o que vai usar na primeira noite.",
    offsetMonths: 1,
    anchor: "move",
  },
];

export const HANDOVER_STEP_KEYS: readonly string[] = HANDOVER_STEPS.map((step) => step.key);
const BY_KEY = new Map(HANDOVER_STEPS.map((step, index) => [step.key, { step, index }]));

export function handoverCatalogStep(key: string | null | undefined) {
  return key ? BY_KEY.get(key)?.step : undefined;
}

export function handoverCatalogIndex(key: string | null | undefined) {
  return key ? BY_KEY.get(key)?.index ?? -1 : -1;
}

/* ---------------------------------------------------------------- estado */

/** Etapa como o servidor guarda: o mês só existe quando a pessoa escolheu à mão. */
export interface HandoverStepRecord {
  id: string;
  /** Chave do catálogo, ou null para etapa criada pela pessoa. */
  key: string | null;
  /** Só nas etapas próprias. */
  title: string | null;
  /** "AAAA-MM" escolhido à mão; null acompanha a previsão. */
  monthOverride: string | null;
  doneAt: string | null;
  hidden: boolean;
  createdAt: string;
}

export interface HandoverState {
  /** AAAA-MM-DD da previsão das chaves, ou null. */
  keysExpectedOn: string | null;
  /** Comprou na planta (opcional). */
  offPlan: boolean | null;
  /** Data da mudança do enxoval, repetida aqui para a linha do tempo não depender de outra chamada. */
  moveDate: string | null;
  /** Só quem criou o enxoval muda a previsão; etapas são de todo mundo que mora junto. */
  canEditDate: boolean;
  steps: HandoverStepRecord[];
}

/* ---------------------------------------------------------------- meses */

const pad = (value: number) => String(value).padStart(2, "0");

export function isMonthKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}$/.test(value)) return false;
  const month = Number(value.slice(5));
  return month >= 1 && month <= 12;
}

/** AAAA-MM-DD que existe no calendário. */
export function isIsoDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function monthKeyOf(value: string | Date): string {
  if (typeof value === "string") return value.slice(0, 7);
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}`;
}

export function shiftMonth(month: string, count: number): string {
  const [year, value] = month.split("-").map(Number);
  const target = new Date(Date.UTC(year, value - 1 + count, 1));
  return `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}`;
}

/** Meses entre dois "AAAA-MM" (positivo quando `to` vem depois). */
export function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

/** A previsão aceita: um dia válido entre 3 anos atrás e 8 anos à frente de hoje. */
export function isAcceptedKeysDate(value: unknown, now = new Date()): value is string {
  if (!isIsoDay(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= now.getFullYear() - HANDOVER_PAST_YEARS && year <= now.getFullYear() + HANDOVER_FUTURE_YEARS;
}

/** Mês escolhido à mão para uma etapa: o mesmo intervalo da previsão. */
export function isAcceptedStepMonth(value: unknown, now = new Date()): value is string {
  return isMonthKey(value) && isAcceptedKeysDate(`${value}-01`, now);
}

/** Título de etapa própria: espaços colapsados, sem controle, de 1 a 80 caracteres. Null quando inválido. */
export function normalizeStepTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const title = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!title || [...title].length > HANDOVER_TITLE_MAX) return null;
  return title;
}

export interface HandoverAnchors {
  /** Mês da chave: a previsão; sem ela, o mês da mudança. */
  keysMonth: string | null;
  /** Mês da mudança, quando a data existe. */
  moveMonth: string | null;
  /** De onde veio o mês da chave. */
  keysSource: "keys" | "move" | null;
}

export function handoverAnchors(keysExpectedOn: string | null, moveDate: string | null): HandoverAnchors {
  const moveMonth = moveDate ? monthKeyOf(moveDate) : null;
  if (keysExpectedOn) return { keysMonth: monthKeyOf(keysExpectedOn), moveMonth, keysSource: "keys" };
  return { keysMonth: moveMonth, moveMonth, keysSource: moveMonth ? "move" : null };
}

/**
 * Mês de uma etapa: o escolhido à mão vale mais; senão o deslocamento do catálogo a partir da chave (ou a data da
 * mudança, para a etapa da mudança). Etapa própria sem mês e sem previsão fica sem mês (null).
 */
export function stepMonth(step: Pick<HandoverStepRecord, "key" | "monthOverride">, anchors: HandoverAnchors): string | null {
  if (step.monthOverride) return step.monthOverride;
  const catalog = handoverCatalogStep(step.key);
  if (!catalog) return null;
  if (catalog.anchor === "move" && anchors.moveMonth) {
    // A mudança nunca vem antes da chave: se a data da mudança é anterior, fica no mês da chave.
    return anchors.keysMonth && anchors.moveMonth < anchors.keysMonth ? anchors.keysMonth : anchors.moveMonth;
  }
  return anchors.keysMonth ? shiftMonth(anchors.keysMonth, catalog.offsetMonths) : null;
}
