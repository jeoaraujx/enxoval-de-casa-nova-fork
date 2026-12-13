import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import QRCode from "qrcode";
import { fetchHousewarming, reserveHousewarmingQuotas, splitHousewarmingItem, unsplitHousewarmingItem, updateItem } from "../api";
import type { HousewarmingEntry, HousewarmingManagement, PublicHousewarming } from "../housewarming";
import {
  formatQuotaMoney as money,
  parseQuotaValue,
  QUOTA_LIMITS,
  quotaAmountCents,
  quotaPlanFromCount,
  quotaPlanFromValue,
  type PublicQuota,
  type QuotaReservationResult,
} from "../housewarmingQuotas";
import type { EnxovalItem } from "../types";
import { Dialog } from "./Dialog";
import { Copy, Minus, PackageCheck, PiggyBank, Plus } from "./icons";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import "../housewarmingQuotas.css";

const failure = (error: unknown) => (error instanceof Error ? error.message : "Ops, tropeçamos aqui. Tente de novo.");
const cotas = (count: number) => `${count} ${count === 1 ? "cota" : "cotas"}`;

/** Linha da caixa de recados para uma reserva de cotas ("reservou 2 cotas de Geladeira (R$ 600,00)"). */
export function quotaInboxText(entry: HousewarmingEntry) {
  if (entry.kind !== "reservation" || !entry.quotas) return null;
  return ` reservou ${cotas(entry.quotas)} de ${entry.itemName ?? "um presente"}${entry.amountCents ? ` (${money(entry.amountCents)})` : ""}`;
}

/** Barra de progresso das cotas; sem animação (respeita quem prefere menos movimento por padrão). */
function QuotaProgress({ taken, count, label }: { taken: number; count: number; label: string }) {
  return (
    <div className="quota-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={count} aria-valuenow={taken}>
      <span style={{ width: `${Math.round((taken / count) * 100)}%` }} />
    </div>
  );
}

// ───────────────────────────── página pública (convidados) ─────────────────────────────

/** "Faltam 6 de 10 cotas · R$ 300,00 cada", no cartão do presente. */
export function QuotaGiftInfo({ quota }: { quota: PublicQuota }) {
  const taken = quota.count - quota.remaining;
  return (
    <div className="quota-gift-info">
      <p>
        {quota.remaining === 0
          ? `Todas as ${quota.count} cotas foram reservadas`
          : `Faltam ${quota.remaining} de ${quota.count} cotas · ${money(quota.valueCents)} cada`}
      </p>
      <QuotaProgress taken={taken} count={quota.count} label={`${taken} de ${quota.count} cotas reservadas`} />
    </div>
  );
}

type GuestItem = PublicHousewarming["items"][number] & { quota: PublicQuota };

