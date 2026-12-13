import { useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import { ApiError, fetchPublicHousewarming, sendHousewarmingGuest } from '../api';
import type { PublicHousewarming } from '../housewarming';
import { Brand } from './Brand';
import { Nino } from './Nino';
import { Dialog } from './Dialog';
import { Gift, Heart, Copy, CalendarDays, MessageCircleHeart } from './icons';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { useHousewarmingLive } from '../hooks/useHousewarmingLive';
import { QuotaGiftInfo, QuotaGuestForm } from './HousewarmingQuotas';

const failure = (error: unknown) => error instanceof Error ? error.message : 'Ops, tropeçamos aqui. Tente de novo.';

function GuestForm({ slug, item, onSent, onClose }: {
  slug: string; item: PublicHousewarming['items'][number]; onSent: (message: string) => void; onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(crypto.randomUUID());
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      await sendHousewarmingGuest(slug, 'reservations', {
        requestId: requestId.current, name, message, email, itemId: item.id,
      });
      onSent(`Carinho reservado: ${item.name}. Combine a entrega com os moradores.`);
    } catch (err) { setError(failure(err)); } finally { setBusy(false); }
  }
  return <Dialog title={`Presentear com ${item.name}`} isOpen onClose={onClose} busy={busy} className="housewarming-dialog">
    <form className="housewarming-form" onSubmit={submit}>
      <p>Vamos guardar sua escolha para evitar presentes repetidos. A entrega é combinada diretamente com os moradores.</p>
      <label>Seu nome<Input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={event => setName(event.target.value)} disabled={busy} /></label>
      <label>Seu e-mail<Input required type="email" maxLength={254} autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} disabled={busy} /></label>
      <label>Seu recado <span>(opcional)</span><Textarea maxLength={500} rows={4} value={message} onChange={event => setMessage(event.target.value)} disabled={busy} /></label>
      <small>Seu nome, e-mail e recado ficam visíveis apenas para os moradores. <a href="/privacidade" target="_blank" rel="noopener noreferrer">Como cuidamos dos seus dados</a>.</small>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="housewarming-actions"><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Voltar</Button>
        <Button type="submit" variant="brand" size="brand" className="button button-dark" disabled={busy}>{busy ? 'Enviando carinho…' : 'Reservar este presente'}</Button></div>
    </form>
  </Dialog>;
}

function PixPanel({ slug, pix, onSent }: { slug: string; pix: NonNullable<PublicHousewarming['pix']>; onSent: (message: string) => void }) {
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [msgError, setMsgError] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(pix.payload, { width: 240, margin: 4, errorCorrectionLevel: 'M' })
      .then(url => { if (alive) setQr(url); }).catch(() => { if (alive) setStatus('Use o código copia e cola abaixo para presentear.'); });
    return () => { alive = false; };
  }, [pix.payload]);

  async function sendPixMessage(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setMsgError('');
    try {
      await sendHousewarmingGuest(slug, 'messages', { requestId: requestId.current, name, message });
      setName(''); setMessage('');
      requestId.current = crypto.randomUUID();
      onSent('Seu recado já chegou aos moradores. Obrigado pelo carinho!');
    } catch (err) { setMsgError(failure(err)); } finally { setBusy(false); }
  }

  return <div className="housewarming-pix-hub">
    <section className="housewarming-panel housewarming-pix">
      <h3><Heart size={20} aria-hidden="true" /> Carinho em forma de Pix</h3>
      <p>Escolha o valor no aplicativo do seu banco. O Pix vai direto para <strong>{pix.receiverName}</strong>.</p>
      {qr ? <img src={qr} width={240} height={240} alt="QR Code Pix para presentear os moradores" /> : <p role="status">Preparando QR Code…</p>}
      <label>Código Pix copia e cola<Textarea ref={field} value={pix.payload} readOnly rows={3} onFocus={event => event.target.select()} /></label>
      <Button type="button" variant="brand" size="brand" className="button button-dark" onClick={async () => {
        try { await navigator.clipboard.writeText(pix.payload); setStatus('Código copiado. Abra o Pix copia e cola no seu banco.'); }
        catch { field.current?.focus(); field.current?.select(); setStatus('Selecione e copie o código acima.'); }
      }}><Copy size={18} /> Copiar código Pix</Button>
      {status && <p role="status" className="housewarming-pix-status">{status}</p>}
      <small>Confira o favorecido no banco antes de confirmar. O Casa Mia não recebe o dinheiro nem confirma a transferência.</small>
    </section>

    <section className="housewarming-panel">
      <h3><MessageCircleHeart size={20} aria-hidden="true" /> Deixe um recado com seu Pix</h3>
      <form className="housewarming-form" onSubmit={sendPixMessage}>
        <p>Quer avisar quem enviou ou deixar uma mensagem de boas-vindas?</p>
        <label>Seu nome<Input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={event => setName(event.target.value)} disabled={busy} /></label>
        <label>Seu recado<Textarea required maxLength={500} rows={3} value={message} onChange={event => setMessage(event.target.value)} disabled={busy} /></label>
        <small>Seu nome e recado ficam visíveis apenas para os moradores. <a href="/privacidade" target="_blank" rel="noopener noreferrer">Como cuidamos dos seus dados</a>.</small>
        {msgError && <p className="form-error" role="alert">{msgError}</p>}
        <div className="housewarming-actions">
          <Button type="submit" variant="outline" disabled={busy}>{busy ? 'Enviando…' : 'Enviar recado'}</Button>
        </div>
      </form>
    </section>
  </div>;
}

