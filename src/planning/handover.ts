/**
 * "Até a chave": monta a linha do tempo mês a mês do Planejamento a partir das etapas da entrega das chaves
 * (`shared/handover.ts`), das semanas de compra sugeridas (`purchasePlan.ts`) e do fluxo mensal de parcelas
 * (`installments.ts`). Função pura: sem React, sem banco, testável com `now` fixo.
 */
import {
  handoverAnchors,
  handoverCatalogIndex,
  handoverCatalogStep,
  monthKeyOf,
  monthsBetween,
  shiftMonth,
  stepMonth,
  type HandoverActionKey,
  type HandoverAnchors,
  type HandoverState,
  type HandoverStepRecord,
} from "../../shared/handover";
import { netPriceCents } from "../itemStatus";
import type { EnxovalItem } from "../types";
import { monthlyFlow } from "./installments";
import { buildPurchasePlan, weekRange, type PurchasePlan } from "./purchasePlan";
import type { SpendingTier } from "./spending";

/** Até quantos meses à frente do mês atual a linha do tempo vai (obra longa vira "meses tranquilos"). */
export const HANDOVER_MAX_MONTHS = 48;

export interface TimelineStep {
  id: string;
  key: string | null;
  title: string;
  hint: string | null;
  /** Mês em que a etapa cai agora (escolhido à mão ou calculado). */
  month: string | null;
  /** Mês que o catálogo sugere, para "voltar para a sugestão". Null nas etapas próprias. */
  suggestedMonth: string | null;
  done: boolean;
  hidden: boolean;
  custom: boolean;
  /** A pessoa escolheu o mês: mudar a previsão não mexe nela. */
  moved: boolean;
  actionKey: HandoverActionKey | null;
  checklist: readonly string[];
}

export interface TimelineItem {
  id: string;
  name: string;
  cents: number;
  /** Sem preço informado: usamos o meio da faixa do perfil de gasto. */
  estimated: boolean;
  /** A semana sugerida já passou; o item foi trazido para o mês atual. */
  carried: boolean;
}

export interface TimelineBudget {
  budgetCents: number;
  /** Parcelas de compras já feitas. */
  committedCents: number;
  /** Compras planejadas para o mês (à vista ou primeira parcela em diante). */
  plannedCents: number;
  over: boolean;
}

export interface TimelineMonth {
  month: string;
  isCurrent: boolean;
  isPast: boolean;
  isKeys: boolean;
  isMove: boolean;
  steps: TimelineStep[];
  openSteps: number;
  /** Mês que já passou com etapa por fazer: aparece de forma gentil, "ficou para trás". */
  behind: boolean;
  items: TimelineItem[];
  itemsCents: number;
  estimatedCount: number;
  budget: TimelineBudget | null;
}

export type TimelineSegment =
  | { kind: "month"; month: TimelineMonth }
  /** Meses seguidos sem etapa nem compra: viram uma linha só. */
  | { kind: "quiet"; from: string; to: string; count: number };

export interface HandoverTimeline {
  anchors: HandoverAnchors;
  currentMonth: string;
  /** Meses do mês atual até a chave (negativo depois dela); null sem data. */
  monthsToKeys: number | null;
  segments: TimelineSegment[];
  /** Etapas escondidas, para mostrar de novo. */
  hidden: TimelineStep[];
  /** Etapas feitas em meses que já passaram (somem da linha do tempo). */
  pastDoneCount: number;
  /** Compras sugeridas para depois do fim da linha do tempo. */
  after: { count: number; cents: number };
  /** Data usada para posicionar as compras: a da mudança ou, sem ela, a previsão das chaves. */
  itemsAnchorDate: string | null;
  behindCount: number;
}

