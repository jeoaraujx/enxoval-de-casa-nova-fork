// "Medidas da planta" no Meu condomínio: quem já mediu o apartamento compartilha as medidas dos cômodos com os
// vizinhos da mesma planta, e quem chega depois copia cada cômodo da planta para um cômodo do próprio enxoval.
// Variação A: cartão de abertura macio quando ainda não há planta; depois, lista limpa. Diálogos pelo Dialog do app.
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from './Dialog';
import { Button } from './ui/button';
import { Ruler } from './icons';
import { ApiError } from '../api';
import { loadFit, openRoomMeasures, useFitState } from '../fit/store';
import { openLockedRoomPaywall } from '../lockedRooms';
import { copyFloorPlan, deleteFloorPlan, fetchFloorPlans, setFloorPlanHidden, shareFloorPlan } from '../condo/floorPlans';
import {
  FLOOR_PLAN_LIMITS,
  floorPlanNameError,
  suggestFloorPlanTarget,
  type CondoFloorPlan,
  type CondoFloorPlansResponse,
  type FloorPlanRoom,
} from '../../shared/condoFloorPlans';
import { SPACE_KIND_LABEL, cmNumberText, formatDimensions, type PortableSpace } from '../../shared/fit';
import type { EnxovalCategory } from '../types';
import '../condoFloorPlans.css';

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Ops, tropeçamos aqui. Tente de novo.');
const monthYear = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const SKIP = '';

interface Props {
  condoId: string;
  enxovalId: string | null;
  categories: EnxovalCategory[];
  isOrganizer: boolean;
  /** Recado na linha de status da página (o mesmo lugar dos outros avisos do condomínio). */
  onStatus: (text: string) => void;
}

type DialogState = { kind: 'share' } | { kind: 'copy'; plan: CondoFloorPlan } | { kind: 'delete'; plan: CondoFloorPlan } | null;

