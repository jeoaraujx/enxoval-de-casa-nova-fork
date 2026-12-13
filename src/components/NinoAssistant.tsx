import { useEffect, useRef, useState } from "react";
import { ApiError, LIMIT_REACHED_EVENT, type LimitReachedDetail, sendNinoMessage } from "@/src/api";
import * as analytics from "@/src/analytics";
import { Button } from "@/src/components/ui/button";
import { AlertTriangle, ArrowUp, Check, Lock, Undo2 } from "@/src/components/icons";
import { openLockedRoomPaywall } from "@/src/lockedRooms";
import type { EnxovalCategory } from "@/src/types";
import {
  NINO_MAX_MESSAGE_LENGTH,
  type NinoHistoryTurn,
  type NinoMode,
  type NinoProposal,
  type NinoStatus,
} from "@/shared/nino";
import { Dialog } from "./Dialog";
import { Nino } from "./Nino";

type ProposalState =
  | { phase: "open"; categoryId?: string }
  | { phase: "saving"; categoryId?: string }
  | { phase: "done"; text: string; undo: () => Promise<void> }
  | { phase: "undone" }
  | { phase: "dismissed" };

interface Turn {
  id: number;
  role: "user" | "assistant";
  text: string;
  proposals?: NinoProposal[];
}

const SUGGESTIONS: Record<NinoMode, string[]> = {
  box: [
    "Comprei a geladeira por 3 mil",
    "Adiciona 2 jogos de toalha no banheiro",
    "Move o micro-ondas para a cozinha",
  ],
  chat: [
    "Quanto falta comprar?",
    "O que já comprei para a cozinha?",
    "Ganhei um jogo de panelas",
  ],
};

let turnId = 0;

/**
 * Caixa de pedido e conversa com o Nino. O Nino entende o pedido e propõe; nada muda na lista sem a pessoa
 * confirmar no cartão, e todo cartão confirmado tem desfazer. A janela é a folha de sempre: no celular encosta
 * embaixo e o campo de pedido fica no fim dela, sem botão flutuante sobre a lista.
 */