export function HousewarmingPage() {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const slug = segments[1] ?? '';
  const [data, setData] = useState<PublicHousewarming | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [category, setCategory] = useState('');
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [tab, setTab] = useState<'gifts' | 'pix'>('gifts');
  const [selectedItem, setSelectedItem] = useState<PublicHousewarming['items'][number] | null>(null);
  const unavailable = useRef(false);
  useHousewarmingLive(`/api/public/housewarming/${encodeURIComponent(slug)}/events`, () => setAttempt(value => value + 1));
  useEffect(() => {
    let alive = true;
    let loading = false;
    const load = async () => {
      if (loading || document.visibilityState === 'hidden') return;
      loading = true;
      try {
        const next = await fetchPublicHousewarming(slug);
        if (alive) { setData(next); setError(''); unavailable.current = false; document.title = `${next.title} | Casa Mia`; }
      } catch (err) {
        if (alive) {
          setError(failure(err));
          if (err instanceof ApiError && err.status === 404) { setData(null); setSelectedItem(null); unavailable.current = true; }
        }
      } finally { loading = false; }
    };
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    window.addEventListener('focus', load);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('focus', load); };
  }, [slug, attempt]);

  const sent = (message: string) => { setSelectedItem(null); setSuccess(message); setAttempt(value => value + 1); };
  const categories = [...new Set(data?.items.map(item => item.category))];
  const availableCount = data?.items.filter(item => item.availability === 'available').length ?? 0;
  const visibleItems = (data?.items ?? []).filter(item => {
    if (onlyAvailable && item.availability !== 'available') return false;
    if (category && item.category !== category) return false;
    return true;
  });
  const activeTab = data?.pix ? tab : 'gifts';

  return <div className={`housewarming-public${data?.pix ? ' has-dock' : ''}`}>
    <header className="housewarming-public-header"><a href="/" aria-label="Casa Mia, página inicial"><Brand /></a><a href="/comecar" className="housewarming-home-link">Monte seu enxoval</a></header>
    <main>
      {!data ? <section className="housewarming-unavailable"><Gift size={44} aria-hidden="true" />
        <h1>{error ? 'Vamos encontrar esse convite?' : 'Preparando um convite cheio de carinho…'}</h1>
        {error && <><p role="alert">{error}</p><p>{unavailable.current ? 'Confira o link com os moradores. O convite pode estar sendo preparado.' : 'Confira sua conexão e tente novamente.'}</p>
          <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>Tentar de novo</Button></>}
      </section> : <>
        <section className="housewarming-postcard">
          <div className="housewarming-postcard-top">
            <div className="housewarming-postcard-copy">
              <span className="eyebrow">Um novo capítulo, juntos</span>
              <h1>{data.title}</h1>
            </div>
            <div className="housewarming-postcard-nino">
              <Nino pose={success ? 'happy' : 'wave'} size={68} title="Nino, o companheiro da casa nova" />
            </div>
          </div>
          {data.message && <p className="housewarming-invitation-message">{data.message}</p>}
          {data.eventDate && <p className="housewarming-date"><CalendarDays size={18} aria-hidden="true" />{new Date(`${data.eventDate}T12:00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })}</p>}
        </section>

        {data.pix && (
          <div className="housewarming-guest-hub" role="tablist" aria-label="Como presentear">
            <button type="button" role="tab" aria-selected={activeTab === 'gifts'} onClick={() => setTab('gifts')}>
              <Gift size={17} aria-hidden="true" /> Presentes ({availableCount})
            </button>
            <button type="button" role="tab" aria-selected={activeTab === 'pix'} onClick={() => setTab('pix')}>
              <Heart size={17} aria-hidden="true" /> Pix
            </button>
          </div>
        )}

        {success && <p role="status" className="housewarming-success">{success}</p>}
        {error && <p role="alert" className="form-error">{error}</p>}

        {activeTab === 'gifts' ? (
          <section id="presentes" className="housewarming-gifts" aria-labelledby="housewarming-gifts-title">
            <div className="housewarming-section-title">
              <div>
                <h2 id="housewarming-gifts-title">Um presente para o novo lar</h2>
                <p>Reserve para evitar presentes repetidos e deixe seu recado na reserva.</p>
              </div>
              <span className="housewarming-available-pill">{availableCount} {availableCount === 1 ? 'disponível' : 'disponíveis'}</span>
            </div>

            {Boolean(data.items.length) && (
              <div className="housewarming-filters" role="group" aria-label="Filtrar presentes">
                <Button type="button" variant={onlyAvailable ? 'default' : 'outline'} aria-pressed={onlyAvailable} onClick={() => setOnlyAvailable(v => !v)}>
                  Só disponíveis
                </Button>
                {categories.length > 1 && ['', ...categories].map(name => (
                  <Button key={name} type="button" variant={category === name ? 'default' : 'outline'} aria-pressed={category === name} onClick={() => setCategory(name)}>
                    {name || 'Todos'}
                  </Button>
                ))}
              </div>
            )}

            {!data.items.length ? (
              <div className="housewarming-panel">
                <p>{data.pix ? 'Os moradores ainda não listaram itens. Você pode presentear pelo Pix e deixar seu recado na aba Pix.' : 'Os moradores estão preparando a lista de presentes.'}</p>
              </div>
            ) : !visibleItems.length ? (
              <div className="housewarming-panel">
                <p>Nenhum presente disponível com esse filtro.</p>
              </div>
            ) : (
              <ul className="housewarming-gift-grid">
                {visibleItems.map(item => (
                  <li key={item.id} className={`housewarming-gift-card is-${item.availability}`}>
                    <span className="eyebrow">{item.category}</span>
                    <h3>{item.name}</h3>
                    {item.quota && item.availability !== 'gifted' ? <QuotaGiftInfo quota={item.quota} /> : <span className="housewarming-availability">
                      {item.availability === 'available' ? 'À espera de carinho' : item.availability === 'reserved' ? 'Já reservado' : 'Já conquistado'}
                    </span>}
                    <Button
                      variant={item.availability === 'available' ? 'brand' : 'ghost'}
                      size={item.availability === 'available' ? 'brand' : undefined}
                      className={item.availability === 'available' ? 'button button-dark' : undefined}
                      disabled={item.availability !== 'available'}
                      onClick={() => setSelectedItem(item)}
                    >
                      {item.availability === 'available' ? (item.quota ? 'Dar cotas' : 'Presentear') : item.availability === 'reserved' ? (item.quota ? 'Cotas completas' : 'Reservado') : 'Recebido'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : (
          data.pix && <section className="housewarming-gifts" aria-label="Presentear via Pix"><PixPanel slug={slug} pix={data.pix} onSent={sent} /></section>
        )}
      </>}
    </main>

    {data?.pix && (
      <nav className="housewarming-public-dock" aria-label="Atalho rápido">
        <button type="button" className={activeTab === 'gifts' ? 'is-active' : undefined} onClick={() => { setTab('gifts'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
          <Gift size={17} aria-hidden="true" /> Presentes ({availableCount})
        </button>
        <button type="button" className={activeTab === 'pix' ? 'is-active' : undefined} onClick={() => { setTab('pix'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
          <Heart size={17} aria-hidden="true" /> Pix e recado
        </button>
      </nav>
    )}

    <footer className="housewarming-public-footer"><a href="/" aria-label="Casa Mia"><Brand compact /></a><p>Lista organizada com amor no Casa Mia.<br />Monte o seu enxoval também.</p>
      <Button asChild variant="brand" size="brand" className="button button-dark"><a href="/comecar">Começar grátis</a></Button><a href="/privacidade">Privacidade</a></footer>
    {selectedItem && (selectedItem.quota
      ? <QuotaGuestForm key={selectedItem.id} slug={slug} item={{ ...selectedItem, quota: selectedItem.quota }} onSent={sent} onClose={() => setSelectedItem(null)} />
      : <GuestForm key={selectedItem.id} slug={slug} item={selectedItem} onSent={sent} onClose={() => setSelectedItem(null)} />)}
  </div>;
}
