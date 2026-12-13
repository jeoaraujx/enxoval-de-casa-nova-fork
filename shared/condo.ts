// Meu condomínio: contrato entre servidor e app. Uma página por empreendimento, só para quem mora lá (entrou pelo
// código), com indicações de prestadores e listas de interesse para compra em grupo. O app não intermedeia pagamento.

/** Tipos de serviço, em lista fixa (o filtro da tela e as listas de interesse usam a mesma). */
export const CONDO_SERVICES = [
  { id: 'box', label: 'Box de vidro' },
  { id: 'armario', label: 'Armário planejado' },
  { id: 'cortina', label: 'Cortina e persiana' },
  { id: 'tela', label: 'Tela de proteção' },
  { id: 'gas', label: 'Gás' },
  { id: 'eletrica', label: 'Elétrica' },
  { id: 'hidraulica', label: 'Hidráulica' },
  { id: 'pintura', label: 'Pintura' },
  { id: 'piso', label: 'Piso e revestimento' },
  { id: 'ar', label: 'Ar-condicionado' },
  { id: 'limpeza', label: 'Limpeza pós-obra' },
  { id: 'mudanca', label: 'Mudança' },
  { id: 'outro', label: 'Outro' },
] as const;
export type CondoService = (typeof CONDO_SERVICES)[number]['id'];
export const isCondoService = (value: unknown): value is CondoService =>
  typeof value === 'string' && CONDO_SERVICES.some(service => service.id === value);
export const condoServiceLabel = (id: string) => CONDO_SERVICES.find(service => service.id === id)?.label ?? 'Outro';

/** Faixas de preço fixas: nada de texto livre com valores ou dados de quem contratou. */
export const CONDO_PRICE_RANGES = [
  { id: 'ate_500', label: 'Até R$ 500' },
  { id: '500_2000', label: 'R$ 500 a R$ 2.000' },
  { id: '2000_5000', label: 'R$ 2.000 a R$ 5.000' },
  { id: 'acima_5000', label: 'Acima de R$ 5.000' },
] as const;
export type CondoPriceRange = (typeof CONDO_PRICE_RANGES)[number]['id'];
export const isCondoPriceRange = (value: unknown): value is CondoPriceRange =>
  typeof value === 'string' && CONDO_PRICE_RANGES.some(range => range.id === value);
export const condoPriceRangeLabel = (id: string) => CONDO_PRICE_RANGES.find(range => range.id === id)?.label ?? '';

export const CONDO_REPORT_REASONS = [
  { id: 'spam', label: 'Propaganda ou spam' },
  { id: 'ofensivo', label: 'Ofensivo ou desrespeitoso' },
  { id: 'dados', label: 'Expõe dados de alguém' },
  { id: 'falso', label: 'Parece falso' },
  { id: 'outro', label: 'Outro motivo' },
] as const;
export type CondoReportReason = (typeof CONDO_REPORT_REASONS)[number]['id'];
export const isCondoReportReason = (value: unknown): value is CondoReportReason =>
  typeof value === 'string' && CONDO_REPORT_REASONS.some(reason => reason.id === value);

export const CONDO_TARGET_TYPES = ['recommendation', 'endorsement', 'list'] as const;
export type CondoTargetType = (typeof CONDO_TARGET_TYPES)[number];
export const isCondoTargetType = (value: unknown): value is CondoTargetType =>
  typeof value === 'string' && (CONDO_TARGET_TYPES as readonly string[]).includes(value);

export const CONDO_LIMITS = {
  name: 80,
  city: 60,
  nickname: 30,
  block: 20,
  unit: 20,
  providerName: 80,
  contact: 120,
  comment: 500,
  endorsementComment: 200,
  listTitle: 80,
  listDescription: 500,
  /** Empreendimentos por conta (criados ou entrados). */
  condosPerAccount: 3,
} as const;

/** Nome exibido de quem não escolheu apelido, e de quem saiu do empreendimento. */
export const CONDO_DEFAULT_NICKNAME = 'Vizinho(a)';

export const UF_LIST = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ',
  'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
] as const;
export const isUf = (value: unknown): value is (typeof UF_LIST)[number] =>
  typeof value === 'string' && (UF_LIST as readonly string[]).includes(value);

/** Alfabeto do código de convite: sem 0/O, 1/I/L, para ditar e digitar sem erro. 31^8 ≈ 8,5 × 10^11 combinações. */
export const INVITE_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const INVITE_CODE_LENGTH = 8;