export function NinoAssistant({
  open,
  onClose,
  enxovalId,
  categories,
  status,
  onStatus,
  onApply,
}: {
  open: { mode: NinoMode; entry: string } | null;
  onClose: () => void;
  enxovalId: string;
  categories: EnxovalCategory[];
  status: NinoStatus | null;
  onStatus: (status: NinoStatus) => void;
  onApply: (
    proposal: NinoProposal,
    mode: NinoMode,
    categoryId?: string,
  ) => Promise<{ text: string; undo: () => Promise<void> }>;
}) {
  const [mode, setMode] = useState<NinoMode>(open?.mode ?? "box");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [states, setStates] = useState<Record<string, ProposalState>>({});
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  // Trocar de enxoval começa outra conversa: as propostas antigas apontam para outra lista.
  useEffect(() => {
    setTurns([]);
    setStates({});
    setError("");
  }, [enxovalId]);
  useEffect(() => {
    if (open) setMode(open.mode);
  }, [open]);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns, states]);

  const remaining = status?.remainingToday ?? null;
  const outOfRequests = remaining !== null && remaining <= 0;

  const send = async (text = draft) => {
    const message = text.replace(/\s+/g, " ").trim();
    if (!message || sending) return;
    if (outOfRequests) {
      openPlans(status?.dailyLimit ?? 0);
      return;
    }
    setError("");
    setSending(true);
    const history: NinoHistoryTurn[] = turns.map((turn) => ({ role: turn.role, text: turn.text }));
    const userTurn: Turn = { id: ++turnId, role: "user", text: message };
    // No pedido rápido, cada pedido começa do zero; na conversa, o histórico segue junto.
    setTurns((current) => (mode === "box" ? [userTurn] : [...current, userTurn]));
    setDraft("");
    try {
      const reply = await sendNinoMessage({ enxovalId, message, mode, history: mode === "chat" ? history : [] });
      setTurns((current) => [...current, { id: ++turnId, role: "assistant", text: reply.text, proposals: reply.proposals }]);
      setStates((current) => {
        const next = { ...current };
        for (const proposal of reply.proposals) {
          next[proposal.id] = { phase: "open", categoryId: proposal.action.type === "create" ? proposal.action.category?.id : undefined };
          analytics.capture("nino_action", { tool: proposal.tool, outcome: "proposed", mode });
        }
        return next;
      });
      analytics.capture("nino_message", { mode, outcome: reply.proposals.length ? "proposal" : "answer", proposals: reply.proposals.length });
      if (status && reply.remainingToday !== status.remainingToday) onStatus({ ...status, remainingToday: reply.remainingToday });
    } catch (err) {
      setTurns((current) => current.filter((turn) => turn.id !== userTurn.id));
      setDraft(message);
      if (err instanceof ApiError && err.code === "LIMIT_REACHED_NINO") {
        if (status) onStatus({ ...status, remainingToday: 0 });
        onClose();
        analytics.capture("nino_message", { mode, outcome: "limit", proposals: 0 });
        return;
      }
      analytics.capture("nino_message", { mode, outcome: "error", proposals: 0 });
      setError(err instanceof Error ? err.message : "O Nino não conseguiu responder agora.");
    } finally {
      setSending(false);
      inputRef.current?.focus({ preventScroll: true });
    }
  };

  const openPlans = (limit: number) => {
    onClose();
    window.dispatchEvent(
      new CustomEvent<LimitReachedDetail>(LIMIT_REACHED_EVENT, {
        detail: { code: "LIMIT_REACHED_NINO", message: `Você já fez ${limit} pedidos ao Nino hoje.` },
      }),
    );
  };

  const confirm = async (proposal: NinoProposal) => {
    const state = states[proposal.id];
    if (!state || state.phase !== "open") return;
    if (proposal.action.type === "create" && !state.categoryId && !proposal.action.category && !proposal.action.newCategoryName) {
      setError("Escolha o ambiente antes de confirmar.");
      return;
    }
    setError("");
    setStates((current) => ({ ...current, [proposal.id]: { phase: "saving", categoryId: state.categoryId } }));
    try {
      const result = await onApply(proposal, mode, state.categoryId);
      setStates((current) => ({ ...current, [proposal.id]: { phase: "done", ...result } }));
    } catch (err) {
      setStates((current) => ({ ...current, [proposal.id]: { phase: "open", categoryId: state.categoryId } }));
      // Limite do plano: o convite para os planos já abriu (ver api.ts); a janela do Nino sai da frente.
      if (err instanceof ApiError && err.code?.startsWith("LIMIT_REACHED")) {
        onClose();
        return;
      }
      setError(err instanceof Error ? err.message : "Não deu para salvar agora.");
    }
  };

  const undo = async (proposal: NinoProposal) => {
    const state = states[proposal.id];
    if (state?.phase !== "done") return;
    try {
      await state.undo();
      setStates((current) => ({ ...current, [proposal.id]: { phase: "undone" } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não deu para desfazer.");
    }
  };

  const dismiss = (proposal: NinoProposal) => {
    setStates((current) => ({ ...current, [proposal.id]: { phase: "dismissed" } }));
    analytics.capture("nino_action", { tool: proposal.tool, outcome: "cancelled", mode });
  };

  const switchMode = (next: NinoMode) => {
    if (next === mode) return;
    setMode(next);
    setTurns([]);
    setError("");
  };

  // Proposta em cômodo trancado não entra no "Confirmar todos": o caminho dela é abrir os cômodos.
  const pending = turns
    .flatMap((turn) => turn.proposals ?? [])
    .filter((proposal) => states[proposal.id]?.phase === "open" && !proposal.lockedRoom);
  const openLockedRooms = () => {
    onClose();
    openLockedRoomPaywall("nino");
  };
  const isEmpty = turns.length === 0;

  return (
    <Dialog title="Pedir ao Nino" isOpen={Boolean(open)} onClose={onClose} className="nino-assistant-dialog">
      <div className="nino-assistant">
        <div className="nino-modes" role="tablist" aria-label="Jeito de pedir">
          {(["box", "chat"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={mode === value ? "active" : ""}
              onClick={() => switchMode(value)}
            >
              {value === "box" ? "Pedido rápido" : "Conversa"}
            </button>
          ))}
        </div>

        <div className="nino-thread" ref={listRef} aria-live="polite">
          {isEmpty ? (
            <div className="nino-empty">
              <Nino pose="wave" size={72} />
              <p>
                {mode === "box"
                  ? "Escreva do seu jeito. Eu preparo e você confirma antes de mudar a lista."
                  : "Pergunte sobre a sua lista ou peça uma mudança. Nada muda sem você confirmar."}
              </p>
              <div className="nino-suggestions">
                {SUGGESTIONS[mode].map((suggestion) => (
                  <button key={suggestion} type="button" onClick={() => void send(suggestion)} disabled={sending}>
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            turns.map((turn) => (
              <div key={turn.id} className={`nino-turn nino-turn-${turn.role}`}>
                <p className="nino-bubble">{turn.text}</p>
                {turn.proposals?.map((proposal) => (
                  <ProposalCard
                    key={proposal.id}
                    proposal={proposal}
                    state={states[proposal.id]}
                    categories={categories}
                    onCategory={(categoryId) =>
                      setStates((current) => ({ ...current, [proposal.id]: { phase: "open", categoryId } }))
                    }
                    onConfirm={() => void confirm(proposal)}
                    onLockedRoom={openLockedRooms}
                    onDismiss={() => dismiss(proposal)}
                    onUndo={() => void undo(proposal)}
                  />
                ))}
              </div>
            ))
          )}
          {sending && (
            <p className="nino-typing" role="status">
              O Nino está pensando…
            </p>
          )}
        </div>

        {pending.length > 1 && (
          <Button
            variant="brand"
            size="brand"
            type="button"
            className="button button-outline nino-confirm-all"
            onClick={() => pending.forEach((proposal) => void confirm(proposal))}
          >
            <Check size={17} aria-hidden="true" /> Confirmar os {pending.length}
          </Button>
        )}

        {error && (
          <p className="nino-error" role="alert">
            {error}
          </p>
        )}

        <form
          className="nino-composer"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <label className="sr-only" htmlFor="nino-message">
            Seu pedido ao Nino
          </label>
          <textarea
            id="nino-message"
            ref={inputRef}
            data-dialog-autofocus
            rows={1}
            maxLength={NINO_MAX_MESSAGE_LENGTH}
            value={draft}
            placeholder={mode === "box" ? "Ex.: comprei o sofá por 2.400" : "Pergunte ou peça algo"}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            disabled={sending}
          />
          <Button
            variant="brand"
            size="brand"
            type="submit"
            className="button button-dark nino-send"
            disabled={sending || !draft.trim()}
            aria-label="Enviar pedido ao Nino"
          >
            <ArrowUp size={18} aria-hidden="true" />
          </Button>
        </form>
        {remaining !== null && (
          <p className={`nino-quota${remaining <= 3 ? " is-low" : ""}`}>
            {outOfRequests ? (
              <>
                Os pedidos de hoje acabaram.{" "}
                <button type="button" className="text-button" onClick={() => openPlans(status?.dailyLimit ?? 0)}>
                  Conhecer os planos
                </button>
              </>
            ) : (
              `${remaining} ${remaining === 1 ? "pedido" : "pedidos"} ao Nino hoje no plano gratuito.`
            )}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function ProposalCard({
  proposal,
  state,
  categories,
  onCategory,
  onConfirm,
  onLockedRoom,
  onDismiss,
  onUndo,
}: {
  proposal: NinoProposal;
  state: ProposalState | undefined;
  categories: EnxovalCategory[];
  onCategory: (categoryId: string) => void;
  onConfirm: () => void;
  /** Proposta em cômodo trancado (plano gratuito): no lugar de "Confirmar", o convite para abrir os cômodos. */
  onLockedRoom: () => void;
  onDismiss: () => void;
  onUndo: () => void;
}) {
  if (!state || state.phase === "dismissed") return null;
  if (state.phase === "undone") {
    return <p className="nino-card-note">Desfeito. A lista voltou como estava.</p>;
  }
  if (state.phase === "done") {
    return (
      <div className="nino-card is-done">
        <p>
          <Check size={16} aria-hidden="true" /> {state.text}
        </p>
        <Button variant="brand" size="brand" type="button" className="button button-outline button-small" onClick={onUndo}>
          <Undo2 size={16} aria-hidden="true" /> Desfazer
        </Button>
      </div>
    );
  }
  const action = proposal.action;
  const needsCategory = action.type === "create" && !action.category && !action.newCategoryName;
  const options = proposal.categoryOptions?.length ? proposal.categoryOptions : categories.filter((category) => !category.locked);
  const saving = state.phase === "saving";
  return (
    <div className="nino-card" aria-busy={saving}>
      <p className="nino-card-summary">{proposal.summary}</p>
      {action.type === "create" && (action.priceCents !== null || action.quantity > 1 || action.status !== "researching") && (
        <p className="nino-card-details">
          {[
            action.quantity > 1 ? `${action.quantity} unidades` : "",
            action.priceCents !== null
              ? (action.priceCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
              : "",
            action.status === "bought" ? "comprado" : action.status === "received" ? "ganhei" : action.status === "owned" ? "já tenho" : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {proposal.warnings.map((warning) => (
        <p key={warning} className="nino-card-warning">
          <AlertTriangle size={15} aria-hidden="true" /> {warning}
        </p>
      ))}
      {needsCategory && !proposal.lockedRoom && (
        <fieldset className="nino-card-rooms">
          <legend>Em qual ambiente?</legend>
          <div>
            {options.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-pressed={state.categoryId === category.id}
                className={state.categoryId === category.id ? "active" : ""}
                onClick={() => onCategory(category.id)}
                disabled={saving}
              >
                {category.name}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <div className="nino-card-actions">
        {proposal.lockedRoom ? (
          <Button variant="brand" size="brand" type="button" className="button button-dark button-small" onClick={onLockedRoom}>
            <Lock size={16} aria-hidden="true" /> Abrir todos os cômodos
          </Button>
        ) : (
          <Button
            variant="brand"
            size="brand"
            type="button"
            className="button button-dark button-small"
            onClick={onConfirm}
            disabled={saving || (needsCategory && !state.categoryId)}
          >
            {saving ? "Salvando…" : "Confirmar"}
          </Button>
        )}
        <Button variant="brand" size="brand" type="button" className="button button-outline button-small" onClick={onDismiss} disabled={saving}>
          Agora não
        </Button>
      </div>
    </div>
  );
}
