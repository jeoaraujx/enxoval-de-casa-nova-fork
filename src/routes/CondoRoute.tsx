// Meu condomínio (/app/condominio): uma página por empreendimento, só para quem mora lá. Indicações de prestadores
// e listas de interesse para compra em grupo. O app não intermedeia pagamento nem mostra quem são os interessados.
import { useCallback, useEffect, useState } from 'react';
import { Button } from '../components/ui/button';
import { Building2, Check, HeartHandshake, Plus, Share2, ShieldCheck, Users } from '../components/icons';
import {
  CONDO_DEFAULT_NICKNAME,
  CONDO_SERVICES,
  condoPriceRangeLabel,
  condoServiceLabel,
  contactLink,
  type CondoDetail,
  type CondoEndorsement,
  type CondoInterestList,
  type CondoListResponse,
  type CondoRecommendation,
  type CondoService,
  type CondoTargetType,
} from '../../shared/condo';
import {
  addEndorsement,
  addRecommendation,
  closeInterestList,
  createCondo,
  createInterestList,
  deleteEndorsement,
  deleteInterestList,
  deleteRecommendation,
  fetchCondo,
  fetchCondos,
  joinCondo,
  leaveCondo,
  moderateCondoContent,
  regenerateCondoCode,
  reportCondoContent,
  toggleInterest,
  updateCondoMe,
} from '../condo/api';
import { clearPendingCondoInvite, pendingCondoInvite } from '../condo/invite';
import {
  ConfirmDialog,
  CreateCondoDialog,
  EndorseDialog,
  InterestListDialog,
  InviteDialog,
  JoinCondoDialog,
  LeaveCondoDialog,
  MeDialog,
  RecommendDialog,
  ReportDialog,
  Stars,
} from '../components/CondoDialogs';
import { CondoFloorPlans } from '../components/CondoFloorPlans';
import type { EnxovalCategory } from '../types';
import '../condo.css';

const ACTIVE_KEY = 'casamia.condoActive';
const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Ops, tropeçamos aqui. Tente de novo.');
const monthYear = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
const neighbors = (count: number) => (count === 1 ? '1 vizinho' : `${count} vizinhos`);

function readActive() {
  try { return window.localStorage.getItem(ACTIVE_KEY) ?? ''; } catch { return ''; }
}
function storeActive(id: string) {
  try { window.localStorage.setItem(ACTIVE_KEY, id); } catch { /* Sem armazenamento: abre o primeiro. */ }
}

type DialogState =
  | { kind: 'create' }
  | { kind: 'join'; code: string }
  | { kind: 'invite' }
  | { kind: 'me' }
  | { kind: 'leave' }
  | { kind: 'recommend' }
  | { kind: 'endorse'; recommendation: CondoRecommendation }
  | { kind: 'list' }
  | { kind: 'report'; targetType: CondoTargetType; targetId: string }
  | { kind: 'confirm'; title: string; text: string; confirmLabel: string; run: () => Promise<CondoDetail>; done: string }
  | null;

