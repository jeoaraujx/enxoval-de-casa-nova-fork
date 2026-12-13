// Janelas da tela Meu condomínio. Todas usam o Dialog do app (vira gaveta no celular). Campos com 16 px de fonte
// (o iPhone não dá zoom) e textos tratados como texto: nada de HTML vindo de quem escreveu.
import { useState, type FormEvent, type ReactNode } from 'react';
import { Dialog } from './Dialog';
import { Button } from './ui/button';
import { Copy, Share2 } from './icons';
import { capture } from '../analytics';
import {
  CONDO_LIMITS,
  CONDO_PRICE_RANGES,
  CONDO_REPORT_REASONS,
  CONDO_SERVICES,
  UF_LIST,
  contactError,
  formatInviteCode,
  normalizeInviteCode,
  type CondoMe,
  type CondoPriceRange,
  type CondoReportReason,
  type CondoService,
  type CondoSummary,
} from '../../shared/condo';
import { condoInviteText, condoInviteUrl, whatsappShareUrl } from '../condo/invite';
import type { RecommendationInput } from '../condo/api';

const errorText = (error: unknown) => (error instanceof Error ? error.message : 'Ops, tropeçamos aqui. Tente de novo.');

/** Formulário com envio, erro e botões padrão (contorno para voltar, terracota para a ação principal). */
function DialogForm({ busy, error, submitLabel, onClose, onSubmit, children, disabled }: {
  busy: boolean; error: string; submitLabel: string; onClose: () => void; onSubmit: () => void; children: ReactNode; disabled?: boolean;
}) {
  return (
    <form className="condo-form" onSubmit={(event: FormEvent) => { event.preventDefault(); if (!busy) onSubmit(); }} noValidate>
      {children}
      {error && <div className="form-error" role="alert">{error}</div>}
      <div className="condo-form-actions">
        <Button variant="brand" size="brand" type="button" className="button button-outline" disabled={busy} onClick={onClose}>Voltar</Button>
        <Button variant="brand" size="brand" type="submit" className="button button-dark" disabled={busy || disabled}>{busy ? 'Enviando…' : submitLabel}</Button>
      </div>
    </form>
  );
}

function useSubmit(onSubmit: () => Promise<void>) {
  const [error, setError] = useState('');
  const submit = () => {
    setError('');
    onSubmit().catch(err => setError(errorText(err)));
  };
  return { error, setError, submit };
}

function Counter({ value, max }: { value: string; max: number }) {
  return <span className={`condo-counter${value.length >= max ? ' is-full' : ''}`} aria-hidden="true">{value.length}/{max}</span>;
}

/** Estrelas só para ver; o número vai no rótulo para leitores de tela. */
export function Stars({ value, small = false }: { value: number; small?: boolean }) {
  const rounded = Math.round(value);
  return (
    <span className={`condo-stars${small ? ' is-small' : ''}`} role="img" aria-label={`Nota ${value.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} de 5`}>
      {[1, 2, 3, 4, 5].map(star => <span key={star} aria-hidden="true" className={star <= rounded ? 'is-on' : ''}>★</span>)}
    </span>
  );
}