/** Junta o catálogo ao que o servidor guarda e calcula o mês de cada etapa. */
export function resolveSteps(records: readonly HandoverStepRecord[], anchors: HandoverAnchors): TimelineStep[] {
  return records
    .flatMap((record): TimelineStep[] => {
      const catalog = handoverCatalogStep(record.key);
      if (record.key && !catalog) return [];
      const suggestedMonth = catalog ? stepMonth({ key: record.key, monthOverride: null }, anchors) : null;
      return [{
        id: record.id,
        key: record.key,
        title: catalog?.title ?? record.title ?? "",
        hint: catalog?.hint ?? null,
        month: stepMonth(record, anchors),
        suggestedMonth,
        done: Boolean(record.doneAt),
        hidden: record.hidden,
        custom: !catalog,
        moved: Boolean(record.monthOverride),
        actionKey: catalog?.actionKey ?? null,
        checklist: catalog?.checklist ?? [],
      }];
    })
    .map((step, order) => ({ step, order }))
    .sort((a, b) => {
      const rank = (step: TimelineStep) => (step.custom ? 1_000 : handoverCatalogIndex(step.key));
      return rank(a.step) - rank(b.step) || a.order - b.order;
    })
    .map(({ step }) => step);
}

function itemMonth(anchorDate: string, week: number) {
  return monthKeyOf(weekRange(anchorDate, week).start);
}