/** Aceita o código como a pessoa digitar: minúsculas, espaços e hífens. Devolve null se não tiver a forma certa. */
export function normalizeInviteCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const code = value.toUpperCase().replace(/[\s-]/g, '');
  if (code.length !== INVITE_CODE_LENGTH) return null;
  for (const char of code) if (!INVITE_CODE_ALPHABET.includes(char)) return null;
  return code;
}

/** Código em dois blocos de quatro, mais fácil de ler em voz alta ("ABCD-EF23"). */
export const formatInviteCode = (code: string) => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

export type ContactKind = 'phone' | 'url' | 'handle' | 'text';
export interface ContactLink {
  kind: ContactKind;
  /** Texto como foi salvo, sempre exibido como texto. */
  text: string;
  /** Só existe quando o valor é claramente um telefone (tel:) ou um endereço https. */
  href?: string;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/;

/** Texto curto de uma linha: sem caracteres de controle nem marcas de direção (que embaralham o que aparece na tela). */
export function hasControlChars(value: string) {
  return CONTROL_CHARS.test(value);
}

/**
 * Classifica o contato de um prestador. O link só aparece quando não há dúvida:
 * - telefone: só dígitos e pontuação de telefone, de 10 a 13 dígitos (com DDD; +55 opcional) → `tel:`;
 * - site: começa com https://, sem usuário/senha no endereço, com domínio de verdade → o próprio endereço;
 * - @perfil: só texto (não sabemos de qual rede é);
 * - qualquer outra coisa: só texto.
 */
export function contactLink(raw: string): ContactLink {
  const text = raw.trim();
  if (/^\+?[\d\s().-]+$/.test(text)) {
    const digits = text.replace(/\D/g, '');
    const international = text.startsWith('+')
      ? (digits.length >= 10 && digits.length <= 13 ? digits : null)
      : digits.length === 10 || digits.length === 11 ? `55${digits}`
      : (digits.length === 12 || digits.length === 13) && digits.startsWith('55') ? digits
      : null;
    if (international) return { kind: 'phone', text, href: `tel:+${international}` };
  }
  if (/^https:\/\//i.test(text) && !/\s/.test(text)) {
    try {
      const url = new URL(text);
      const host = url.hostname;
      if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
          /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host) && !/^[\d.]+$/.test(host)) {
        return { kind: 'url', text, href: url.toString() };
      }
    } catch { /* Não é endereço: fica como texto. */ }
  }
  if (/^@[A-Za-z0-9._]{1,30}$/.test(text)) return { kind: 'handle', text };
  return { kind: 'text', text };
}

/** Valida o contato digitado. Devolve a mensagem de erro, ou null quando está bom. */
export function contactError(raw: unknown): string | null {
  if (typeof raw !== 'string') return 'Informe o contato do prestador.';
  const text = raw.trim();
  if (!text) return 'Informe o contato do prestador.';
  if (text.length > CONDO_LIMITS.contact) return `O contato pode ter até ${CONDO_LIMITS.contact} caracteres.`;
  if (hasControlChars(text) || /[<>]/.test(text)) return 'O contato tem caracteres que não aceitamos.';
  if (/^(javascript|data|vbscript|file):/i.test(text)) return 'Use um telefone, um site https ou um @perfil.';
  return null;
}

// ---- Formato das respostas da API ----

export type CondoRole = 'organizer' | 'member';

export interface CondoSummary {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  role: CondoRole;
  memberCount: number;
}

export interface CondoEndorsement {
  id: string;
  authorName: string;
  rating: number;
  comment: string;
  createdAt: string;
  mine: boolean;
  hidden: boolean;
}

export interface CondoRecommendation {
  id: string;
  service: CondoService;
  providerName: string;
  /** Contato só existe quando quem indicou marcou que o prestador autorizou compartilhar. */
  contact: string | null;
  rating: number;
  comment: string;
  priceRange: CondoPriceRange | null;
  createdAt: string;
  authorName: string;
  mine: boolean;
  hidden: boolean;
  endorsements: CondoEndorsement[];
  /** Média da nota de quem indicou com a de quem também contratou. */
  averageRating: number;
}

export interface CondoInterestList {
  id: string;
  title: string;
  description: string;
  service: CondoService;
  /** Só a contagem: ninguém vê quem são os interessados. */
  interestCount: number;
  interested: boolean;
  mine: boolean;
  closed: boolean;
  hidden: boolean;
  createdAt: string;
  authorName: string;
}

export interface CondoMe {
  nickname: string | null;
  block: string | null;
  unit: string | null;
}

export interface CondoDetail {
  condo: CondoSummary & { inviteCode: string };
  me: CondoMe;
  recommendations: CondoRecommendation[];
  lists: CondoInterestList[];
}

export interface CondoListResponse {
  condos: CondoSummary[];
  maxCondos: number;
}