/** Reserva de cotas pelo convidado: escolhe quantas, deixa nome e recado e já recebe o Pix com o valor certo. */
export function QuotaGuestForm({ slug, item, onSent, onClose }: {
  slug: string; item: GuestItem; onSent: (message: string) => void; onClose: () => void;
}) {
  const { quota } = item;
  const taken = quota.count - quota.remaining;
  const [quotas, setQuotas] = useState(1);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<QuotaReservationResult | null>(null);
  const requestId = useRef(crypto.randomUUID());
  const amount = quotaAmountCents(quota, taken, quotas) ?? 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setResult(await reserveHousewarmingQuotas(slug, { requestId: requestId.current, itemId: item.id, quotas, name, email, message }));
    } catch (err) {
      setError(failure(err));
      // Outra pessoa pode ter levado as cotas: a próxima tentativa é um pedido novo, com o número atualizado.
      requestId.current = crypto.randomUUID();
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    if (result) onSent(`${cotas(result.quotas)} de ${item.name} reservada${result.quotas === 1 ? "" : "s"}. Obrigado pelo carinho!`);
    else onClose();
  };

  return (
    <Dialog title={result ? "Agora é só fazer o Pix" : `Dar cotas de ${item.name}`} isOpen onClose={close} busy={busy} className="housewarming-dialog quota-dialog">
      {result ? (
        <QuotaPixResult result={result} itemName={item.name} onDone={close} />
      ) : (
        <form className="housewarming-form quota-form" onSubmit={submit}>
          <section className="quota-opening">
            <h3>{quota.remaining === 1 ? "Falta só 1 cota" : `Faltam ${quota.remaining} de ${quota.count} cotas`}</h3>
            <p>Cada cota é {money(quota.valueCents)}. Escolha quantas quer dar: o Pix já sai com o valor certo.</p>
          </section>
          <div className="quota-stepper" role="group" aria-label="Quantas cotas">
            <Button type="button" variant="outline" aria-label="Uma cota a menos" disabled={busy || quotas <= 1} onClick={() => setQuotas((value) => Math.max(1, value - 1))}>
              <Minus size={18} aria-hidden="true" />
            </Button>
            <output aria-live="polite">
              <strong>{cotas(quotas)}</strong>
              <span>{money(amount)}</span>
            </output>
            <Button type="button" variant="outline" aria-label="Uma cota a mais" disabled={busy || quotas >= quota.remaining} onClick={() => setQuotas((value) => Math.min(quota.remaining, value + 1))}>
              <Plus size={18} aria-hidden="true" />
            </Button>
          </div>
          {taken + quotas === quota.count && quota.lastValueCents !== quota.valueCents && (
            <small>Você fecha o presente: a última cota é de {money(quota.lastValueCents)}, para a conta bater com o preço.</small>
          )}
          <label>Seu nome<Input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} disabled={busy} /></label>
          <label>Seu e-mail<Input required type="email" maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} /></label>
          <label>Seu recado <span>(opcional)</span><Textarea maxLength={500} rows={3} value={message} onChange={(event) => setMessage(event.target.value)} disabled={busy} /></label>
          <small>Seu nome, e-mail e recado ficam visíveis apenas para os moradores. <a href="/privacidade" target="_blank" rel="noopener noreferrer">Como cuidamos dos seus dados</a>.</small>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="housewarming-actions">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Voltar</Button>
            <Button type="submit" variant="brand" size="brand" className="button button-dark" disabled={busy}>
              {busy ? "Reservando…" : `Reservar e pagar ${money(amount)}`}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

function QuotaPixResult({ result, itemName, onDone }: { result: QuotaReservationResult; itemName: string; onDone: () => void }) {
  const [qr, setQr] = useState("");
  const [status, setStatus] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(result.pix.payload, { width: 240, margin: 4, errorCorrectionLevel: "M" })
      .then((url) => { if (alive) setQr(url); })
      .catch(() => { if (alive) setStatus("Use o código copia e cola abaixo."); });
    return () => { alive = false; };
  }, [result.pix.payload]);
  return (
    <div className="quota-pix">
      <section className="quota-opening">
        <h3>{cotas(result.quotas)} de {itemName} guardada{result.quotas === 1 ? "" : "s"} para você</h3>
        <p>
          Faça um Pix de <strong>{money(result.amountCents)}</strong> para <strong>{result.pix.receiverName}</strong>. O valor já está no código.
        </p>
        <Button
          type="button"
          variant="brand"
          size="brand"
          className="button button-dark"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(result.pix.payload);
              setStatus("Código copiado. Abra o Pix copia e cola no seu banco.");
            } catch {
              field.current?.focus();
              field.current?.select();
              setStatus("Selecione e copie o código abaixo.");
            }
          }}
        >
          <Copy size={18} aria-hidden="true" /> Copiar código Pix
        </Button>
        {status && <p role="status" className="housewarming-pix-status">{status}</p>}
      </section>
      {qr ? <img src={qr} width={240} height={240} alt={`QR Code Pix de ${money(result.amountCents)}`} /> : !status && <p role="status">Preparando QR Code…</p>}
      <label>Código Pix copia e cola<Textarea ref={field} value={result.pix.payload} readOnly rows={3} onFocus={(event) => event.target.select()} /></label>
      <small>Confira o valor e o favorecido no banco antes de confirmar. O Casa Mia não recebe o dinheiro nem confirma a transferência.</small>
      <div className="housewarming-actions">
        <Button type="button" variant="outline" onClick={onDone}>Pronto</Button>
      </div>
    </div>
  );
}