export function CondoFloorPlans({ condoId, enxovalId, categories, isOrganizer, onStatus }: Props) {
  const [data, setData] = useState<CondoFloorPlansResponse | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    fetchFloorPlans(condoId).then(next => { if (alive) { setData(next); setError(''); } })
      .catch(err => { if (alive) setError(errorText(err)); });
    return () => { alive = false; };
  }, [condoId]);

  // As medidas do enxoval aberto (o RoomMeasuresHost já carrega; aqui garante quando a tela abre direto).
  useEffect(() => { void loadFit(enxovalId); }, [enxovalId]);

  const close = () => setDialog(null);
  const run = async (work: () => Promise<CondoFloorPlansResponse>, done: string) => {
    setBusy(true);
    setError('');
    try {
      setData(await work());
      onStatus(done);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const plans = data?.plans ?? [];
  const mineCount = plans.filter(plan => plan.mine).length;
  const canShare = Boolean(data) && plans.length < (data?.maxPlans ?? 0) && mineCount < (data?.maxPerAuthor ?? 0);

  return (
    <section className="condo-section floor-plans" aria-labelledby="condo-plans-title">
      {plans.length === 0 ? (
        <div className="floor-plans-opening">
          <span className="floor-plans-icon" aria-hidden="true"><Ruler size={22} strokeWidth={1.7} /></span>
          <h3 id="condo-plans-title">Compartilhe as medidas da sua planta</h3>
          <p>Quem mora na mesma planta copia as medidas dos cômodos para o próprio enxoval e já sabe se a geladeira cabe no nicho antes de comprar.</p>
          <Button variant="brand" size="brand" className="button button-dark" disabled={!data} onClick={() => setDialog({ kind: 'share' })}>
            Compartilhar minhas medidas
          </Button>
        </div>
      ) : (
        <div className="condo-section-head">
          <div>
            <h3 id="condo-plans-title">Medidas da planta</h3>
            <p>Copie as medidas de quem mora na mesma planta. Elas somam às suas, sem apagar nada.</p>
          </div>
          {canShare && (
            <Button variant="brand" size="brand" className="button button-outline" onClick={() => setDialog({ kind: 'share' })}>
              Compartilhar as minhas
            </Button>
          )}
        </div>
      )}

      {error && <div className="form-error" role="alert">{error}</div>}
      {!data && !error && <p className="condo-empty" role="status">Buscando as plantas…</p>}

      {plans.length > 0 && (
        <ul className="condo-list">
          {plans.map(plan => (
            <li key={plan.id} className={`condo-item${plan.hidden ? ' is-hidden' : ''}`}>
              <p className="condo-meta">
                {plural(plan.rooms.length, 'cômodo', 'cômodos')} · {plural(plan.spaceCount, 'medida', 'medidas')}
                {plan.hidden && <span className="condo-badge">Oculta</span>}
              </p>
              <h4>{plan.name}</h4>
              <p className="condo-text">{plan.rooms.map(room => room.name).join(', ')}</p>
              <p className="condo-byline">por {plan.authorName} · {monthYear(plan.createdAt)}</p>
              <div className="condo-item-actions">
                {!plan.hidden && (
                  <Button variant="brand" size="brand" className="button button-outline button-small" disabled={busy}
                    onClick={() => setDialog({ kind: 'copy', plan })}>
                    Copiar para o meu enxoval
                  </Button>
                )}
                {plan.mine && <button type="button" className="condo-link-button" disabled={busy} onClick={() => setDialog({ kind: 'delete', plan })}>Apagar</button>}
                {isOrganizer && (
                  <button type="button" className="condo-link-button" disabled={busy}
                    onClick={() => void run(() => setFloorPlanHidden(condoId, plan.id, !plan.hidden), plan.hidden ? 'Planta visível de novo.' : 'Planta ocultada.')}>
                    {plan.hidden ? 'Mostrar' : 'Ocultar'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog?.kind === 'share' && (
        <ShareFloorPlanDialog enxovalId={enxovalId} categories={categories} busy={busy} onClose={close}
          onSubmit={async input => {
            setBusy(true);
            try {
              setData(await shareFloorPlan(condoId, input));
              close();
              onStatus('Planta compartilhada. Obrigado por ajudar os vizinhos!');
            } finally { setBusy(false); }
          }} />
      )}
      {dialog?.kind === 'copy' && (
        <CopyFloorPlanDialog plan={dialog.plan} enxovalId={enxovalId} categories={categories} busy={busy} onClose={close}
          onSubmit={async targets => {
            if (!enxovalId) return;
            setBusy(true);
            try {
              const result = await copyFloorPlan(condoId, dialog.plan.id, { enxovalId, targets });
              await loadFit(enxovalId, true);
              close();
              onStatus(result.added
                ? `${plural(result.added, 'medida copiada', 'medidas copiadas')} para o seu enxoval.${result.skipped ? ` ${plural(result.skipped, 'já existia e ficou', 'já existiam e ficaram')} como ${result.skipped === 1 ? 'estava' : 'estavam'}.` : ''}`
                : 'Você já tinha essas medidas. Nada mudou.');
            } finally { setBusy(false); }
          }} />
      )}
      {dialog?.kind === 'delete' && (
        <Dialog title="Apagar planta?" isOpen onClose={close} busy={busy} tone="danger" className="condo-dialog">
          <div className="condo-form">
            <p>A planta {dialog.plan.name} sai da página. Quem já copiou as medidas continua com elas.</p>
            <div className="condo-form-actions">
              <Button variant="brand" size="brand" className="button button-outline" disabled={busy} onClick={close}>Voltar</Button>
              <Button variant="brand" size="brand" className="button button-dark" disabled={busy}
                onClick={async () => { if (await run(() => deleteFloorPlan(condoId, dialog.plan.id), 'Planta apagada.')) close(); }}>
                Apagar planta
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}

/** "Cozinha 280 × 260 × 320 cm · Porta 80 × 210 cm" (porta: só largura e altura da passagem). */
const spaceSize = (space: PortableSpace) =>
  space.kind === 'porta' ? `${cmNumberText(space.widthCm)} × ${cmNumberText(space.heightCm)} cm` : formatDimensions(space);
const spacesSummary = (spaces: readonly PortableSpace[]) =>
  spaces.map(space => `${space.name || SPACE_KIND_LABEL[space.kind]} ${spaceSize(space)}`).join(' · ');

/** Escolhe os cômodos medidos, dá um nome à planta e revisa os nomes antes de mostrar aos vizinhos. */
function ShareFloorPlanDialog({ enxovalId, categories, busy, onClose, onSubmit }: {
  enxovalId: string | null; categories: EnxovalCategory[]; busy: boolean; onClose: () => void;
  onSubmit: (input: { name: string; rooms: FloorPlanRoom[] }) => Promise<void>;
}) {
  const { spaces, status } = useFitState();
  const measured = useMemo(() => categories
    .map(category => ({
      category,
      spaces: spaces.filter(space => space.categoryId === category.id)
        .map(({ kind, name, widthCm, heightCm, depthCm }): PortableSpace => ({ kind, name, widthCm, heightCm, depthCm })),
    }))
    .filter(entry => entry.spaces.length > 0)
    .slice(0, FLOOR_PLAN_LIMITS.rooms), [categories, spaces]);
  const [name, setName] = useState('');
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const chosen = measured.filter(entry => !skipped.has(entry.category.id));
  const firstOpen = categories.find(category => !category.locked) ?? categories[0];

  const submit = () => {
    setError('');
    const problem = floorPlanNameError(name);
    if (problem) { setError(problem); return; }
    if (!chosen.length) { setError('Escolha pelo menos um cômodo com medidas.'); return; }
    const rooms = chosen.map(entry => ({ name: (names[entry.category.id] ?? entry.category.name).trim().slice(0, FLOOR_PLAN_LIMITS.roomName), spaces: entry.spaces }));
    if (rooms.some(room => !room.name)) { setError('Dê um nome a cada cômodo escolhido.'); return; }
    onSubmit({ name, rooms }).catch(err => setError(errorText(err)));
  };

  return (
    <Dialog title="Compartilhar medidas da planta" isOpen onClose={onClose} busy={busy} className="condo-dialog floor-plans-dialog">
      <form className="condo-form" onSubmit={event => { event.preventDefault(); if (!busy) submit(); }} noValidate>
        <p>Vão só os nomes dos cômodos e as medidas. Nada de itens, preços, bloco ou unidade.</p>
        {!enxovalId ? (
          <p className="condo-hint">Crie seu enxoval e anote as medidas dos cômodos para compartilhar.</p>
        ) : status === 'loading' && measured.length === 0 ? (
          <p className="condo-hint" role="status">Buscando suas medidas…</p>
        ) : measured.length === 0 ? (
          <div className="floor-plans-nothing">
            <p className="condo-hint">Você ainda não anotou medidas. Anote as do cômodo, dos nichos e das portas e volte aqui.</p>
            {firstOpen && (
              <Button variant="brand" size="brand" type="button" className="button button-outline"
                onClick={() => { onClose(); openRoomMeasures(firstOpen.id, 'condo'); }}>
                Anotar medidas
              </Button>
            )}
          </div>
        ) : (
          <>
            <label htmlFor="floor-plan-name">Nome da planta</label>
            <input id="floor-plan-name" value={name} maxLength={FLOOR_PLAN_LIMITS.name} autoComplete="off"
              placeholder="Ex.: Final 03, 2 quartos" onChange={event => setName(event.target.value)} aria-describedby="floor-plan-name-hint" />
            <p id="floor-plan-name-hint" className="condo-hint">Use o final ou o tipo da planta. Não coloque nomes de pessoas.</p>
            <fieldset className="floor-plans-rooms">
              <legend>Cômodos com medidas</legend>
              {measured.map(entry => {
                const on = !skipped.has(entry.category.id);
                const inputId = `floor-plan-room-${entry.category.id}`;
                return (
                  <div key={entry.category.id} className={`floor-plans-room${on ? '' : ' is-off'}`}>
                    <label className="condo-check">
                      <input type="checkbox" checked={on} onChange={event => setSkipped(current => {
                        const next = new Set(current);
                        if (event.target.checked) next.delete(entry.category.id);
                        else next.add(entry.category.id);
                        return next;
                      })} />
                      <span>{entry.category.name} <small>{plural(entry.spaces.length, 'medida', 'medidas')}</small></span>
                    </label>
                    <p className="floor-plans-spaces">{spacesSummary(entry.spaces)}</p>
                    {on && (
                      <div className="floor-plans-room-name">
                        <label htmlFor={inputId}>Nome na planta</label>
                        <input id={inputId} value={names[entry.category.id] ?? entry.category.name} maxLength={FLOOR_PLAN_LIMITS.roomName}
                          autoComplete="off" onChange={event => setNames(current => ({ ...current, [entry.category.id]: event.target.value }))} />
                      </div>
                    )}
                  </div>
                );
              })}
            </fieldset>
          </>
        )}
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="condo-form-actions">
          <Button variant="brand" size="brand" type="button" className="button button-outline" disabled={busy} onClick={onClose}>Voltar</Button>
          {measured.length > 0 && (
            <Button variant="brand" size="brand" type="submit" className="button button-dark" disabled={busy || !chosen.length}>
              {busy ? 'Enviando…' : 'Compartilhar planta'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}

/** Um seletor por cômodo da planta: para qual cômodo do enxoval vão as medidas (sugestão pelo nome). */
function CopyFloorPlanDialog({ plan, enxovalId, categories, busy, onClose, onSubmit }: {
  plan: CondoFloorPlan; enxovalId: string | null; categories: EnxovalCategory[]; busy: boolean; onClose: () => void;
  onSubmit: (targets: { room: number; categoryId: string }[]) => Promise<void>;
}) {
  const [choice, setChoice] = useState<string[]>(() => plan.rooms.map(room => suggestFloorPlanTarget(room.name, categories) ?? SKIP));
  const [error, setError] = useState('');
  const hasLocked = categories.some(category => category.locked);
  const targets = choice.flatMap((categoryId, room) => (categoryId ? [{ room, categoryId }] : []));

  const submit = () => {
    setError('');
    if (!targets.length) { setError('Escolha pelo menos um cômodo do seu enxoval.'); return; }
    onSubmit(targets).catch(err => {
      // Cômodo trancado: o convite aos planos já abriu pelo código do erro; aqui só explica.
      setError(err instanceof ApiError && err.code === 'LIMIT_REACHED_LOCKED_ROOM'
        ? 'Um dos cômodos escolhidos está trancado no plano gratuito. Escolha um cômodo aberto ou abra a casa toda.'
        : errorText(err));
    });
  };

  return (
    <Dialog title="Copiar medidas da planta" isOpen onClose={onClose} busy={busy} className="condo-dialog floor-plans-dialog">
      <form className="condo-form" onSubmit={event => { event.preventDefault(); if (!busy) submit(); }} noValidate>
        <p className="condo-dialog-lead">{plan.name}</p>
        {!enxovalId || categories.length === 0 ? (
          <p className="condo-hint">Crie seu enxoval com os cômodos da casa para copiar as medidas.</p>
        ) : (
          <>
            <p className="condo-hint">Escolha para onde vai cada cômodo. As medidas somam às que você já tem; se já houver uma com o mesmo nome, fica a sua.</p>
            {plan.rooms.map((room, index) => {
              const id = `floor-plan-copy-${index}`;
              return (
                <div key={room.name} className="floor-plans-copy-row">
                  <label htmlFor={id}>
                    {room.name} <small>{plural(room.spaces.length, 'medida', 'medidas')}</small>
                  </label>
                  <p className="floor-plans-spaces">{spacesSummary(room.spaces)}</p>
                  <select id={id} value={choice[index]} disabled={busy}
                    onChange={event => setChoice(current => current.map((value, position) => (position === index ? event.target.value : value)))}>
                    <option value={SKIP}>Não copiar</option>
                    {categories.map(category => (
                      <option key={category.id} value={category.id} disabled={category.locked}>
                        {category.locked ? `${category.name} (trancado)` : category.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
            {hasLocked && (
              <div className="floor-plans-locked">
                <p className="condo-hint">Cômodos trancados no plano gratuito não recebem medidas.</p>
                <button type="button" className="condo-link-button" onClick={() => openLockedRoomPaywall('floor_plan')}>Abrir todos os cômodos</button>
              </div>
            )}
          </>
        )}
        {error && <div className="form-error" role="alert">{error}</div>}
        <div className="condo-form-actions">
          <Button variant="brand" size="brand" type="button" className="button button-outline" disabled={busy} onClick={onClose}>Voltar</Button>
          {enxovalId && categories.length > 0 && (
            <Button variant="brand" size="brand" type="submit" className="button button-dark" disabled={busy || !targets.length}>
              {busy ? 'Copiando…' : targets.length ? `Copiar ${plural(targets.length, 'cômodo', 'cômodos')}` : 'Copiar medidas'}
            </Button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
