// Convite do condomínio: o link /app/condominio?codigo=XXXX atravessa login, cadastro e onboarding (várias páginas)
// guardado neste aparelho por 7 dias. Quando a pessoa chega ao app, a tela Meu condomínio abre com o código preenchido.
import { formatInviteCode, normalizeInviteCode } from '../../shared/condo';

const KEY = 'casamia.condoInvite';
const TTL_MS = 7 * 24 * 60 * 60_000;

export const isCondoPath = (pathname: string) => /^\/app(?:\/[^/]+)?\/condominio\/?$/.test(pathname);

/** Lê `?codigo=` da tela do condomínio e guarda. A rota medida no analytics nunca leva a query. */
export function captureCondoInviteFromUrl() {
  if (typeof window === 'undefined' || !isCondoPath(window.location.pathname)) return;
  const params = new URLSearchParams(window.location.search);
  const code = normalizeInviteCode(params.get('codigo'));
  if (!params.has('codigo')) return;
  if (code) {
    try { window.localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() })); } catch { /* Sem armazenamento: só não lembra. */ }
  }
}

export function readPendingCondoInvite(): string | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: unknown; at?: unknown };
    const code = normalizeInviteCode(parsed.code);
    if (!code || typeof parsed.at !== 'number' || Date.now() - parsed.at > TTL_MS) {
      window.localStorage.removeItem(KEY);
      return null;
    }
    return code;
  } catch {
    return null;
  }
}

export function clearPendingCondoInvite() {
  try { window.localStorage.removeItem(KEY); } catch { /* nada a limpar */ }
  if (isCondoPath(window.location.pathname) && new URLSearchParams(window.location.search).has('codigo')) {
    const params = new URLSearchParams(window.location.search);
    params.delete('codigo');
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params}` : ''}${window.location.hash}`);
  }
}

/** Código do link ou o guardado de antes (a URL vale mais: é o clique mais recente). */
export function pendingCondoInvite() {
  captureCondoInviteFromUrl();
  return readPendingCondoInvite();
}

export function condoInviteUrl(code: string, origin = window.location.origin) {
  return `${origin}/app/condominio?codigo=${encodeURIComponent(code)}`;
}

/** Texto pronto para o grupo do prédio. Sem nome nem dado de quem convida. */
export function condoInviteText(name: string, code: string, origin?: string) {
  return `Oi, vizinho(a)! O ${name} tem uma página só para moradores no Casa Mia. Lá a gente troca indicações de quem já ` +
    `contratou box, armário, tela e instaladores, e junta interessados para pedir desconto em grupo. ` +
    `Entre com o código ${formatInviteCode(code)}: ${condoInviteUrl(code, origin)}`;
}

export function whatsappShareUrl(text: string) {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
