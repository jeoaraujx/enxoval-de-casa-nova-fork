// Casa toda com cadeado: o que o app mostra num cômodo trancado do plano gratuito. A pessoa vê o tamanho da casa que
// montou (os itens continuam à vista) e, ao tocar em qualquer coisa, recebe o convite para abrir todos os cômodos.
import { memo } from "react";
import { Button } from "@/src/components/ui/button";
import { Lock, Unlock } from "@/src/components/icons";
import { ScribbledItemName } from "./ScribbledItemName";
import { netPriceCents, statusLabel } from "../itemStatus";
import type { EnxovalItem } from "../types";
import type { RoomSlots } from "../../shared/lockedRooms";
import "../lockedRooms.css";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

/**
 * Cartão de abertura do cômodo trancado: uma ação principal (abrir todos os cômodos) e, quando há vaga livre, a opção
 * de abrir só este cômodo.
 */
export function LockedRoomCard({
  roomName,
  itemCount,
  slots,
  busy = false,
  onOpenAll,
  onOpenThis,
}: {
  roomName: string;
  itemCount: number;
  slots: RoomSlots;
  busy?: boolean;
  onOpenAll: () => void;
  onOpenThis?: () => void;
}) {
  const canOpenThis = Boolean(onOpenThis) && slots.free > 0;
  return (
    <section className="locked-room-card" aria-labelledby="locked-room-card-title">
      <span className="locked-room-card-icon" aria-hidden="true">
        <Lock size={20} />
      </span>
      <div className="locked-room-card-text">
        <h3 id="locked-room-card-title">Este cômodo está trancado no plano gratuito</h3>
        <p>
          {itemCount > 0
            ? `${roomName} já tem ${itemCount} ${itemCount === 1 ? "item planejado" : "itens planejados"}. Você pode ver tudo; para marcar, editar ou adicionar, abra a casa toda.`
            : `Para adicionar itens em ${roomName}, abra a casa toda.`}
        </p>
        {canOpenThis && (
          <p className="locked-room-card-slot">
            Você tem {slots.free === 1 ? "1 vaga livre" : `${slots.free} vagas livres`} no plano gratuito.
          </p>
        )}
      </div>
      <div className="locked-room-card-actions">
        <Button variant="brand" size="brand" type="button" className="button button-dark" onClick={onOpenAll} disabled={busy}>
          Abrir todos os cômodos
        </Button>
        {canOpenThis && (
          <Button variant="brand" size="brand" type="button" className="button button-outline" onClick={onOpenThis} disabled={busy}>
            <Unlock size={17} aria-hidden="true" /> {busy ? "Abrindo..." : "Abrir este cômodo"}
          </Button>
        )}
      </div>
    </section>
  );
}

/**
 * Item de um cômodo trancado: nome, situação e preço à vista, sem controles de edição. Tocar em qualquer parte abre o
 * convite aos planos (o botão do título cobre o cartão, como nos itens abertos).
 */
export const LockedItemRow = memo(function LockedItemRow({
  item,
  categoryName,
  onTap,
}: {
  item: EnxovalItem;
  categoryName?: string;
  onTap: (item: EnxovalItem) => void;
}) {
  // Mesmo valor que a linha de um item aberto mostra (já com desconto ou cashback).
  const cents = netPriceCents(item);
  const price = Number.isFinite(cents) && cents > 0 ? money.format(cents / 100) : "";
  return (
    <div data-item-id={item.id} className={`item-row is-locked${item.checked ? " checked" : ""}`}>
      <div className="item-row-inner">
        <div className="item-row-controls">
          <span className="locked-item-badge" aria-hidden="true">
            <Lock size={15} />
          </span>
        </div>
        <div className="item-content">
          <Button
            variant="brand"
            size="brand"
            type="button"
            className="item-title-button"
            aria-label={`${item.name}, em cômodo trancado. Abrir todos os cômodos`}
            aria-haspopup="dialog"
            title={item.name}
            onClick={() => onTap(item)}
          >
            <ScribbledItemName name={item.name} checked={item.checked} />
          </Button>
          <div className="item-meta">
            {categoryName && <span className="item-category-tag">{categoryName}</span>}
            <span className={`item-status-tag status-${item.status}`}>{statusLabel(item.status)}</span>
            <span className={`item-meta-price${price ? "" : " is-empty"}`}>{price || "Sem preço"}</span>
            {item.quantity > 1 && <span className="item-quantity-tag">{item.quantity} un.</span>}
          </div>
        </div>
      </div>
    </div>
  );
});

/** Resumo da casa inteira na visão geral: "8 cômodos, 2 abertos", com o convite quando há trancados. */
export function LockedHouseNote({
  categories,
  items,
  onOpenAll,
}: {
  categories: { id: string; locked?: boolean }[];
  items: { categoryId: string }[];
  onOpenAll: () => void;
}) {
  const locked = new Set(categories.filter((category) => category.locked).map((category) => category.id));
  if (locked.size === 0) return null;
  const open = categories.length - locked.size;
  const lockedItems = items.filter((item) => locked.has(item.categoryId)).length;
  return (
    <section className="locked-house-note" aria-label="Cômodos do plano gratuito">
      <p>
        <strong>
          {categories.length} cômodos, {open} {open === 1 ? "aberto" : "abertos"}.
        </strong>
        <span>
          {lockedItems > 0
            ? ` ${lockedItems} ${lockedItems === 1 ? "item espera" : "itens esperam"} nos cômodos trancados.`
            : " Os outros cômodos estão trancados no plano gratuito."}
        </span>
      </p>
      <Button variant="brand" size="brand" type="button" className="button button-outline button-small" onClick={onOpenAll}>
        <Lock size={16} aria-hidden="true" /> Abrir todos os cômodos
      </Button>
    </section>
  );
}

/**
 * Destaque do convite aos planos quando a pessoa tocou num cômodo trancado: a casa inteira que ela montou, quantos
 * cômodos estão abertos e quantos itens esperam nos trancados.
 */
export function PaywallLockedHighlight({
  categories,
  items,
}: {
  categories: { id: string; locked?: boolean }[];
  items: { categoryId: string }[];
}) {
  const locked = new Set(categories.filter((category) => category.locked).map((category) => category.id));
  if (locked.size === 0) return null;
  const open = categories.length - locked.size;
  const waiting = items.filter((item) => locked.has(item.categoryId)).length;
  return (
    <div className="paywall-locked-highlight">
      <span className="locked-room-card-icon" aria-hidden="true">
        <Unlock size={20} />
      </span>
      <p>
        <strong>
          Sua casa tem {categories.length} cômodos e {items.length} {items.length === 1 ? "item" : "itens"}.
        </strong>{" "}
        No plano gratuito, {open === 1 ? "1 fica aberto" : `${open} ficam abertos`} para editar
        {waiting > 0 ? ` e ${waiting} ${waiting === 1 ? "item espera" : "itens esperam"} nos trancados` : ""}. Com um plano,
        todos os cômodos se abrem na hora, sem perder nada.
      </p>
    </div>
  );
}
