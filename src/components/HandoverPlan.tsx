// "Até a chave", no topo do Planejamento: previsão das chaves e um plano mês a mês até a mudança, juntando as
// etapas da entrega (vistoria, ligações, instaladores) com as compras sugeridas e o orçamento de cada mês.
// Linguagem visual: cartão de abertura macio (tingido de areia) com uma ação principal, e a linha do tempo em lista
// limpa, agrupada por espaço em branco. Uma coluna em qualquer largura.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AlertCircle,
  CalendarDays,
  Check,
  ChevronDown,
  ClipboardCheck,
  EyeOff,
  KeyRound,
  Pencil,
  Plus,
  Ruler,
  ShoppingBag,
  Truck,
  Undo2,
  Wallet,
} from "@/src/components/icons";
import { Button } from "@/src/components/ui/button";
import { Disclosure, DisclosureTrigger } from "@/src/components/ui/disclosure";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import { addHandoverStep, fetchHandover, saveHandover, updateHandoverStep } from "../api";
import {
  HANDOVER_FUTURE_YEARS,
  HANDOVER_PAST_YEARS,
  HANDOVER_TITLE_MAX,
  monthKeyOf,
  shiftMonth,
  type HandoverActionKey,
  type HandoverState,
  type HandoverStepRecord,
} from "../../shared/handover";
import {
  buildHandoverTimeline,
  stepMonthOptions,
  type HandoverTimeline,
  type TimelineMonth,
  type TimelineStep,
} from "../planning/handover";
import type { EnxovalItem, EnxovalSummary } from "../types";
import { Dialog } from "./Dialog";
import { Select } from "./Select";
import "../handover.css";

