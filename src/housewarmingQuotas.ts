/**
 * Chá com cotas: um presente grande (a geladeira) dividido em partes iguais, pagas por Pix direto aos moradores.
 * Contas puras, usadas pelo servidor (que decide) e pelo app (que mostra antes).
 *
 * Regras:
 *  - de 2 a 20 cotas, cada uma de pelo menos R$ 10 (abaixo disso o Pix vira troco e a lista fica confusa);
 *  - por número de cotas: valor = preço ÷ cotas, arredondado para cima no centavo; a última cota ajusta;
 *  - por valor de cota: a quantidade de cotas é a que cobre o preço; a última cota ajusta (fica menor);
 *  - quem reserva as últimas cotas que faltam paga a cota ajustada, então a soma das reservas fecha no preço.
 */

export const QUOTA_LIMITS = { minCount: 2, maxCount: 20, minValueCents: 1000 } as const;

export interface QuotaPlan {
  totalCents: number;
  count: number;
  valueCents: number;
  /** Valor da última cota, que fecha a conta (igual ou menor que as outras). */
  lastValueCents: number;
}

export type QuotaPlanResult = { ok: true; plan: QuotaPlan } | { ok: false; error: string };

const brl = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
export const formatQuotaMoney = brl;

function validTotal(totalCents: number) {
  return Number.isInteger(totalCents) && totalCents > 0 && totalCents <= 2_000_000_000;
}

function finish(totalCents: number, count: number, valueCents: number): QuotaPlanResult {
  const lastValueCents = totalCents - valueCents * (count - 1);
  if (lastValueCents <= 0 || lastValueCents > valueCents) return { ok: false, error: "Não deu para dividir esse valor. Tente outra quantidade de cotas." };
  return { ok: true, plan: { totalCents, count, valueCents, lastValueCents } };
}

/** Divide o preço em `count` cotas. */
export function quotaPlanFromCount(totalCents: number, count: number): QuotaPlanResult {
  if (!validTotal(totalCents)) return { ok: false, error: "Informe o preço do item antes de dividir em cotas." };
  if (!Number.isInteger(count) || count < QUOTA_LIMITS.minCount || count > QUOTA_LIMITS.maxCount)
    return { ok: false, error: `Escolha de ${QUOTA_LIMITS.minCount} a ${QUOTA_LIMITS.maxCount} cotas.` };
  const valueCents = Math.ceil(totalCents / count);
  if (valueCents < QUOTA_LIMITS.minValueCents)
    return { ok: false, error: `Cada cota precisa ter pelo menos ${brl(QUOTA_LIMITS.minValueCents)}. Use menos cotas.` };
  return finish(totalCents, count, valueCents);
}

/** Divide o preço em cotas de `valueCents`; a última cobre o que faltar. */
export function quotaPlanFromValue(totalCents: number, valueCents: number): QuotaPlanResult {
  if (!validTotal(totalCents)) return { ok: false, error: "Informe o preço do item antes de dividir em cotas." };
  if (!Number.isInteger(valueCents) || valueCents < QUOTA_LIMITS.minValueCents)
    return { ok: false, error: `Cada cota precisa ter pelo menos ${brl(QUOTA_LIMITS.minValueCents)}.` };
  if (valueCents >= totalCents) return { ok: false, error: "O valor da cota precisa ser menor que o preço do item." };
  const count = Math.ceil(totalCents / valueCents);
  if (count > QUOTA_LIMITS.maxCount)
    return { ok: false, error: `Com esse valor seriam ${count} cotas. O máximo é ${QUOTA_LIMITS.maxCount}: aumente o valor de cada cota.` };
  return finish(totalCents, count, valueCents);
}

/**
 * Valor de uma reserva de `quotas` cotas quando `taken` já estavam reservadas. Quem fecha o presente leva a última
 * cota, a ajustada.
 */
export function quotaAmountCents(plan: Pick<QuotaPlan, "count" | "valueCents" | "lastValueCents">, taken: number, quotas: number) {
  if (!Number.isInteger(quotas) || quotas < 1 || taken < 0 || taken + quotas > plan.count) return null;
  return taken + quotas === plan.count ? plan.valueCents * (quotas - 1) + plan.lastValueCents : plan.valueCents * quotas;
}

/** Valor em reais digitado ("150", "150,50", "R$ 1.200") para centavos; null quando não é um valor. */
export function parseQuotaValue(text: string): number | null {
  const clean = text.replace(/R\$|\s/gi, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean.replace(/\./g, "").replace(",", ".")) * 100);
  return Number.isFinite(cents) && cents > 0 ? cents : null;
}

/** Cotas de um presente na página pública. */
export interface PublicQuota {
  count: number;
  valueCents: number;
  lastValueCents: number;
  remaining: number;
}

/** Reserva de cotas que os moradores veem (o e-mail fica na caixa de recados, como nas outras reservas). */
export interface QuotaReservationView {
  id: string;
  name: string;
  quotas: number;
  amountCents: number;
  message: string;
  createdAt: string;
}

export interface HousewarmingQuotaSummary {
  itemId: string;
  itemName: string;
  /** Preço atual do item: se mudou depois da divisão, as cotas continuam no valor de quando foram criadas. */
  itemPriceCents: number | null;
  totalCents: number;
  count: number;
  valueCents: number;
  lastValueCents: number;
  reservedQuotas: number;
  reservedCents: number;
  reservations: QuotaReservationView[];
}

/** Resposta da reserva de cotas: o valor exato e o Pix já com ele. */
export interface QuotaReservationResult {
  id: string;
  quotas: number;
  amountCents: number;
  remaining: number;
  pix: { key: string; receiverName: string; payload: string };
}