export function buildHandoverTimeline(
  state: Pick<HandoverState, "keysExpectedOn" | "moveDate" | "steps">,
  items: readonly EnxovalItem[],
  options: { tier: SpendingTier; monthlyBudgetCents?: number | null; now?: Date; plan?: PurchasePlan<EnxovalItem> },
): HandoverTimeline {
  const now = options.now ?? new Date();
  const currentMonth = monthKeyOf(now);
  const anchors = handoverAnchors(state.keysExpectedOn, state.moveDate);
  const steps = resolveSteps(state.steps, anchors);
  const itemsAnchorDate = state.moveDate ?? state.keysExpectedOn ?? null;
  const empty: HandoverTimeline = {
    anchors,
    currentMonth,
    monthsToKeys: null,
    segments: [],
    hidden: steps.filter((step) => step.hidden),
    pastDoneCount: 0,
    after: { count: 0, cents: 0 },
    itemsAnchorDate,
    behindCount: 0,
  };
  if (!anchors.keysMonth) return empty;

  const visible = steps.filter((step) => !step.hidden && step.month);
  const lastAllowed = shiftMonth(currentMonth, HANDOVER_MAX_MONTHS - 1);
  let end = [anchors.keysMonth, anchors.moveMonth, ...visible.map((step) => step.month)]
    .filter((month): month is string => Boolean(month))
    .reduce((max, month) => (month > max ? month : max), currentMonth);
  if (end > lastAllowed) end = lastAllowed;

  // Meses: os que já passaram só entram com etapa por fazer; do mês atual até o fim, todos.
  const months = new Map<string, TimelineMonth>();
  const monthEntry = (month: string): TimelineMonth => {
    let entry = months.get(month);
    if (!entry) {
      entry = {
        month,
        isCurrent: month === currentMonth,
        isPast: month < currentMonth,
        isKeys: month === anchors.keysMonth,
        isMove: month === anchors.moveMonth,
        steps: [],
        openSteps: 0,
        behind: false,
        items: [],
        itemsCents: 0,
        estimatedCount: 0,
        budget: null,
      };
      months.set(month, entry);
    }
    return entry;
  };
  for (let month = currentMonth; month <= end; month = shiftMonth(month, 1)) monthEntry(month);

  let pastDoneCount = 0;
  for (const step of visible) {
    const month = step.month!;
    if (month < currentMonth) {
      if (step.done) {
        pastDoneCount += 1;
        continue;
      }
    } else if (month > end) {
      continue;
    }
    const entry = monthEntry(month);
    entry.steps.push(step);
    if (!step.done) entry.openSteps += 1;
  }
  // Um mês passado mostra também o que já foi feito nele, para a pessoa ver o que ficou.
  for (const entry of months.values()) {
    if (!entry.isPast) continue;
    const done = visible.filter((step) => step.month === entry.month && step.done);
    pastDoneCount -= done.length;
    entry.steps = visible.filter((step) => step.month === entry.month);
    entry.behind = entry.openSteps > 0;
  }

  // Compras: as semanas sugeridas (ou escolhidas) viram meses. Sem data da mudança, a previsão das chaves serve de base.
  const after = { count: 0, cents: 0 };
  let plan = options.plan ?? null;
  if (itemsAnchorDate) {
    plan ??= buildPurchasePlan([...items], {
      tier: options.tier,
      moveDate: itemsAnchorDate,
      monthlyBudgetCents: options.monthlyBudgetCents ?? null,
      now,
    });
    for (const item of items) {
      if (item.status !== "researching") continue;
      const planned = plan.byId.get(item.id);
      if (!planned) continue;
      let month = itemMonth(itemsAnchorDate, planned.placement.week);
      const carried = month < currentMonth;
      if (carried) month = currentMonth;
      const price = netPriceCents(item);
      const estimated = price <= 0;
      const cents = estimated ? Math.round((planned.band.minCents + planned.band.maxCents) / 2) : price;
      if (month > end) {
        after.count += 1;
        after.cents += cents;
        continue;
      }
      const entry = monthEntry(month);
      entry.items.push({ id: item.id, name: item.name, cents, estimated, carried });
      entry.itemsCents += cents;
      if (estimated) entry.estimatedCount += 1;
    }

    const budget = options.monthlyBudgetCents ?? null;
    if (budget && budget > 0) {
      const flow = monthlyFlow([...items], plan, itemsAnchorDate, now);
      const byMonth = new Map(flow.months.map((month) => [month.month, month]));
      for (const entry of months.values()) {
        if (entry.isPast) continue;
        const flowMonth = byMonth.get(entry.month);
        const committedCents = flowMonth?.committedCents ?? 0;
        const plannedCents = flowMonth?.forecastCents ?? 0;
        entry.budget = { budgetCents: budget, committedCents, plannedCents, over: committedCents + plannedCents > budget };
      }
    }
  }

  const ordered = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  const segments: TimelineSegment[] = [];
  for (const entry of ordered) {
    entry.items.sort((a, b) => Number(b.carried) - Number(a.carried) || b.cents - a.cents);
    const quiet = !entry.isCurrent && !entry.isKeys && !entry.isMove && entry.steps.length === 0 && entry.items.length === 0;
    const previous = segments.at(-1);
    if (quiet) {
      if (previous?.kind === "quiet") {
        previous.to = entry.month;
        previous.count += 1;
      } else {
        segments.push({ kind: "quiet", from: entry.month, to: entry.month, count: 1 });
      }
    } else {
      segments.push({ kind: "month", month: entry });
    }
  }

  return {
    anchors,
    currentMonth,
    monthsToKeys: monthsBetween(currentMonth, anchors.keysMonth),
    segments,
    hidden: steps.filter((step) => step.hidden),
    pastDoneCount: Math.max(0, pastDoneCount),
    after,
    itemsAnchorDate,
    behindCount: ordered.filter((entry) => entry.behind).reduce((sum, entry) => sum + entry.openSteps, 0),
  };
}

/** Meses oferecidos para mover ou criar uma etapa: de 12 meses antes do mês atual até 12 depois do fim. */
export function stepMonthOptions(timeline: Pick<HandoverTimeline, "currentMonth" | "anchors">, extra: (string | null)[] = []) {
  const last = [timeline.anchors.keysMonth, timeline.anchors.moveMonth, timeline.currentMonth]
    .filter((month): month is string => Boolean(month))
    .reduce((max, month) => (month > max ? month : max));
  const from = shiftMonth(timeline.currentMonth, -12);
  const to = shiftMonth(last, 12);
  const months: string[] = [];
  for (let month = from; month <= to; month = shiftMonth(month, 1)) months.push(month);
  for (const month of extra) if (month && !months.includes(month)) months.push(month);
  return months.sort();
}