const wholeReais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const money = (cents: number) => wholeReais.format(cents / 100);
const MONTH_NAMES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const SHORT_MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "Junho de 2027". */
function longMonth(month: string) {
  const [year, value] = month.split("-").map(Number);
  const name = MONTH_NAMES[value - 1];
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} de ${year}`;
}
/** "jun/2027". */
function shortMonth(month: string) {
  const [year, value] = month.split("-").map(Number);
  return `${SHORT_MONTHS[value - 1]}/${year}`;
}
function quietRange(from: string, to: string) {
  if (from === to) return longMonth(from);
  const toLabel = longMonth(to).toLowerCase();
  return from.slice(0, 4) === to.slice(0, 4) ? `${longMonth(from).split(" de ")[0]} a ${toLabel}` : `${longMonth(from)} a ${toLabel}`;
}
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
function listNames(names: string[], max = 3) {
  if (names.length <= max) return names.length > 1 ? `${names.slice(0, -1).join(", ")} e ${names.at(-1)}` : names[0] ?? "";
  return `${names.slice(0, max).join(", ")} e mais ${names.length - max}`;
}

type RecentAction = { stepId: string; kind: "done" | "hidden" };
type DialogState = { kind: "date" } | { kind: "add" } | { kind: "move"; step: TimelineStep } | null;

interface HandoverPlanProps {
  enxoval: EnxovalSummary;
  items: EnxovalItem[];
  /**
   * Leva a outra tela a partir de uma etapa (ex.: `measure`, "Cabe no meu apê"). Sem ela, a etapa só mostra o texto.
   */
  onAction?: (key: HandoverActionKey) => void;
  /** Estado já carregado (pré-carregamento e testes de renderização); o componente busca de novo ao montar. */
  initialState?: HandoverState;
}

export function HandoverPlan({ enxoval, items, onAction, initialState }: HandoverPlanProps) {
  const [state, setState] = useState<HandoverState | null>(initialState ?? null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busyStepId, setBusyStepId] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentAction | null>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const headingId = useId();

  const load = useCallback(async () => {
    setLoadError("");
    try {
      setState(await fetchHandover(enxoval.id));
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Ops, tropeçamos aqui e não deu para abrir o plano até a chave.");
    }
  }, [enxoval.id]);

  // A data da mudança ancora as etapas quando não há previsão: ao mudar, o servidor cria o que faltar.
  useEffect(() => {
    void load();
  }, [load, enxoval.moveDate]);

  // O aviso com "Desfazer" some sozinho depois de alguns segundos.
  useEffect(() => {
    if (!recent) return;
    const timeout = window.setTimeout(() => setRecent(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [recent]);

  const timeline = useMemo<HandoverTimeline | null>(
    () =>
      state
        ? buildHandoverTimeline(
            { keysExpectedOn: state.keysExpectedOn, moveDate: enxoval.moveDate, steps: state.steps },
            items,
            { tier: enxoval.spendingTier, monthlyBudgetCents: enxoval.monthlyBudgetCents ?? null },
          )
        : null,
    [state, items, enxoval.moveDate, enxoval.spendingTier, enxoval.monthlyBudgetCents],
  );

  const replaceStep = (step: HandoverStepRecord) =>
    setState((current) => (current ? { ...current, steps: current.steps.map((entry) => (entry.id === step.id ? step : entry)) } : current));

  async function changeStep(stepId: string, input: { done?: boolean; hidden?: boolean; month?: string | null }, remember?: RecentAction["kind"]) {
    setBusyStepId(stepId);
    setError("");
    try {
      replaceStep(await updateHandoverStep(enxoval.id, stepId, input));
      setRecent(remember ? { stepId, kind: remember } : null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ops, tropeçamos aqui. Tente de novo em instantes.");
    } finally {
      setBusyStepId(null);
    }
  }

  async function undoRecent() {
    if (!recent) return;
    await changeStep(recent.stepId, recent.kind === "done" ? { done: false } : { hidden: false });
  }

  if (loadError && !state) {
    return (
      <section className="hv" aria-labelledby={headingId}>
        <div className="hv-open">
          <h2 id={headingId}>Até a chave</h2>
          <p role="alert">{loadError}</p>
          <div className="hv-open-actions">
            <Button variant="brand" size="brand" type="button" className="button button-outline" onClick={() => void load()}>
              Tentar de novo
            </Button>
          </div>
        </div>
      </section>
    );
  }

  if (!state || !timeline) {
    return (
      <section className="hv" aria-labelledby={headingId} aria-busy="true">
        <div className="hv-open is-loading">
          <h2 id={headingId}>Até a chave</h2>
          <p role="status">Abrindo o seu plano mês a mês…</p>
        </div>
      </section>
    );
  }

  const { anchors } = timeline;
  const current = timeline.segments.find((segment) => segment.kind === "month" && segment.month.isCurrent);
  const currentMonth = current?.kind === "month" ? current.month : null;
  const canEditDate = state.canEditDate;
  const recentlyHidden = recent?.kind === "hidden" ? timeline.hidden.find((step) => step.id === recent.stepId) ?? null : null;
  const hiddenPlaced = Boolean(
    recentlyHidden && timeline.segments.some((segment) => segment.kind === "month" && segment.month.month === recentlyHidden.month),
  );

  return (
    <section className="hv" aria-labelledby={headingId}>
      <OpeningCard
        headingId={headingId}
        state={state}
        timeline={timeline}
        currentMonth={currentMonth}
        canEditDate={canEditDate}
        onEditDate={() => setDialog({ kind: "date" })}
        onAddStep={() => setDialog({ kind: "add" })}
      />

      {error && (
        <p className="hv-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" /> {error}
        </p>
      )}

      {anchors.keysMonth && (
        <>
          <ol className="hv-timeline" aria-label="Plano mês a mês até a mudança">
            {timeline.segments.map((segment) =>
              segment.kind === "behind" ? (
                <BehindEntry
                  key="behind"
                  steps={segment.steps}
                  busyStepId={busyStepId}
                  recent={recent}
                  onToggle={(step) => void changeStep(step.id, { done: !step.done }, step.done ? undefined : "done")}
                  onHide={(step) => void changeStep(step.id, { hidden: true }, "hidden")}
                  onMove={(step) => setDialog({ kind: "move", step })}
                  onUndo={() => void undoRecent()}
                  onAction={onAction}
                />
              ) : segment.kind === "quiet" ? (
                <li key={`quiet-${segment.from}`} className="hv-quiet">
                  <span className="hv-dot" aria-hidden="true" />
                  <p>
                    <strong>{quietRange(segment.from, segment.to)}</strong>
                    <span>{segment.count === 1 ? "Mês tranquilo, sem etapas nem compras." : "Meses tranquilos, sem etapas nem compras."}</span>
                  </p>
                </li>
              ) : (
                <MonthEntry
                  key={segment.month.month}
                  month={segment.month}
                  busyStepId={busyStepId}
                  recent={recent}
                  onToggle={(step) => void changeStep(step.id, { done: !step.done }, step.done ? undefined : "done")}
                  onHide={(step) => void changeStep(step.id, { hidden: true }, "hidden")}
                  recentlyHidden={recentlyHidden?.month === segment.month.month ? recentlyHidden : null}
                  onMove={(step) => setDialog({ kind: "move", step })}
                  onUndo={() => void undoRecent()}
                  onAction={onAction}
                />
              ),
            )}
          </ol>
          {(timeline.after.count > 0 || timeline.pastDoneCount > 0) && (
            <p className="hv-note">
              {timeline.after.count > 0 && (
                <>
                  Depois da mudança: {plural(timeline.after.count, "compra sugerida", "compras sugeridas")}, cerca de{" "}
                  {money(timeline.after.cents)}. Elas aparecem nas etapas de compra abaixo.{" "}
                </>
              )}
              {timeline.pastDoneCount > 0 && <>{plural(timeline.pastDoneCount, "etapa feita", "etapas feitas")} em meses anteriores.</>}
            </p>
          )}
          {recentlyHidden && !hiddenPlaced && (
            <p className="hv-undo" role="status">
              Etapa escondida.
              <Button variant="brand" size="brand" type="button" className="hv-text-button" onClick={() => void undoRecent()}>
                <Undo2 size={16} aria-hidden="true" /> Desfazer
              </Button>
            </p>
          )}
          {timeline.hidden.length > 0 && (
            <Disclosure className="hv-hidden">
              <DisclosureTrigger>
                <EyeOff size={16} aria-hidden="true" />
                <span>{plural(timeline.hidden.length, "etapa escondida", "etapas escondidas")}</span>
                <ChevronDown size={16} aria-hidden="true" />
              </DisclosureTrigger>
              <ul>
                {timeline.hidden.map((step) => (
                  <li key={step.id}>
                    <span>{step.title}</span>
                    <Button
                      variant="brand"
                      size="brand"
                      type="button"
                      className="hv-text-button"
                      disabled={busyStepId === step.id}
                      onClick={() => void changeStep(step.id, { hidden: false })}
                    >
                      Mostrar de novo
                    </Button>
                  </li>
                ))}
              </ul>
            </Disclosure>
          )}
        </>
      )}

      <KeysDateDialog
        isOpen={dialog?.kind === "date"}
        state={state}
        moveDate={enxoval.moveDate}
        onClose={() => setDialog(null)}
        onSave={async (input) => {
          setState(await saveHandover(enxoval.id, input));
          setDialog(null);
        }}
      />
      <AddStepDialog
        isOpen={dialog?.kind === "add"}
        timeline={timeline}
        onClose={() => setDialog(null)}
        onSave={async (input) => {
          const step = await addHandoverStep(enxoval.id, input);
          setState((currentState) => (currentState ? { ...currentState, steps: [...currentState.steps, step] } : currentState));
          setDialog(null);
        }}
      />
      <MoveStepDialog
        step={dialog?.kind === "move" ? dialog.step : null}
        timeline={timeline}
        onClose={() => setDialog(null)}
        onSave={async (step, month) => {
          replaceStep(await updateHandoverStep(enxoval.id, step.id, { month }));
          setDialog(null);
        }}
      />
    </section>
  );
}

/* --------------------------------------------------------------- abertura */

function OpeningCard({
  headingId,
  state,
  timeline,
  currentMonth,
  canEditDate,
  onEditDate,
  onAddStep,
}: {
  headingId: string;
  state: HandoverState;
  timeline: HandoverTimeline;
  currentMonth: TimelineMonth | null;
  canEditDate: boolean;
  onEditDate: () => void;
  onAddStep: () => void;
}) {
  const { anchors, monthsToKeys } = timeline;
  let title = "Até a chave";
  let text: string;
  let primary: { label: string; onClick: () => void } | null = null;
  let secondary: { label: string; onClick: () => void } | null = null;

  if (!anchors.keysMonth) {
    text = "Conte quando as chaves devem chegar e a gente monta um plano mês a mês: as etapas da entrega e o que comprar em cada mês.";
    if (canEditDate) primary = { label: "Informar a previsão das chaves", onClick: onEditDate };
    else text += " Quem criou o enxoval informa a previsão.";
  } else {
    const thisMonth = currentMonth
      ? [
          currentMonth.openSteps > 0 ? plural(currentMonth.openSteps, "etapa", "etapas") : null,
          currentMonth.items.length > 0 ? `${money(currentMonth.itemsCents)} em compras` : null,
        ].filter(Boolean)
      : [];
    const behindLine = timeline.behindCount > 0 ? ` ${plural(timeline.behindCount, "etapa de meses anteriores ainda está", "etapas de meses anteriores ainda estão")} na fila.` : "";
    const monthLine = (thisMonth.length > 0 ? ` Este mês: ${thisMonth.join(" e ")}.` : " Nada marcado para este mês.") + behindLine;
    if (anchors.keysSource === "move") {
      title = "Até a mudança";
      text = `Por enquanto usamos a data da mudança, ${shortMonth(anchors.moveMonth!)}, como referência. Se as chaves chegam antes, informe a previsão.${monthLine}`;
      primary = canEditDate ? { label: "Informar a previsão das chaves", onClick: onEditDate } : { label: "Adicionar etapa", onClick: onAddStep };
      if (canEditDate) secondary = { label: "Adicionar etapa", onClick: onAddStep };
    } else {
      const months = monthsToKeys ?? 0;
      title =
        months > 1 ? `Faltam ${months} meses para a chave`
        : months === 1 ? "Falta 1 mês para a chave"
        : months === 0 ? "As chaves chegam este mês"
        : anchors.moveMonth && anchors.moveMonth >= timeline.currentMonth ? "Chaves na mão, agora é a mudança"
        : "Chaves na mão";
      const forecast = `${months < 0 ? "Chaves desde" : "Previsão das chaves:"} ${shortMonth(anchors.keysMonth)}${state.offPlan ? ", compra na planta" : ""}.`;
      text = `${forecast}${monthLine}`;
      primary = { label: "Adicionar etapa", onClick: onAddStep };
      if (canEditDate) secondary = { label: "Mudar a previsão", onClick: onEditDate };
    }
  }

  return (
    <div className="hv-open">
      <span className="hv-open-label">
        <KeyRound size={16} aria-hidden="true" /> Até a chave
      </span>
      <h2 id={headingId}>{title}</h2>
      <p>{text}</p>
      {(primary || secondary) && (
        <div className="hv-open-actions">
          {primary && (
            <Button variant="brand" size="brand" type="button" className="button button-dark" onClick={primary.onClick}>
              {primary.label === "Adicionar etapa" ? <Plus size={16} aria-hidden="true" /> : <CalendarDays size={16} aria-hidden="true" />}
              {primary.label}
            </Button>
          )}
          {secondary && (
            <Button variant="brand" size="brand" type="button" className="hv-text-button" onClick={secondary.onClick}>
              {secondary.label}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ mês */

function MonthEntry({
  month,
  busyStepId,
  recent,
  onToggle,
  onHide,
  onMove,
  onUndo,
  onAction,
  recentlyHidden,
}: {
  month: TimelineMonth;
  busyStepId: string | null;
  recent: RecentAction | null;
  recentlyHidden: TimelineStep | null;
  onToggle: (step: TimelineStep) => void;
  onHide: (step: TimelineStep) => void;
  onMove: (step: TimelineStep) => void;
  onUndo: () => void;
  onAction?: (key: HandoverActionKey) => void;
}) {
  const headingId = useId();
  const classes = ["hv-month", month.isCurrent && "is-current"].filter(Boolean).join(" ");
  const carried = month.items.some((item) => item.carried);
  return (
    <li className={classes} aria-labelledby={headingId} aria-current={month.isCurrent ? "date" : undefined}>
      <span className="hv-dot" aria-hidden="true" />
      <div className="hv-month-head">
        <h3 id={headingId}>{longMonth(month.month)}</h3>
        <span className="hv-tags">
          {month.isCurrent && <span className="hv-tag is-current">Este mês</span>}
          {month.isKeys && (
            <span className="hv-tag is-keys">
              <KeyRound size={12} aria-hidden="true" /> Chaves
            </span>
          )}
          {month.isMove && (
            <span className="hv-tag is-move">
              <Truck size={12} aria-hidden="true" /> Mudança
            </span>
          )}
        </span>
      </div>

      {recentlyHidden && (
        <p className="hv-undo" role="status">
          Etapa escondida: {recentlyHidden.title}.
          <Button variant="brand" size="brand" type="button" className="hv-text-button" disabled={busyStepId === recentlyHidden.id} onClick={onUndo}>
            <Undo2 size={16} aria-hidden="true" /> Desfazer
          </Button>
        </p>
      )}
      {month.steps.length > 0 && (
        <ul className="hv-steps">
          {month.steps.map((step) => (
            <StepRow
              key={step.id}
              step={step}
              busy={busyStepId === step.id}
              justDone={recent?.kind === "done" && recent.stepId === step.id}
              onToggle={() => onToggle(step)}
              onHide={() => onHide(step)}
              onMove={() => onMove(step)}
              onUndo={onUndo}
              onAction={onAction}
            />
          ))}
        </ul>
      )}

      {month.items.length > 0 && (
        <div className="hv-buy">
          <p className="hv-buy-line">
            <ShoppingBag size={16} aria-hidden="true" />
            <span>
              <strong>
                {plural(month.items.length, "compra", "compras")}, cerca de {money(month.itemsCents)}
              </strong>
              <span className="hv-buy-names">{listNames(month.items.map((item) => item.name))}</span>
              {(month.estimatedCount > 0 || carried) && (
                <small>
                  {month.estimatedCount > 0 && `${plural(month.estimatedCount, "valor estimado", "valores estimados")} pelo seu perfil de gasto. `}
                  {carried && "Inclui itens cuja semana sugerida já passou."}
                </small>
              )}
            </span>
          </p>
        </div>
      )}

      {month.budget && (month.budget.committedCents > 0 || month.budget.plannedCents > 0) && (
        <p className={`hv-budget${month.budget.over ? " is-over" : ""}`}>
          <Wallet size={16} aria-hidden="true" />
          <span>
            {money(month.budget.committedCents + month.budget.plannedCents)} de {money(month.budget.budgetCents)} do orçamento do mês
            {month.budget.committedCents > 0 && <> ({money(month.budget.committedCents)} em parcelas)</>}
            {month.budget.over && (
              <small>
                Passou do limite previsto em {money(month.budget.committedCents + month.budget.plannedCents - month.budget.budgetCents)}.
                Dá para ajustar parcelas ou mover compras nas etapas abaixo.
              </small>
            )}
          </span>
        </p>
      )}

      {month.steps.length === 0 && month.items.length === 0 && !recentlyHidden && <p className="hv-empty">Nada marcado para este mês.</p>}
    </li>
  );
}

/** O que ficou por fazer em meses que já passaram: um grupo só, sem alarme, com a dica escondida. */
function BehindEntry({
  steps,
  busyStepId,
  recent,
  onToggle,
  onHide,
  onMove,
  onUndo,
  onAction,
}: {
  steps: TimelineStep[];
  busyStepId: string | null;
  recent: RecentAction | null;
  onToggle: (step: TimelineStep) => void;
  onHide: (step: TimelineStep) => void;
  onMove: (step: TimelineStep) => void;
  onUndo: () => void;
  onAction?: (key: HandoverActionKey) => void;
}) {
  const headingId = useId();
  return (
    <li className="hv-month is-behind" aria-labelledby={headingId}>
      <span className="hv-dot" aria-hidden="true" />
      <div className="hv-month-head">
        <h3 id={headingId}>De meses anteriores</h3>
        <span className="hv-tags">
          <span className="hv-tag is-behind">Ficou para trás</span>
        </span>
      </div>
      <p className="hv-behind-note">
        Tudo bem, ainda dá tempo. Marque o que já foi feito, escolha um novo mês ou esconda o que não serve para você.
      </p>
      <ul className="hv-steps">
        {steps.map((step) => (
          <StepRow
            key={step.id}
            step={step}
            compact
            busy={busyStepId === step.id}
            justDone={recent?.kind === "done" && recent.stepId === step.id}
            onToggle={() => onToggle(step)}
            onHide={() => onHide(step)}
            onMove={() => onMove(step)}
            onUndo={onUndo}
            onAction={onAction}
          />
        ))}
      </ul>
    </li>
  );
}

function StepRow({
  step,
  compact = false,
  busy,
  justDone,
  onToggle,
  onHide,
  onMove,
  onUndo,
  onAction,
}: {
  step: TimelineStep;
  /** Sem a dica: só o título e o mês em que a etapa estava. */
  compact?: boolean;
  busy: boolean;
  justDone: boolean;
  onToggle: () => void;
  onHide: () => void;
  onMove: () => void;
  onUndo: () => void;
  onAction?: (key: HandoverActionKey) => void;
}) {
  const titleId = useId();
  return (
    <li className={`hv-step${step.done ? " is-done" : ""}`}>
      <Button
        variant="brand"
        size="brand"
        type="button"
        className="hv-check"
        aria-pressed={step.done}
        aria-describedby={titleId}
        aria-label={step.done ? "Marcar como não feita" : "Marcar como feita"}
        disabled={busy}
        onClick={onToggle}
      >
        <span className="hv-check-circle" aria-hidden="true">{step.done && <Check size={14} />}</span>
      </Button>
      <div className="hv-step-body">
        <p className="hv-step-title" id={titleId}>
          {step.title}
          {step.done && <span className="hv-step-state"> · Feita</span>}
        </p>
        {compact && step.month && <p className="hv-step-meta is-muted">Era para {shortMonth(step.month)}</p>}
        {!compact && !step.done && step.hint && <p className="hv-step-hint">{step.hint}</p>}
        {step.moved && !step.custom && <p className="hv-step-meta">Mês escolhido por você</p>}
        {step.checklist.length > 0 && !step.done && !compact && (
          <Disclosure className="hv-checklist">
            <DisclosureTrigger>
              <ClipboardCheck size={16} aria-hidden="true" />
              <span>O que conferir</span>
              <ChevronDown size={16} aria-hidden="true" />
            </DisclosureTrigger>
            <ul>
              {step.checklist.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Disclosure>
        )}
        {justDone ? (
          <p className="hv-undo" role="status">
            Etapa feita. Mais um passo até a casa nova.
            <Button variant="brand" size="brand" type="button" className="hv-text-button" disabled={busy} onClick={onUndo}>
              <Undo2 size={16} aria-hidden="true" /> Desfazer
            </Button>
          </p>
        ) : (
          <div className="hv-step-actions">
            {step.actionKey && onAction && !step.done && (
              <Button variant="brand" size="brand" type="button" className="button button-outline button-small" onClick={() => onAction(step.actionKey!)}>
                <Ruler size={16} aria-hidden="true" /> Anotar medidas
              </Button>
            )}
            <Button variant="brand" size="brand" type="button" className="hv-text-button" disabled={busy} onClick={onMove}>
              <Pencil size={14} aria-hidden="true" /> Mudar o mês
            </Button>
            <Button variant="brand" size="brand" type="button" className="hv-text-button" disabled={busy} onClick={onHide}>
              <EyeOff size={14} aria-hidden="true" /> Esconder
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}

/* --------------------------------------------------------------- diálogos */

function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (mounted.current) setError(err instanceof Error ? err.message : "Ops, tropeçamos aqui. Tente de novo em instantes.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const close = () => {
    if (busy) return;
    setError("");
    onClose();
  };
  return { busy, error, run, close };
}

function KeysDateDialog({
  isOpen,
  state,
  moveDate,
  onClose,
  onSave,
}: {
  isOpen: boolean;
  state: HandoverState;
  moveDate: string | null;
  onClose: () => void;
  onSave: (input: { keysExpectedOn: string | null; offPlan: boolean | null }) => Promise<void>;
}) {
  const id = useId();
  const { busy, error, run, close } = useSubmit(onClose);
  const initial = state.keysExpectedOn ?? moveDate ?? `${shiftMonth(monthKeyOf(new Date()), 6)}-15`;
  const [month, setMonth] = useState(initial.slice(5, 7));
  const [year, setYear] = useState(initial.slice(0, 4));
  const [offPlan, setOffPlan] = useState(state.offPlan ?? true);
  useEffect(() => {
    if (!isOpen) return;
    setMonth(initial.slice(5, 7));
    setYear(initial.slice(0, 4));
    setOffPlan(state.offPlan ?? true);
    // Só ao abrir: depois, quem manda é a escolha da pessoa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  const nowYear = new Date().getFullYear();
  const years = Array.from({ length: HANDOVER_PAST_YEARS + HANDOVER_FUTURE_YEARS + 1 }, (_, index) => String(nowYear - HANDOVER_PAST_YEARS + index));

  function submit(event: FormEvent) {
    event.preventDefault();
    const chosen = `${year}-${month}`;
    // Só mês e ano: guardamos o meio do mês. Se o mês não mudou, mantemos o dia que já estava.
    const keysExpectedOn = state.keysExpectedOn?.startsWith(chosen) ? state.keysExpectedOn : `${chosen}-15`;
    void run(() => onSave({ keysExpectedOn, offPlan }));
  }

  return (
    <Dialog title="Previsão das chaves" isOpen={isOpen} onClose={close} busy={busy}>
      <form className="hv-form" onSubmit={submit}>
        <p className="hv-form-hint">Basta o mês e o ano. Se a construtora mudar a data, é só voltar aqui: as etapas se ajustam sozinhas.</p>
        <div className="hv-form-row">
          <div className="hv-field">
            <Label htmlFor={`${id}-month`}>Mês</Label>
            <Select
              id={`${id}-month`}
              value={month}
              disabled={busy}
              options={MONTH_NAMES.map((name, index) => ({ value: String(index + 1).padStart(2, "0"), label: `${name.charAt(0).toUpperCase()}${name.slice(1)}` }))}
              onChange={setMonth}
            />
          </div>
          <div className="hv-field">
            <Label htmlFor={`${id}-year`}>Ano</Label>
            <Select id={`${id}-year`} value={year} disabled={busy} options={years.map((value) => ({ value, label: value }))} onChange={setYear} />
          </div>
        </div>
        <label className="hv-check-field">
          <input type="checkbox" checked={offPlan} disabled={busy} onChange={(event) => setOffPlan(event.target.checked)} />
          <span>Comprei na planta</span>
        </label>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="hv-form-actions">
          {state.keysExpectedOn && (
            <Button
              variant="brand"
              size="brand"
              type="button"
              className="button button-outline"
              disabled={busy}
              onClick={() => void run(() => onSave({ keysExpectedOn: null, offPlan }))}
            >
              Ainda não sei
            </Button>
          )}
          <Button variant="brand" size="brand" type="submit" className="button button-dark" disabled={busy}>
            {busy ? "Salvando…" : "Salvar previsão"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function monthOptions(months: string[]) {
  return months.map((month) => ({ value: month, label: longMonth(month) }));
}

function AddStepDialog({
  isOpen,
  timeline,
  onClose,
  onSave,
}: {
  isOpen: boolean;
  timeline: HandoverTimeline;
  onClose: () => void;
  onSave: (input: { title: string; month: string }) => Promise<void>;
}) {
  const id = useId();
  const { busy, error, run, close } = useSubmit(onClose);
  const [title, setTitle] = useState("");
  const [month, setMonth] = useState(timeline.currentMonth);
  useEffect(() => {
    if (!isOpen) return;
    setTitle("");
    setMonth(timeline.currentMonth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  const options = useMemo(() => monthOptions(stepMonthOptions(timeline)), [timeline]);
  const trimmed = title.trim();

  return (
    <Dialog title="Nova etapa" isOpen={isOpen} onClose={close} busy={busy}>
      <form
        className="hv-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed) void run(() => onSave({ title: trimmed, month }));
        }}
      >
        <div className="hv-field">
          <Label htmlFor={`${id}-title`}>O que precisa ser feito</Label>
          <Input
            id={`${id}-title`}
            value={title}
            maxLength={HANDOVER_TITLE_MAX}
            placeholder="Ex.: pedir orçamento de cortinas"
            disabled={busy}
            aria-describedby={`${id}-count`}
            onChange={(event) => setTitle(event.target.value)}
            required
          />
          <span id={`${id}-count`} className="hv-count">
            {title.length}/{HANDOVER_TITLE_MAX} caracteres
          </span>
        </div>
        <div className="hv-field">
          <Label htmlFor={`${id}-month`}>Mês</Label>
          <Select id={`${id}-month`} value={month} disabled={busy} options={options} onChange={setMonth} />
        </div>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="hv-form-actions">
          <Button variant="brand" size="brand" type="submit" className="button button-dark" disabled={busy || !trimmed}>
            {busy ? "Salvando…" : "Adicionar etapa"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function MoveStepDialog({
  step,
  timeline,
  onClose,
  onSave,
}: {
  step: TimelineStep | null;
  timeline: HandoverTimeline;
  onClose: () => void;
  onSave: (step: TimelineStep, month: string | null) => Promise<void>;
}) {
  const id = useId();
  const { busy, error, run, close } = useSubmit(onClose);
  const SUGGESTION = "suggestion";
  const [value, setValue] = useState("");
  useEffect(() => {
    if (step) setValue(step.month ?? timeline.currentMonth);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step?.id]);
  const options = useMemo(() => {
    const months = monthOptions(stepMonthOptions(timeline, [step?.month ?? null, step?.suggestedMonth ?? null]));
    return step && !step.custom && step.moved && step.suggestedMonth
      ? [{ value: SUGGESTION, label: `Voltar para a sugestão · ${longMonth(step.suggestedMonth)}` }, ...months]
      : months;
  }, [timeline, step]);

  return (
    <Dialog title="Mudar o mês da etapa" isOpen={Boolean(step)} onClose={close} busy={busy}>
      {step && (
        <form
          className="hv-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => onSave(step, value === SUGGESTION ? null : value));
          }}
        >
          <p className="hv-form-title">{step.title}</p>
          {!step.custom && (
            <p className="hv-form-hint">
              Escolhendo um mês, esta etapa fica nele mesmo se a previsão das chaves mudar.
            </p>
          )}
          <div className="hv-field">
            <Label htmlFor={`${id}-month`}>Mês</Label>
            <Select id={`${id}-month`} value={value} disabled={busy} options={options} onChange={setValue} />
          </div>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <div className="hv-form-actions">
            <Button variant="brand" size="brand" type="submit" className="button button-dark" disabled={busy || !value}>
              {busy ? "Salvando…" : "Salvar mês"}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