// ───────────────────────────── moradores ─────────────────────────────

type SplitMode = "count" | "value";

/**
 * Seção "Presentes em cotas" do Chá (só quem criou o enxoval divide). Divide um presente com preço em 2 a 20 cotas,
 * mostra quem reservou e libera desfazer enquanto ninguém reservou.
 */
export function HousewarmingQuotaManager({ enxovalId, data, items, canEdit, busy, onAction, onUpdated, onSavedItem, onOpenPix }: {
  enxovalId: string;
  data: HousewarmingManagement;
  items: EnxovalItem[];
  canEdit: boolean;
  busy: boolean;
  /** Mesmo fluxo de ações da tela do Chá (trava, erro e aviso). */
  onAction: (work: () => Promise<void>) => Promise<void>;
  onUpdated: (next: HousewarmingManagement, status: string) => void;
  onSavedItem: (item: EnxovalItem) => void;
  onOpenPix: () => void;
}) {
  const [isSplitOpen, setIsSplitOpen] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const summaries = data.quotas ?? [];
  const savedIds = new Set(data.itemIds);
  const splitIds = new Set(summaries.map((summary) => summary.itemId));
  const wholeReserved = new Set(
    data.inbox.filter((entry) => entry.kind === "reservation" && !entry.cancelledAt && !entry.quotas && entry.itemId).map((entry) => entry.itemId!),
  );
  const eligible = items.filter((item) =>
    savedIds.has(item.id) && !splitIds.has(item.id) && !wholeReserved.has(item.id) && item.status === "researching"
    && item.priceCents !== null && item.priceCents >= QUOTA_LIMITS.minCount * QUOTA_LIMITS.minValueCents);
  const hasList = Boolean(data.list);
  const hasPix = Boolean(data.list?.pix);
  const itemById = new Map(items.map((item) => [item.id, item]));

  if (!canEdit && !summaries.length) return null;

  return (
    <section className="quota-manager" aria-labelledby="quota-manager-title">
      <div className="quota-opening">
        <span className="quota-opening-icon" aria-hidden="true"><PiggyBank size={22} strokeWidth={1.6} /></span>
        <h3 id="quota-manager-title">Presentes em cotas</h3>
        <p>
          {!hasList
            ? "Salve o convite e divida um presente grande, como a geladeira, em partes que cada convidado paga por Pix."
            : !hasPix
              ? "Para dividir um presente em cotas, ative o Pix: cada convidado paga a parte dele direto para vocês."
              : summaries.length
                ? "Cada convidado escolhe quantas cotas quer dar e recebe o Pix com o valor certo."
                : "Divida um presente grande, como a geladeira, em partes que cada convidado paga por Pix."}
        </p>
        {canEdit && hasList && !hasPix && (
          <Button type="button" variant="brand" size="brand" className="button button-dark" onClick={onOpenPix}>Ativar o Pix</Button>
        )}
        {canEdit && hasList && hasPix && (
          <>
            <Button type="button" variant="brand" size="brand" className="button button-dark" disabled={busy || !eligible.length} onClick={() => setIsSplitOpen(true)}>
              Dividir um presente
            </Button>
            {!eligible.length && (
              <small>Escolha presentes com preço de pelo menos {money(QUOTA_LIMITS.minCount * QUOTA_LIMITS.minValueCents)} e salve o convite para dividir.</small>
            )}
          </>
        )}
      </div>

      {summaries.length > 0 && (
        <ul className="quota-list">
          {summaries.map((summary) => {
            const item = itemById.get(summary.itemId);
            const complete = summary.reservedQuotas >= summary.count;
            return (
              <li key={summary.itemId} className="quota-row">
                <div className="quota-row-head">
                  <strong>{summary.itemName}</strong>
                  <span>{money(summary.totalCents)}</span>
                </div>
                <p className="quota-row-meta">
                  {summary.reservedQuotas} de {cotas(summary.count)} reservadas · {money(summary.valueCents)} cada
                  {summary.lastValueCents !== summary.valueCents ? ` (a última, ${money(summary.lastValueCents)})` : ""}
                </p>
                <QuotaProgress taken={summary.reservedQuotas} count={summary.count} label={`${summary.reservedQuotas} de ${summary.count} cotas de ${summary.itemName} reservadas`} />
                {summary.itemPriceCents !== null && summary.itemPriceCents !== summary.totalCents && (
                  <small>O preço do item mudou para {money(summary.itemPriceCents)}. As cotas seguem o valor de quando foram criadas.</small>
                )}
                {summary.reservations.length > 0 && (
                  <ul className="quota-people">
                    {summary.reservations.map((reservation) => (
                      <li key={reservation.id}>
                        <span><strong>{reservation.name}</strong> · {cotas(reservation.quotas)} · {money(reservation.amountCents)}</span>
                        {reservation.message && <blockquote>{reservation.message}</blockquote>}
                      </li>
                    ))}
                  </ul>
                )}
                {canEdit && (
                  <div className="housewarming-actions">
                    {complete && item?.status === "researching" && (
                      <Button variant="outline" disabled={busy} onClick={() => void onAction(async () => {
                        const saved = await updateItem(summary.itemId, { status: "received" });
                        onSavedItem(saved);
                        onUpdated(await fetchHousewarming(enxovalId), "Presente recebido. O carinho já ficou guardado no item.");
                      })}>
                        <PackageCheck size={17} aria-hidden="true" /> Já recebi este presente
                      </Button>
                    )}
                    {summary.reservedQuotas === 0 ? (
                      <Button variant="ghost" disabled={busy} onClick={() => setRemoving(summary.itemId)}>Desfazer divisão</Button>
                    ) : !complete && (
                      <small>Com reservas, as cotas ficam travadas. Para mudar, libere as reservas em Recados e reservas.</small>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {isSplitOpen && (
        <SplitDialog
          enxovalId={enxovalId}
          eligible={eligible}
          onClose={() => setIsSplitOpen(false)}
          onSaved={(next, status) => { setIsSplitOpen(false); onUpdated(next, status); }}
        />
      )}

      <Dialog title="Desfazer a divisão?" isOpen={Boolean(removing)} onClose={() => setRemoving(null)} busy={busy}>
        <div className="quota-confirm">
          <p>O presente volta a ser reservado inteiro por uma pessoa só. Você pode dividir de novo quando quiser.</p>
          <div className="housewarming-actions">
            <Button variant="outline" disabled={busy} onClick={() => setRemoving(null)}>Manter as cotas</Button>
            <Button variant="brand" size="brand" className="button button-dark" disabled={busy} onClick={() => void onAction(async () => {
              const next = await unsplitHousewarmingItem(enxovalId, removing!);
              setRemoving(null);
              onUpdated(next, "Divisão desfeita. O presente voltou a ser inteiro.");
            })}>Desfazer divisão</Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}

function SplitDialog({ enxovalId, eligible, onClose, onSaved }: {
  enxovalId: string;
  eligible: EnxovalItem[];
  onClose: () => void;
  onSaved: (next: HousewarmingManagement, status: string) => void;
}) {
  const [itemId, setItemId] = useState(() => [...eligible].sort((a, b) => (b.priceCents ?? 0) - (a.priceCents ?? 0))[0]?.id ?? "");
  const [mode, setMode] = useState<SplitMode>("count");
  const [count, setCount] = useState(5);
  const [valueText, setValueText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const item = eligible.find((entry) => entry.id === itemId);
  const total = item?.priceCents ?? 0;
  const valueCents = parseQuotaValue(valueText);
  const planned = useMemo(() => {
    if (!item) return null;
    if (mode === "count") return quotaPlanFromCount(total, count);
    return valueCents === null ? null : quotaPlanFromValue(total, valueCents);
  }, [item, mode, total, count, valueCents]);
  // Sem strictNullChecks o TypeScript não estreita a união pelo "ok"; o "in" resolve.
  const plan = planned && "plan" in planned ? planned.plan : null;
  const planError = planned && "error" in planned ? planned.error : "";
  const maxCount = Math.min(QUOTA_LIMITS.maxCount, Math.floor(total / QUOTA_LIMITS.minValueCents));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !plan || !item) return;
    setBusy(true);
    setError("");
    try {
      const next = await splitHousewarmingItem(enxovalId, item.id, mode === "count" ? { count: plan.count } : { valueCents: plan.valueCents });
      onSaved(next, `${item.name} agora está em ${cotas(plan.count)}. Os convidados já veem no convite.`);
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="Dividir em cotas" isOpen onClose={onClose} busy={busy} className="quota-dialog">
      <form className="quota-form" onSubmit={submit}>
        <label>
          Presente
          <select value={itemId} onChange={(event) => { setItemId(event.target.value); setError(""); }} disabled={busy}>
            {eligible.map((entry) => (
              <option key={entry.id} value={entry.id}>{entry.name} · {money(entry.priceCents ?? 0)}</option>
            ))}
          </select>
        </label>
        <div className="quota-mode" role="group" aria-label="Como dividir">
          <Button type="button" variant="outline" aria-pressed={mode === "count"} onClick={() => setMode("count")} disabled={busy}>Número de cotas</Button>
          <Button type="button" variant="outline" aria-pressed={mode === "value"} onClick={() => setMode("value")} disabled={busy}>Valor por cota</Button>
        </div>
        {mode === "count" ? (
          <div className="quota-stepper" role="group" aria-label="Número de cotas">
            <Button type="button" variant="outline" aria-label="Uma cota a menos" disabled={busy || count <= QUOTA_LIMITS.minCount} onClick={() => setCount((value) => Math.max(QUOTA_LIMITS.minCount, value - 1))}>
              <Minus size={18} aria-hidden="true" />
            </Button>
            <output aria-live="polite"><strong>{cotas(count)}</strong></output>
            <Button type="button" variant="outline" aria-label="Uma cota a mais" disabled={busy || count >= maxCount} onClick={() => setCount((value) => Math.min(maxCount, value + 1))}>
              <Plus size={18} aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <label>
            Valor de cada cota
            <Input inputMode="decimal" placeholder="Ex.: 150,00" value={valueText} onChange={(event) => setValueText(event.target.value.slice(0, 16))} disabled={busy} />
          </label>
        )}
        <section className="quota-opening quota-preview" aria-live="polite">
          {plan ? (
            <>
              <h3>{plan.lastValueCents === plan.valueCents ? `${cotas(plan.count)} de ${money(plan.valueCents)}` : `${cotas(plan.count - 1)} de ${money(plan.valueCents)} e a última de ${money(plan.lastValueCents)}`}</h3>
              <p>Somam {money(plan.totalCents)}. Depois da primeira reserva, as cotas ficam travadas.</p>
            </>
          ) : (
            <p>{planError || (mode === "value" ? "Digite o valor de cada cota para ver a divisão." : "Escolha o presente para ver a divisão.")}</p>
          )}
          <Button type="submit" variant="brand" size="brand" className="button button-dark" disabled={busy || !plan}>
            {busy ? "Dividindo…" : plan ? `Dividir em ${cotas(plan.count)}` : "Dividir em cotas"}
          </Button>
        </section>
        {error && <p className="form-error" role="alert">{error}</p>}
      </form>
    </Dialog>
  );
}