function RatingField({ value, onChange, legend = 'Sua nota' }: { value: number; onChange: (value: number) => void; legend?: string }) {
  return (
    <fieldset className="condo-rating-field">
      <legend>{legend}</legend>
      <div role="radiogroup" aria-label={legend}>
        {[1, 2, 3, 4, 5].map(star => (
          <button key={star} type="button" role="radio" aria-checked={value === star} aria-label={`${star} de 5`}
            className={star <= value ? 'is-on' : ''} onClick={() => onChange(star)}>
            <span aria-hidden="true">★</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function ServiceSelect({ id, value, onChange }: { id: string; value: string; onChange: (value: CondoService | '') => void }) {
  return (
    <select id={id} value={value} onChange={event => onChange(event.target.value as CondoService | '')} required>
      <option value="">Escolha o serviço</option>
      {CONDO_SERVICES.map(service => <option key={service.id} value={service.id}>{service.label}</option>)}
    </select>
  );
}

export function CreateCondoDialog({ busy, onClose, onSubmit }: {
  busy: boolean; onClose: () => void; onSubmit: (input: { name: string; city?: string; state?: string; nickname?: string }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [nickname, setNickname] = useState('');
  const { error, setError, submit } = useSubmit(async () => {
    if (!name.trim()) { setError('Dê um nome ao condomínio.'); return; }
    await onSubmit({ name, city: city || undefined, state: state || undefined, nickname: nickname || undefined });
  });
  return (
    <Dialog title="Criar a página do condomínio" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <DialogForm busy={busy} error={error} submitLabel="Criar página" onClose={onClose} onSubmit={submit}>
        <label htmlFor="condo-name">Nome do condomínio ou empreendimento</label>
        <input id="condo-name" value={name} maxLength={CONDO_LIMITS.name} onChange={event => setName(event.target.value)} placeholder="Ex.: Residencial Jardim das Flores" autoComplete="off" required />
        <div className="condo-form-row">
          <div>
            <label htmlFor="condo-city">Cidade (opcional)</label>
            <input id="condo-city" value={city} maxLength={CONDO_LIMITS.city} onChange={event => setCity(event.target.value)} autoComplete="address-level2" />
          </div>
          <div className="condo-uf">
            <label htmlFor="condo-state">UF</label>
            <select id="condo-state" value={state} onChange={event => setState(event.target.value)}>
              <option value="">--</option>
              {UF_LIST.map(uf => <option key={uf} value={uf}>{uf}</option>)}
            </select>
          </div>
        </div>
        <NicknameField value={nickname} onChange={setNickname} />
        <p className="condo-hint">Você fica na organização: pode ocultar o que não combinar com o prédio. Nada de pagamento passa pelo app.</p>
      </DialogForm>
    </Dialog>
  );
}

function NicknameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <>
      <label htmlFor="condo-nickname">Como os vizinhos vão te ver (opcional)</label>
      <input id="condo-nickname" value={value} maxLength={CONDO_LIMITS.nickname} onChange={event => onChange(event.target.value)}
        placeholder="Ex.: Ana do 302" autoComplete="off" aria-describedby="condo-nickname-hint" />
      <p id="condo-nickname-hint" className="condo-hint">Sem apelido, você aparece como Vizinho(a). Seu e-mail e seu nome nunca aparecem.</p>
    </>
  );
}

export function JoinCondoDialog({ busy, initialCode, canJoin, max, onClose, onSubmit }: {
  busy: boolean; initialCode: string; canJoin: boolean; max: number; onClose: () => void;
  onSubmit: (input: { code: string; nickname?: string }) => Promise<void>;
}) {
  const [code, setCode] = useState(initialCode ? formatInviteCode(initialCode) : '');
  const [nickname, setNickname] = useState('');
  const { error, setError, submit } = useSubmit(async () => {
    const normalized = normalizeInviteCode(code);
    if (!normalized) { setError('O código tem 8 letras e números, como ABCD-EF23.'); return; }
    await onSubmit({ code: normalized, nickname: nickname || undefined });
  });
  return (
    <Dialog title="Entrar no condomínio" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <DialogForm busy={busy} error={error || (!canJoin ? `Você já participa de ${max} condomínios, o máximo por conta. Saia de um deles para entrar em outro.` : '')}
        submitLabel="Entrar" onClose={onClose} onSubmit={submit} disabled={!canJoin}>
        <label htmlFor="condo-code">Código do condomínio</label>
        <input id="condo-code" className="condo-code-input" value={code} maxLength={9} onChange={event => setCode(event.target.value.toUpperCase())}
          placeholder="ABCD-EF23" autoComplete="off" autoCapitalize="characters" spellCheck={false} required />
        <NicknameField value={nickname} onChange={setNickname} />
      </DialogForm>
    </Dialog>
  );
}

export function InviteDialog({ condo, busy, isOrganizer, onClose, onRegenerate }: {
  condo: CondoSummary & { inviteCode: string }; busy: boolean; isOrganizer: boolean; onClose: () => void; onRegenerate: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const text = condoInviteText(condo.name, condo.inviteCode);
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      capture('condo_invite_shared', { channel: 'copy' });
    } catch {
      setCopied(false);
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: condo.name, text: text.replace(/: https?:\/\/\S+$/, '.'), url: condoInviteUrl(condo.inviteCode) });
      capture('condo_invite_shared', { channel: 'native' });
    } catch { /* A pessoa fechou o compartilhamento. */ }
  };
  return (
    <Dialog title="Chamar vizinhos" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <div className="condo-invite">
        <p>Mande no grupo do prédio. Quem entrar com o código vê as indicações e as compras em grupo.</p>
        <p className="condo-code" aria-label={`Código ${condo.inviteCode.split('').join(' ')}`}>{formatInviteCode(condo.inviteCode)}</p>
        <div className="condo-invite-actions">
          <a className="button button-dark" href={whatsappShareUrl(text)} target="_blank" rel="noopener noreferrer"
            onClick={() => capture('condo_invite_shared', { channel: 'whatsapp' })}>
            <Share2 size={18} aria-hidden="true" /> Enviar no WhatsApp
          </a>
          <Button variant="brand" size="brand" type="button" className="button button-outline" onClick={() => void copy()}>
            <Copy size={18} aria-hidden="true" /> {copied ? 'Convite copiado' : 'Copiar convite'}
          </Button>
          {canShare && (
            <Button variant="brand" size="brand" type="button" className="button button-outline" onClick={() => void share()}>Compartilhar de outro jeito</Button>
          )}
        </div>
        {copied && <p className="condo-hint" role="status">Pronto! É só colar no grupo.</p>}
        {isOrganizer && (
          <div className="condo-regenerate">
            {confirmRegenerate ? (
              <>
                <p className="condo-hint">O código atual deixa de valer. Quem já entrou continua no condomínio.</p>
                <div className="condo-item-actions">
                  <button type="button" className="condo-link-button" disabled={busy} onClick={() => { setConfirmRegenerate(false); onRegenerate(); }}>Trocar agora</button>
                  <button type="button" className="condo-link-button" onClick={() => setConfirmRegenerate(false)}>Deixar como está</button>
                </div>
              </>
            ) : (
              <button type="button" className="condo-link-button" onClick={() => setConfirmRegenerate(true)}>O código foi parar fora do prédio? Trocar código</button>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function MeDialog({ me, busy, onClose, onSubmit }: {
  me: CondoMe; busy: boolean; onClose: () => void; onSubmit: (input: { nickname: string; block: string; unit: string }) => Promise<void>;
}) {
  const [nickname, setNickname] = useState(me.nickname ?? '');
  const [block, setBlock] = useState(me.block ?? '');
  const [unit, setUnit] = useState(me.unit ?? '');
  const { error, submit } = useSubmit(() => onSubmit({ nickname, block, unit }));
  return (
    <Dialog title="Como você aparece" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <DialogForm busy={busy} error={error} submitLabel="Salvar" onClose={onClose} onSubmit={submit}>
        <NicknameField value={nickname} onChange={setNickname} />
        <div className="condo-form-row">
          <div>
            <label htmlFor="condo-block">Bloco ou torre</label>
            <input id="condo-block" value={block} maxLength={CONDO_LIMITS.block} onChange={event => setBlock(event.target.value)} autoComplete="off" />
          </div>
          <div>
            <label htmlFor="condo-unit">Unidade</label>
            <input id="condo-unit" value={unit} maxLength={CONDO_LIMITS.unit} onChange={event => setUnit(event.target.value)} autoComplete="off" />
          </div>
        </div>
        <p className="condo-hint">Bloco e unidade ficam só com você. Os vizinhos veem apenas o apelido.</p>
      </DialogForm>
    </Dialog>
  );
}

export function LeaveCondoDialog({ name, isOrganizer, busy, onClose, onConfirm }: {
  name: string; isOrganizer: boolean; busy: boolean; onClose: () => void; onConfirm: () => void;
}) {
  return (
    <Dialog title={`Sair do ${name}?`} isOpen onClose={onClose} busy={busy} tone="danger" className="condo-dialog">
      <div className="condo-form">
        <p>Suas indicações continuam ajudando os vizinhos, sem o seu apelido: elas passam a aparecer como Vizinho(a).</p>
        <p>Seus interesses saem da contagem e as listas que você abriu são encerradas.{isOrganizer ? ' A organização passa para quem entrou primeiro.' : ''}</p>
        <div className="condo-form-actions">
          <Button variant="brand" size="brand" type="button" className="button button-outline" disabled={busy} onClick={onClose}>Ficar</Button>
          <Button variant="brand" size="brand" type="button" className="button bg-red-600" disabled={busy} onClick={onConfirm}>{busy ? 'Saindo…' : 'Sair do condomínio'}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function RecommendDialog({ busy, onClose, onSubmit }: {
  busy: boolean; onClose: () => void; onSubmit: (input: RecommendationInput) => Promise<void>;
}) {
  const [service, setService] = useState<CondoService | ''>('');
  const [providerName, setProviderName] = useState('');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [priceRange, setPriceRange] = useState<CondoPriceRange | ''>('');
  const [authorized, setAuthorized] = useState(false);
  const [contact, setContact] = useState('');
  const { error, setError, submit } = useSubmit(async () => {
    if (!service) { setError('Escolha o tipo de serviço.'); return; }
    if (!providerName.trim()) { setError('Informe o nome do prestador.'); return; }
    if (!rating) { setError('Dê uma nota de 1 a 5.'); return; }
    if (authorized && contact.trim()) {
      const problem = contactError(contact);
      if (problem) { setError(problem); return; }
    }
    await onSubmit({
      service, providerName, rating, comment, priceRange: priceRange || null,
      contactAuthorized: authorized, contact: authorized ? contact : undefined,
    });
  });
  return (
    <Dialog title="Indicar prestador" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <DialogForm busy={busy} error={error} submitLabel="Publicar indicação" onClose={onClose} onSubmit={submit}>
        <label htmlFor="condo-rec-service">Serviço</label>
        <ServiceSelect id="condo-rec-service" value={service} onChange={setService} />
        <label htmlFor="condo-rec-name">Nome do prestador ou empresa</label>
        <input id="condo-rec-name" value={providerName} maxLength={CONDO_LIMITS.providerName} onChange={event => setProviderName(event.target.value)} autoComplete="off" required />
        <RatingField value={rating} onChange={setRating} />
        <label htmlFor="condo-rec-comment">Como foi? (opcional)</label>
        <textarea id="condo-rec-comment" value={comment} maxLength={CONDO_LIMITS.comment} rows={4} onChange={event => setComment(event.target.value)}
          placeholder="Prazo, acabamento, se limpou tudo depois…" />
        <Counter value={comment} max={CONDO_LIMITS.comment} />
        <label htmlFor="condo-rec-price">Quanto custou, mais ou menos (opcional)</label>
        <select id="condo-rec-price" value={priceRange} onChange={event => setPriceRange(event.target.value as CondoPriceRange | '')}>
          <option value="">Prefiro não dizer</option>
          {CONDO_PRICE_RANGES.map(range => <option key={range.id} value={range.id}>{range.label}</option>)}
        </select>
        <label className="condo-check">
          <input type="checkbox" checked={authorized} onChange={event => setAuthorized(event.target.checked)} />
          <span>O prestador autorizou compartilhar este contato</span>
        </label>
        {authorized ? (
          <>
            <label htmlFor="condo-rec-contact">Telefone, site (https) ou @perfil</label>
            <input id="condo-rec-contact" value={contact} maxLength={CONDO_LIMITS.contact} onChange={event => setContact(event.target.value)}
              inputMode="text" autoComplete="off" placeholder="(71) 99999-0000" />
          </>
        ) : (
          <p className="condo-hint">Sem essa marca, o contato não é salvo. Os vizinhos podem te pedir no grupo.</p>
        )}
      </DialogForm>
    </Dialog>
  );
}

export function EndorseDialog({ providerName, busy, onClose, onSubmit }: {
  providerName: string; busy: boolean; onClose: () => void; onSubmit: (input: { rating: number; comment: string }) => Promise<void>;
}) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const { error, setError, submit } = useSubmit(async () => {
    if (!rating) { setError('Dê uma nota de 1 a 5.'); return; }
    await onSubmit({ rating, comment });
  });
  return (
    <Dialog title="Também contratei" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <DialogForm busy={busy} error={error} submitLabel="Contar para os vizinhos" onClose={onClose} onSubmit={submit}>
        <p className="condo-dialog-lead">{providerName}</p>
        <RatingField value={rating} onChange={setRating} />
        <label htmlFor="condo-endorse-comment">Um comentário curto (opcional)</label>
        <textarea id="condo-endorse-comment" value={comment} maxLength={CONDO_LIMITS.endorsementComment} rows={3} onChange={event => setComment(event.target.value)} />
        <Counter value={comment} max={CONDO_LIMITS.endorsementComment} />
      </DialogForm>
    </Dialog>
  );
}

export function InterestListDialog({ busy, onClose, onSubmit }: {
  busy: boolean; onClose: () => void; onSubmit: (input: { title: string; description: string; service: CondoService }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [service, setService] = useState<CondoService | ''>('');
  const [description, setDescription] = useState('');
  const { error, setError, submit } = useSubmit(async () => {
    if (!title.trim()) { setError('Dê um título à lista.'); return; }
    if (!service) { setError('Escolha o tipo de serviço.'); return; }
    await onSubmit({ title, description, service });
  });
  return (
    <Dialog title="Criar lista de compra em grupo" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <DialogForm busy={busy} error={error} submitLabel="Criar lista" onClose={onClose} onSubmit={submit}>
        <label htmlFor="condo-list-title">O que vocês querem contratar juntos</label>
        <input id="condo-list-title" value={title} maxLength={CONDO_LIMITS.listTitle} onChange={event => setTitle(event.target.value)} placeholder="Ex.: Tela de proteção para as varandas" autoComplete="off" required />
        <label htmlFor="condo-list-service">Serviço</label>
        <ServiceSelect id="condo-list-service" value={service} onChange={setService} />
        <label htmlFor="condo-list-description">Detalhes (opcional)</label>
        <textarea id="condo-list-description" value={description} maxLength={CONDO_LIMITS.listDescription} rows={3} onChange={event => setDescription(event.target.value)}
          placeholder="Ex.: pedir orçamento para 10 apartamentos ou mais" />
        <Counter value={description} max={CONDO_LIMITS.listDescription} />
        <p className="condo-hint">Você já entra como interessado(a). Ninguém vê quem marcou, só quantos. A negociação com o prestador é combinada fora do app.</p>
      </DialogForm>
    </Dialog>
  );
}

export function ReportDialog({ busy, onClose, onSubmit }: {
  busy: boolean; onClose: () => void; onSubmit: (reason: CondoReportReason) => Promise<void>;
}) {
  const [reason, setReason] = useState<CondoReportReason | ''>('');
  const { error, setError, submit } = useSubmit(async () => {
    if (!reason) { setError('Escolha o motivo.'); return; }
    await onSubmit(reason);
  });
  return (
    <Dialog title="Denunciar" isOpen onClose={onClose} busy={busy} className="condo-dialog">
      <DialogForm busy={busy} error={error} submitLabel="Enviar denúncia" onClose={onClose} onSubmit={submit}>
        <fieldset className="condo-reasons">
          <legend>O que tem de errado?</legend>
          {CONDO_REPORT_REASONS.map(option => (
            <label key={option.id} className="condo-check">
              <input type="radio" name="condo-report" value={option.id} checked={reason === option.id} onChange={() => setReason(option.id)} />
              <span>{option.label}</span>
            </label>
          ))}
        </fieldset>
        <p className="condo-hint">A equipe do Casa Mia recebe e analisa. Quem escreveu não fica sabendo quem denunciou.</p>
      </DialogForm>
    </Dialog>
  );
}

export function ConfirmDialog({ title, text, confirmLabel, busy, onClose, onConfirm }: {
  title: string; text: string; confirmLabel: string; busy: boolean; onClose: () => void; onConfirm: () => void;
}) {
  return (
    <Dialog title={title} isOpen onClose={onClose} busy={busy} tone="danger" className="condo-dialog">
      <div className="condo-form">
        <p>{text}</p>
        <div className="condo-form-actions">
          <Button variant="brand" size="brand" type="button" className="button button-outline" disabled={busy} onClick={onClose}>Voltar</Button>
          <Button variant="brand" size="brand" type="button" className="button bg-red-600" disabled={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </Dialog>
  );
}