/** O enxoval aberto serve às "Medidas da planta" (compartilhar e copiar medidas); o resto da tela não depende dele. */
export default function CondoRoute({ enxovalId = null, categories = [] }: { enxovalId?: string | null; categories?: EnxovalCategory[] } = {}) {
  const [condos, setCondos] = useState<CondoListResponse | null>(null);
  const [activeId, setActiveId] = useState(readActive);
  const [detail, setDetail] = useState<CondoDetail | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [filter, setFilter] = useState<CondoService | 'all'>('all');
  const [attempt, setAttempt] = useState(0);

  // Lista de condomínios da pessoa; o convite pendente (link com ?codigo=) abre a entrada já preenchida.
  useEffect(() => {
    let alive = true;
    fetchCondos().then(response => {
      if (!alive) return;
      setCondos(response);
      setError('');
      setActiveId(current => response.condos.some(condo => condo.id === current) ? current : response.condos[0]?.id ?? '');
      const code = pendingCondoInvite();
      if (code) {
        clearPendingCondoInvite();
        setDialog({ kind: 'join', code });
      }
    }).catch(err => { if (alive) setError(errorText(err)); });
    return () => { alive = false; };
  }, [attempt]);

  useEffect(() => {
    if (!activeId) { setDetail(null); return; }
    let alive = true;
    storeActive(activeId);
    fetchCondo(activeId).then(next => { if (alive) { setDetail(next); setError(''); } })
      .catch(err => { if (alive) setError(errorText(err)); });
    return () => { alive = false; };
  }, [activeId]);

  /** Depois de criar, entrar ou sair, a lista de condomínios muda: busca de novo. */
  const refreshList = useCallback(async (selectId?: string) => {
    const response = await fetchCondos();
    setCondos(response);
    const next = selectId && response.condos.some(condo => condo.id === selectId) ? selectId : response.condos[0]?.id ?? '';
    setActiveId(next);
    if (!next) setDetail(null);
  }, []);

  const act = async (work: () => Promise<CondoDetail | void>, done?: string) => {
    setBusy(true);
    setStatus('');
    setError('');
    try {
      const next = await work();
      if (next) setDetail(next);
      if (done) setStatus(done);
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const close = () => setDialog(null);

  const onToggleInterest = async (list: CondoInterestList) => {
    if (!detail) return;
    const interested = !list.interested;
    setBusy(true);
    try {
      const result = await toggleInterest(detail.condo.id, list.id, interested);
      setDetail(current => current && {
        ...current,
        lists: current.lists.map(entry => entry.id === list.id ? { ...entry, ...result } : entry),
      });
      setError('');
      setStatus(result.interested ? 'Interesse marcado. Ninguém vê quem marcou, só quantos.' : 'Interesse desmarcado.');
    } catch (err) {
      setStatus('');
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!condos) {
    return (
      <div className="condo-page">
        {error
          ? <div className="form-error" role="alert">{error} <Button variant="outline" onClick={() => { setError(''); setAttempt(value => value + 1); }}>Tentar de novo</Button></div>
          : <p role="status" aria-live="polite">Abrindo o seu condomínio…</p>}
      </div>
    );
  }

  const canJoinMore = condos.condos.length < condos.maxCondos;
  const condo = detail?.condo;
  const isOrganizer = condo?.role === 'organizer';
  const services = CONDO_SERVICES.filter(service => detail?.recommendations.some(entry => entry.service === service.id));
  const visibleRecommendations = (detail?.recommendations ?? []).filter(entry => filter === 'all' || entry.service === filter);

  const dialogs = (
    <>
      {dialog?.kind === 'create' && <CreateCondoDialog busy={busy} onClose={close} onSubmit={async input => {
        setBusy(true);
        try {
          const created = await createCondo(input);
          setDetail(created);
          await refreshList(created.condo.id);
          close();
          setStatus('Página criada! Agora chame os vizinhos.');
          setDialog({ kind: 'invite' });
        } finally { setBusy(false); }
      }} />}
      {dialog?.kind === 'join' && <JoinCondoDialog busy={busy} initialCode={dialog.code} canJoin={canJoinMore} max={condos.maxCondos} onClose={close} onSubmit={async input => {
        setBusy(true);
        try {
          const joined = await joinCondo(input);
          setDetail(joined);
          await refreshList(joined.condo.id);
          close();
          setStatus(`Boas-vindas ao ${joined.condo.name}!`);
        } finally { setBusy(false); }
      }} />}
      {dialog?.kind === 'invite' && condo && <InviteDialog condo={condo} busy={busy} isOrganizer={isOrganizer} onClose={close}
        onRegenerate={() => act(() => regenerateCondoCode(condo.id), 'Código novo criado. O antigo não vale mais.')} />}
      {dialog?.kind === 'me' && condo && detail && <MeDialog me={detail.me} busy={busy} onClose={close} onSubmit={async input => {
        if (await act(() => updateCondoMe(condo.id, input), 'Pronto, guardamos.')) close();
      }} />}
      {dialog?.kind === 'leave' && condo && <LeaveCondoDialog name={condo.name} isOrganizer={isOrganizer} busy={busy} onClose={close} onConfirm={async () => {
        setBusy(true);
        try {
          await leaveCondo(condo.id);
          close();
          setStatus(`Você saiu do ${condo.name}.`);
          await refreshList();
        } catch (err) {
          close();
          setError(errorText(err));
        } finally { setBusy(false); }
      }} />}
      {dialog?.kind === 'recommend' && condo && <RecommendDialog busy={busy} onClose={close} onSubmit={async input => {
        setBusy(true);
        try {
          setDetail(await addRecommendation(condo.id, input));
          setFilter('all');
          close();
          setStatus('Indicação publicada. Obrigado por ajudar os vizinhos!');
        } finally { setBusy(false); }
      }} />}
      {dialog?.kind === 'endorse' && condo && <EndorseDialog providerName={dialog.recommendation.providerName} busy={busy} onClose={close} onSubmit={async input => {
        setBusy(true);
        try {
          setDetail(await addEndorsement(condo.id, dialog.recommendation.id, input));
          close();
          setStatus('Obrigado! Sua experiência ajuda quem ainda vai contratar.');
        } finally { setBusy(false); }
      }} />}
      {dialog?.kind === 'list' && condo && <InterestListDialog busy={busy} onClose={close} onSubmit={async input => {
        setBusy(true);
        try {
          setDetail(await createInterestList(condo.id, input));
          close();
          setStatus('Lista criada. Chame os vizinhos para marcar interesse.');
        } finally { setBusy(false); }
      }} />}
      {dialog?.kind === 'confirm' && <ConfirmDialog title={dialog.title} text={dialog.text} confirmLabel={dialog.confirmLabel} busy={busy} onClose={close}
        onConfirm={async () => { if (await act(dialog.run, dialog.done)) close(); }} />}
      {dialog?.kind === 'report' && condo && <ReportDialog busy={busy} onClose={close} onSubmit={async reason => {
        setBusy(true);
        try {
          await reportCondoContent(condo.id, { targetType: dialog.targetType, targetId: dialog.targetId, reason });
          close();
          setStatus('Denúncia enviada. A equipe do Casa Mia vai olhar com cuidado.');
        } finally { setBusy(false); }
      }} />}
    </>
  );

  // ---- Sem condomínio: convite para criar ou entrar ----
  if (condos.condos.length === 0) {
    return (
      <div className="condo-page">
        <section className="condo-hero condo-hero-empty" aria-labelledby="condo-empty-title">
          <span className="condo-hero-icon" aria-hidden="true"><Building2 size={26} /></span>
          <h2 id="condo-empty-title">Junte os vizinhos do seu prédio</h2>
          <p>Quem já contratou box, armário, tela ou instalador conta aqui o que achou. E vocês se juntam para pedir desconto em grupo. Só quem mora lá vê.</p>
          <div className="condo-hero-actions">
            <Button variant="brand" size="brand" className="button button-dark" onClick={() => setDialog({ kind: 'create' })}>
              Criar a página do meu condomínio
            </Button>
            <Button variant="brand" size="brand" className="button button-outline" onClick={() => setDialog({ kind: 'join', code: '' })}>
              Entrar com um código
            </Button>
          </div>
        </section>
        <ul className="condo-how" aria-label="Como funciona">
          <li><Users size={20} aria-hidden="true" /><span><strong>Só moradores.</strong> Entra quem recebe o código do condomínio.</span></li>
          <li><HeartHandshake size={20} aria-hidden="true" /><span><strong>Indicações que não somem.</strong> Diferente do grupo de mensagens, fica tudo organizado por serviço.</span></li>
          <li><ShieldCheck size={20} aria-hidden="true" /><span><strong>Sem exposição.</strong> Os vizinhos veem só o apelido que você escolher.</span></li>
        </ul>
        {status && <p className="condo-status" role="status">{status}</p>}
        {dialogs}
      </div>
    );
  }

  return (
    <div className="condo-page">
      {condos.condos.length > 1 && (
        <div className="condo-switch" role="group" aria-label="Seus condomínios">
          {condos.condos.map(entry => (
            <button key={entry.id} type="button" className="condo-chip" aria-pressed={entry.id === activeId} onClick={() => { setFilter('all'); setActiveId(entry.id); }}>
              {entry.name}
            </button>
          ))}
        </div>
      )}

      {error && !detail && <div className="form-error" role="alert">{error}</div>}

      {!detail || !condo ? (
        <p role="status" aria-live="polite">Abrindo o seu condomínio…</p>
      ) : (
        <>
          <section className="condo-hero" aria-labelledby="condo-title">
            <p className="condo-eyebrow">Meu condomínio</p>
            <h2 id="condo-title">{condo.name}</h2>
            <p>
              {neighbors(condo.memberCount)} por aqui{condo.city ? ` · ${condo.city}${condo.state ? `/${condo.state}` : ''}` : condo.state ? ` · ${condo.state}` : ''}.
              {' '}Só quem mora lá vê esta página.
            </p>
            <div className="condo-hero-actions">
              <Button variant="brand" size="brand" className="button button-dark" onClick={() => setDialog({ kind: 'invite' })}>
                <Share2 size={18} aria-hidden="true" /> Chamar vizinhos
              </Button>
            </div>
            <div className="condo-hero-links">
              <button type="button" className="condo-link-button" onClick={() => setDialog({ kind: 'me' })}>
                Você aparece como {detail.me.nickname || CONDO_DEFAULT_NICKNAME}
              </button>
              {canJoinMore && <button type="button" className="condo-link-button" onClick={() => setDialog({ kind: 'join', code: '' })}>Entrar em outro</button>}
              {canJoinMore && <button type="button" className="condo-link-button" onClick={() => setDialog({ kind: 'create' })}>Criar outro</button>}
              <button type="button" className="condo-link-button" onClick={() => setDialog({ kind: 'leave' })}>Sair</button>
            </div>
          </section>

          {error && <div className="form-error" role="alert">{error}</div>}
          {status && !error && <p className="condo-status" role="status">{status}</p>}

          <section className="condo-section" aria-labelledby="condo-recs-title">
            <div className="condo-section-head">
              <div>
                <h3 id="condo-recs-title">Indicações</h3>
                <p>Quem contratou e o que achou.</p>
              </div>
              <Button variant="brand" size="brand" className="button button-outline" onClick={() => setDialog({ kind: 'recommend' })}>
                <Plus size={17} aria-hidden="true" /> Indicar prestador
              </Button>
            </div>
            {services.length > 1 && (
              <div className="condo-chips" role="group" aria-label="Filtrar por serviço">
                <button type="button" className="condo-chip" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todos</button>
                {services.map(service => (
                  <button key={service.id} type="button" className="condo-chip" aria-pressed={filter === service.id} onClick={() => setFilter(service.id)}>
                    {service.label}
                  </button>
                ))}
              </div>
            )}
            {visibleRecommendations.length === 0 ? (
              <p className="condo-empty">Ainda não tem indicação por aqui. Contratou alguém bom? Conte para os vizinhos.</p>
            ) : (
              <ul className="condo-list">
                {visibleRecommendations.map(entry => (
                  <RecommendationRow key={entry.id} entry={entry} isOrganizer={isOrganizer} busy={busy}
                    onEndorse={() => setDialog({ kind: 'endorse', recommendation: entry })}
                    onDelete={() => setDialog({ kind: 'confirm', title: 'Apagar indicação?', text: `A indicação de ${entry.providerName} e os comentários de quem também contratou saem da página.`, confirmLabel: 'Apagar indicação', run: () => deleteRecommendation(condo.id, entry.id), done: 'Indicação apagada.' })}
                    onHide={hidden => void act(() => moderateCondoContent(condo.id, { targetType: 'recommendation', targetId: entry.id, hidden }), hidden ? 'Indicação ocultada.' : 'Indicação visível de novo.')}
                    onReport={() => setDialog({ kind: 'report', targetType: 'recommendation', targetId: entry.id })}
                    onDeleteEndorsement={endorsement => setDialog({ kind: 'confirm', title: 'Apagar seu comentário?', text: 'Sua nota e seu comentário saem desta indicação.', confirmLabel: 'Apagar', run: () => deleteEndorsement(condo.id, endorsement.id), done: 'Comentário apagado.' })}
                    onHideEndorsement={(endorsement, hidden) => void act(() => moderateCondoContent(condo.id, { targetType: 'endorsement', targetId: endorsement.id, hidden }), hidden ? 'Comentário ocultado.' : 'Comentário visível de novo.')}
                    onReportEndorsement={endorsement => setDialog({ kind: 'report', targetType: 'endorsement', targetId: endorsement.id })}
                  />
                ))}
              </ul>
            )}
          </section>

          <section className="condo-section" aria-labelledby="condo-lists-title">
            <div className="condo-section-head">
              <div>
                <h3 id="condo-lists-title">Compras em grupo</h3>
                <p>Marque interesse e veja quantos vizinhos querem o mesmo. A negociação com o prestador é combinada fora do app, e ninguém vê quem marcou.</p>
              </div>
              <Button variant="brand" size="brand" className="button button-outline" onClick={() => setDialog({ kind: 'list' })}>
                <Plus size={17} aria-hidden="true" /> Criar lista
              </Button>
            </div>
            {detail.lists.length === 0 ? (
              <p className="condo-empty">Nenhuma lista ainda. Tela de proteção, cortina, box: juntando vizinhos, o desconto costuma aparecer.</p>
            ) : (
              <ul className="condo-list">
                {detail.lists.map(list => (
                  <li key={list.id} className={`condo-item${list.closed ? ' is-closed' : ''}${list.hidden ? ' is-hidden' : ''}`}>
                    <p className="condo-meta">
                      {condoServiceLabel(list.service)}
                      {list.closed && <span className="condo-badge">Encerrada</span>}
                      {list.hidden && <span className="condo-badge">Oculta</span>}
                    </p>
                    <h4>{list.title}</h4>
                    {list.description && <p className="condo-text">{list.description}</p>}
                    <p className="condo-count"><strong>{list.interestCount}</strong> {list.interestCount === 1 ? 'vizinho interessado' : 'vizinhos interessados'}</p>
                    <div className="condo-item-actions">
                      {!list.closed && !list.hidden && (
                        <Button variant="brand" size="brand" className={`button ${list.interested ? 'button-outline condo-interested' : 'button-outline'}`}
                          aria-pressed={list.interested} disabled={busy} onClick={() => void onToggleInterest(list)}>
                          {list.interested ? <><Check size={17} aria-hidden="true" /> Interesse marcado</> : 'Tenho interesse'}
                        </Button>
                      )}
                      {list.mine && !list.closed && <button type="button" className="condo-link-button" disabled={busy} onClick={() => void act(() => closeInterestList(condo.id, list.id), 'Lista encerrada.')}>Encerrar lista</button>}
                      {list.mine && <button type="button" className="condo-link-button" disabled={busy} onClick={() => setDialog({ kind: 'confirm', title: 'Apagar lista?', text: `A lista ${list.title} e a contagem de interessados saem da página.`, confirmLabel: 'Apagar lista', run: () => deleteInterestList(condo.id, list.id), done: 'Lista apagada.' })}>Apagar</button>}
                      {isOrganizer && <button type="button" className="condo-link-button" disabled={busy} onClick={() => void act(() => moderateCondoContent(condo.id, { targetType: 'list', targetId: list.id, hidden: !list.hidden }), list.hidden ? 'Lista visível de novo.' : 'Lista ocultada.')}>{list.hidden ? 'Mostrar' : 'Ocultar'}</button>}
                      {!list.mine && <button type="button" className="condo-link-button" onClick={() => setDialog({ kind: 'report', targetType: 'list', targetId: list.id })}>Denunciar</button>}
                    </div>
                    <p className="condo-byline">por {list.authorName} · {monthYear(list.createdAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <CondoFloorPlans key={condo.id} condoId={condo.id} enxovalId={enxovalId} categories={categories} isOrganizer={isOrganizer}
            onStatus={text => { setError(''); setStatus(text); }} />
        </>
      )}
      {dialogs}
    </div>
  );
}

function ContactLine({ contact }: { contact: string }) {
  const link = contactLink(contact);
  return (
    <p className="condo-contact">
      <span className="condo-contact-label">Contato:</span>{' '}
      {link.href
        ? <a href={link.href} {...(link.kind === 'url' ? { target: '_blank', rel: 'noopener noreferrer nofollow ugc' } : {})}>{link.text}</a>
        : <span>{link.text}</span>}
    </p>
  );
}

function RecommendationRow({ entry, isOrganizer, busy, onEndorse, onDelete, onHide, onReport, onDeleteEndorsement, onHideEndorsement, onReportEndorsement }: {
  entry: CondoRecommendation; isOrganizer: boolean; busy: boolean;
  onEndorse: () => void; onDelete: () => void; onHide: (hidden: boolean) => void; onReport: () => void;
  onDeleteEndorsement: (endorsement: CondoEndorsement) => void;
  onHideEndorsement: (endorsement: CondoEndorsement, hidden: boolean) => void;
  onReportEndorsement: (endorsement: CondoEndorsement) => void;
}) {
  const endorsedByMe = entry.endorsements.some(endorsement => endorsement.mine);
  const hires = entry.endorsements.filter(endorsement => !endorsement.hidden).length + 1;
  return (
    <li className={`condo-item${entry.hidden ? ' is-hidden' : ''}`}>
      <p className="condo-meta">
        {condoServiceLabel(entry.service)}
        {entry.priceRange && <span className="condo-badge">{condoPriceRangeLabel(entry.priceRange)}</span>}
        {entry.hidden && <span className="condo-badge">Oculta</span>}
      </p>
      <h4>{entry.providerName}</h4>
      <p className="condo-rating">
        <Stars value={entry.averageRating} />
        <span>{entry.averageRating.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} · {hires === 1 ? '1 vizinho contratou' : `${hires} vizinhos contrataram`}</span>
      </p>
      {entry.comment && <p className="condo-text">{entry.comment}</p>}
      {entry.contact && <ContactLine contact={entry.contact} />}
      <p className="condo-byline">por {entry.authorName} · {monthYear(entry.createdAt)}</p>
      {entry.endorsements.length > 0 && (
        <ul className="condo-endorsements" aria-label="Também contrataram">
          {entry.endorsements.map(endorsement => (
            <li key={endorsement.id} className={endorsement.hidden ? 'is-hidden' : ''}>
              <p><strong>{endorsement.authorName}</strong> também contratou <Stars value={endorsement.rating} small />{endorsement.hidden && <span className="condo-badge">Oculto</span>}</p>
              {endorsement.comment && <p className="condo-text">{endorsement.comment}</p>}
              <div className="condo-item-actions">
                {endorsement.mine && <button type="button" className="condo-link-button" disabled={busy} onClick={() => onDeleteEndorsement(endorsement)}>Apagar</button>}
                {isOrganizer && <button type="button" className="condo-link-button" disabled={busy} onClick={() => onHideEndorsement(endorsement, !endorsement.hidden)}>{endorsement.hidden ? 'Mostrar' : 'Ocultar'}</button>}
                {!endorsement.mine && <button type="button" className="condo-link-button" onClick={() => onReportEndorsement(endorsement)}>Denunciar</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="condo-item-actions">
        {!entry.mine && !entry.hidden && !endorsedByMe && (
          <Button variant="brand" size="brand" className="button button-outline button-small" disabled={busy} onClick={onEndorse}>Também contratei</Button>
        )}
        {entry.mine && <button type="button" className="condo-link-button" disabled={busy} onClick={onDelete}>Apagar</button>}
        {isOrganizer && <button type="button" className="condo-link-button" disabled={busy} onClick={() => onHide(!entry.hidden)}>{entry.hidden ? 'Mostrar' : 'Ocultar'}</button>}
        {!entry.mine && <button type="button" className="condo-link-button" onClick={onReport}>Denunciar</button>}
      </div>
    </li>
  );
}
