/** Shared API types. Public responses are deliberately smaller than the workspace. */
import type { HousewarmingQuotaSummary, PublicQuota } from './housewarmingQuotas';
export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'random';

const LOWER_WORDS = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);

export function capitalizeWords(text: string): string {
  return text.replace(/\S+/g, (word, offset) => {
    const lower = word.toLocaleLowerCase('pt-BR');
    if (offset > 0 && LOWER_WORDS.has(lower)) return lower;
    return lower.charAt(0).toLocaleUpperCase('pt-BR') + lower.slice(1);
  });
}

export function detectPixKeyType(raw: string): PixKeyType {
  const value = raw.trim();
  if (value.includes('@')) return 'email';
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return 'random';
  if (value.startsWith('+') || /[()]/.test(value)) return 'phone';
  const compact = value.replace(/[.\-/\s]/g, '').toUpperCase();
  if (/^[A-Z0-9]{12}\d{2}$/.test(compact) && (/[A-Z]/.test(compact) || value.includes('/'))) return 'cnpj';
  if (/^\d{11}$/.test(compact)) {
    if (value.includes('.') || value.includes('-')) return 'cpf';
    if (!/^(\d)\1+$/.test(compact)) {
      let ok = true;
      for (const length of [9, 10]) {
        let sum = 0;
        for (let i = 0; i < length; i++) sum += Number(compact[i]) * (length + 1 - i);
        const digit = (sum * 10) % 11;
        if ((digit === 10 ? 0 : digit) !== Number(compact[length])) { ok = false; break; }
      }
      if (ok) return 'cpf';
    }
    return 'phone';
  }
  if (/^\d{10}$/.test(compact) || /^55\d{10,11}$/.test(compact)) return 'phone';
  if (/^\d{14}$/.test(compact)) return 'cnpj';
  return 'random';
}
export interface HousewarmingPix {
  key: string;
  keyType: PixKeyType;
  receiverName: string;
  city: string;
}
export interface HousewarmingSettings {
  slug: string;
  title: string;
  message: string;
  eventDate: string | null;
  isPublic: boolean;
  itemIds: string[];
  pix: HousewarmingPix | null;
}
export interface HousewarmingEntry {
  id: string;
  kind: 'reservation' | 'message';
  name: string;
  email: string | null;
  message: string;
  itemId: string | null;
  itemName: string | null;
  itemStatus: string | null;
  cancelledAt: string | null;
  createdAt: string;
  readAt: string | null;
  /** Reserva de cotas (Chá com cotas): quantas cotas e o valor combinado. Nulos na reserva do item inteiro. */
  quotas?: number | null;
  amountCents?: number | null;
}
export interface HousewarmingManagement {
  list: (Omit<HousewarmingSettings, 'itemIds'> & { id: string; publicCode?: string }) | null;
  itemIds: string[];
  inbox: HousewarmingEntry[];
  unreadCount: number;
  /** Presentes divididos em cotas, com quem já reservou. */
  quotas?: HousewarmingQuotaSummary[];
}
export interface PublicHousewarming {
  slug: string;
  publicCode?: string;
  title: string;
  message: string;
  eventDate: string | null;
  pix: { key: string; receiverName: string; payload: string } | null;
  items: { id: string; name: string; category: string; availability: 'available' | 'reserved' | 'gifted'; quota?: PublicQuota }[];
}
