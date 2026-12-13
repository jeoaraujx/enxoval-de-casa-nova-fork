import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/src/components/ui/button";
import { Textarea } from "@/src/components/ui/textarea";
import { ListPlus } from "@/src/components/icons";
import {
  ApiError,
  createItem,
  fetchPasteListLimits,
  LIMIT_REACHED_EVENT,
  matchCatalogNames,
  undoPasteList,
  type LimitReachedDetail,
} from "../api";
import { capture } from "../analytics";
import { foldText } from "../catalog/normalize";
import { ITEM_STATUS_META } from "../itemStatus";
import { openLockedRoomPaywall } from "../lockedRooms";
import { isLimitCode } from "../plans";
import type { CatalogNameMatch, EnxovalCategory, EnxovalItem } from "../types";
import {
  defaultPasteRoom,
  fitPasteToPlan,
  parsePastedList,
  PASTE_LIMITS,
  resolvePasteRooms,
  type PasteBlock,
  type PasteEntry,
  type PasteListResult,
  type PastePlanLimits,
} from "../utils/pasteList";
import { Dialog } from "./Dialog";
import "../pasteList.css";

const EXAMPLE = `Cozinha:
- Jogo de panelas R$ 350
- 2 jogos de pratos
Quarto:
- Jogo de cama casal
✅ Travesseiros x2`;

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);

type Phase = "write" | "review" | "saving";
type CatalogState = "idle" | "loading" | "ready" | "failed";
type LimitsState = "loading" | "ready" | "failed";

/** O que a prévia sabe do plano: limites, vagas de cômodo livres e cômodos trancados (casa toda com cadeado). */
interface PasteLimits extends PastePlanLimits {
  lockedIds: ReadonlySet<string> | null;
}

/** Lista de nomes em português: "A", "A e B", "A, B e C". */
const joinNames = (names: readonly string[]) =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;

interface PasteListDialogProps {
  isOpen: boolean;
  onClose: () => void;
  enxovalId: string;
  categories: EnxovalCategory[];
  items: EnxovalItem[];
  activeCategoryId: string;
  /** Relê o enxoval depois de criar ou desfazer. */
  onRefresh: () => Promise<void> | void;
  showToast: (text: string, undo?: () => Promise<void> | void) => void;
}

/** "Colar uma lista": texto livre (ChatGPT, bloco de notas, WhatsApp) vira itens, com prévia antes de criar. */
export function PasteListDialog(props: PasteListDialogProps) {
  // Remonta a cada abertura: cada colagem começa do zero.
  return props.isOpen ? <PasteListFlow {...props} /> : null;
}

function PasteListFlow({ onClose, enxovalId, categories, items, activeCategoryId, onRefresh, showToast }: PasteListDialogProps) {
  const [phase, setPhase] = useState<Phase>("write");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [parsed, setParsed] = useState<PasteListResult | null>(null);
  const [matches, setMatches] = useState<(CatalogNameMatch | null)[]>([]);
  const [catalogState, setCatalogState] = useState<CatalogState>("idle");
  const [limits, setLimits] = useState<PasteLimits | null>(null);
  const [limitsState, setLimitsState] = useState<LimitsState>("loading");
  const [moveTarget, setMoveTarget] = useState("");
  const [moved, setMoved] = useState(0);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [rooms, setRooms] = useState<ReadonlyMap<string, string>>(new Map());
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const stopRef = useRef(false);

  // Limites do plano de quem é dono do enxoval, vagas de cômodo e cômodos trancados, para avisar antes o que não cabe.
  // Sem resposta, vale o cadeado que o app já conhece e o servidor avisa o resto depois.
  useEffect(() => {
    let alive = true;
    fetchPasteListLimits(enxovalId)
      .then((value) => {
        if (!alive) return;
        setLimits({
          environments: value.environments,
          itemsPerEnvironment: value.itemsPerEnvironment,
          freeSlots: value.roomSlots ? (value.roomSlots.limit === null ? null : value.roomSlots.free) : undefined,
          lockedIds: value.lockedCategoryIds ? new Set(value.lockedCategoryIds) : null,
        });
        setLimitsState("ready");
      })
      .catch(() => { if (alive) setLimitsState("failed"); });
    return () => { alive = false; };
  }, [enxovalId]);

  // O catálogo diz o cômodo das linhas que vieram sem título (como na importação de planilha).
  useEffect(() => {
    if (!parsed) return;
    const pending = parsed.items.map((item, index) => ({ item, index })).filter(({ item }) => !item.room);
    if (!pending.length) {
      setMatches([]);
      setCatalogState("ready");
      return;
    }
    setCatalogState("loading");
    const controller = new AbortController();
    matchCatalogNames(pending.map(({ item }) => item.name), controller.signal)
      .then(({ results }) => {
        const aligned: (CatalogNameMatch | null)[] = parsed.items.map(() => null);
        pending.forEach(({ index }, position) => { aligned[index] = results[position] ?? null; });
        setMatches(aligned);
        setCatalogState("ready");
      })
      .catch(() => { if (!controller.signal.aborted) setCatalogState("failed"); });
    return () => controller.abort();
  }, [parsed]);

  const categoryNames = useMemo(() => categories.map((category) => category.name), [categories]);
  // Cômodos trancados: a resposta do servidor manda; antes dela (ou sem ela), o que o app já sabe.
  const isLocked = useMemo(() => {
    const ids = limits?.lockedIds ?? new Set(categories.filter((category) => category.locked).map((category) => category.id));
    return (category: EnxovalCategory) => ids.has(category.id);
  }, [limits, categories]);
  const lockedNames = useMemo(() => categories.filter(isLocked).map((category) => category.name), [categories, isLocked]);
  const openNames = useMemo(() => categories.filter((category) => !isLocked(category)).map((category) => category.name), [categories, isLocked]);
  const activeCategory = categories.find((category) => category.id === activeCategoryId);
  const activeOpenName = activeCategory && !isLocked(activeCategory) ? activeCategory.name : null;

  // Cômodo sugerido: sempre um aberto (ou um novo, se ainda houver vaga). Recebe o que não tem título nem catálogo e
  // o que a lista pede em cômodo novo quando não há mais vaga.
  const fallback = useMemo(() => {
    if (!parsed) return "";
    const first = resolvePasteRooms(parsed.items, categoryNames, matches, "");
    return defaultPasteRoom(activeOpenName, openNames, first.map((entry) => entry.categoryName).filter(Boolean), lockedNames);
  }, [parsed, categoryNames, matches, activeOpenName, openNames, lockedNames]);

  const entries = useMemo<PasteEntry[]>(
    () => (parsed ? resolvePasteRooms(parsed.items, categoryNames, matches, fallback) : []),
    [parsed, categoryNames, matches, fallback],
  );

  const final = useMemo(
    () => entries.map((entry) => ({ ...entry, categoryName: rooms.get(entry.key) ?? entry.categoryName, included: !excluded.has(entry.key) })),
    [entries, rooms, excluded],
  );
  const existingCounts = useMemo(
    () => categories.map((category) => ({
      name: category.name,
      itemCount: items.filter((item) => item.categoryId === category.id).length,
      locked: isLocked(category),
    })),
    [categories, items, isLocked],
  );
  const fit = useMemo(
    () => fitPasteToPlan(final, existingCounts, limits ?? { environments: null, itemsPerEnvironment: null, freeSlots: null }, { fallback }),
    [final, existingCounts, limits, fallback],
  );
  // O que vai para o servidor: só o que cabe, já no cômodo de destino (o sugerido, quando o cômodo novo não tem vaga).
  const toCreate = final
    .map((entry, index) => ({ ...entry, categoryName: fit.targets[index] ?? entry.categoryName, blocked: fit.blocked[index] }))
    .filter((entry) => entry.included && entry.blocked === null);
  const blockedCount = fit.blocked.filter(Boolean).length;
  const lockedEntries = final.filter((entry, index) => entry.included && fit.blocked[index] === "locked");
  const redirectedCount = fit.redirected.reduce((total, move) => total + move.count, 0);
  // Para onde dá para levar as linhas de cômodo trancado: cômodos abertos que ainda aceitam itens.
  const moveOptions = fit.openRooms;
  const moveTo = moveOptions.some((room) => room.name === moveTarget) ? moveTarget : (moveOptions[0]?.name ?? "");

  // Cômodos para escolher: os do enxoval e os que a lista pede, sem repetir.
  const roomOptions = useMemo(() => {
    const names: string[] = [];
    for (const name of [...categoryNames, ...entries.map((entry) => entry.categoryName)])
      if (name && !names.some((known) => foldText(known) === foldText(name))) names.push(name);
    return names;
  }, [categoryNames, entries]);
  const lockedKeys = useMemo(() => new Set(lockedNames.map(foldText)), [lockedNames]);

  // Grupos na ordem em que aparecem; "Escolha o cômodo" primeiro, com o que ninguém soube dizer.
  const groups = useMemo(() => {
    const choose: number[] = [];
    const byRoom = new Map<string, { name: string; indexes: number[] }>();
    final.forEach((entry, index) => {
      if (entry.source === "choice" && !rooms.has(entry.key)) {
        choose.push(index);
        return;
      }
      const key = foldText(entry.categoryName);
      if (!byRoom.has(key)) byRoom.set(key, { name: entry.categoryName, indexes: [] });
      byRoom.get(key)!.indexes.push(index);
    });
    return { choose, rooms: [...byRoom.values()] };
  }, [final, rooms]);

  function read() {
    const result = parsePastedList(text);
    if (!result.items.length) {
      setError("Não encontrei itens nesse texto. Escreva um item por linha, como no exemplo.");
      return;
    }
    setError("");
    setParsed(result);
    setExcluded(new Set());
    setRooms(new Map());
    setMoved(0);
    setPhase("review");
  }

  function openPlans() {
    // Cômodo trancado: o mesmo convite do resto do app ("Abra todos os cômodos da sua casa").
    if (fit.lockedRooms.length) {
      openLockedRoomPaywall("paste_list");
      return;
    }
    const code = fit.blockedRooms.length ? "LIMIT_REACHED_ENVIRONMENTS" : "LIMIT_REACHED_ITEMS";
    const message = fit.blockedRooms.length
      ? `Sua lista pede ${plural(fit.newRooms.length + fit.blockedRooms.length, "cômodo novo", "cômodos novos")}. Abrindo a casa toda, cada um ganha o seu.`
      : "Sua lista tem mais itens do que cabem em um cômodo no plano gratuito. Nos planos, entra tudo de uma vez.";
    if (isLimitCode(code))
      window.dispatchEvent(new CustomEvent<LimitReachedDetail>(LIMIT_REACHED_EVENT, { detail: { code, message } }));
  }

  /** Leva as linhas de cômodo trancado para um cômodo aberto (escolha da pessoa). */
  function moveLockedLines() {
    if (!moveTo || !lockedEntries.length) return;
    setRooms((current) => {
      const next = new Map(current);
      for (const entry of lockedEntries) next.set(entry.key, moveTo);
      return next;
    });
    setMoved((count) => count + lockedEntries.length);
  }

  async function save() {
    if (!toCreate.length || catalogState === "loading" || limitsState === "loading") return;
    stopRef.current = false;
    setPhase("saving");
    setProgress({ done: 0, total: toCreate.length });
    const knownIds = new Set(categories.map((category) => category.id));
    const idByName = new Map(categories.map((category) => [foldText(category.name), category.id]));
    const createdItems: string[] = [];
    const createdCategories = new Set<string>();
    let failed = 0;
    for (const [index, entry] of toCreate.entries()) {
      if (stopRef.current) break;
      const categoryId = idByName.get(foldText(entry.categoryName));
      try {
        const result = await createItem({
          enxovalId,
          name: entry.item.name,
          ...(categoryId ? { categoryId } : { categoryName: entry.categoryName }),
          quantity: entry.item.quantity,
          priceCents: entry.item.priceCents,
          status: entry.item.status,
          description: entry.item.note,
          // A lista colada mantém a ordem: sem isso cada item novo passaria na frente do anterior.
          placement: "end",
        });
        createdItems.push(result.item.id);
        idByName.set(foldText(result.category.name), result.category.id);
        idByName.set(foldText(entry.categoryName), result.category.id);
        if (!knownIds.has(result.category.id)) createdCategories.add(result.category.id);
      } catch (err) {
        failed += 1;
        // Sessão expirada ou limite do plano (o convite aos planos já abriu): continuar só repetiria o erro.
        if (err instanceof ApiError && (err.status === 401 || isLimitCode(err.code))) break;
      }
      setProgress({ done: index + 1, total: toCreate.length });
    }
    const count = createdItems.length;
    capture("paste_list_imported", {
      count,
      failed,
      rooms: new Set(toCreate.map((entry) => foldText(entry.categoryName))).size,
      new_rooms: createdCategories.size,
      from_headings: toCreate.filter((entry) => entry.source === "heading").length,
      from_catalog: toCreate.filter((entry) => entry.source === "catalog").length,
      chosen: toCreate.filter((entry) => entry.source === "choice" || rooms.has(entry.key)).length,
      skipped_lines: parsed?.skipped.length ?? 0,
      blocked_by_plan: blockedCount,
      bought: toCreate.filter((entry) => entry.item.status !== "researching").length,
      locked_lines: lockedEntries.length,
      redirected: redirectedCount,
      moved,
    });
    if (count) await onRefresh();
    onClose();
    if (!count) {
      showToast("Nenhum item foi adicionado. Tente de novo em instantes.");
      return;
    }
    const itemIds = [...createdItems];
    const categoryIds = [...createdCategories];
    let undone = false;
    showToast(
      `${plural(count, "item entrou", "itens entraram")} na sua lista${failed ? `; ${plural(failed, "não coube", "não couberam")}` : ""}.`,
      async () => {
        if (undone) return;
        undone = true;
        try {
          const result = await undoPasteList(enxovalId, { itemIds, categoryIds });
          capture("paste_list_undone", { count: result.removedItems.length });
          await onRefresh();
        } catch {
          undone = false;
          // O aviso fecha depois do Desfazer; o recado entra logo em seguida, no lugar dele.
          window.setTimeout(() => showToast("Não consegui desfazer agora. Os itens continuam na lista; apague pelo item se quiser."), 0);
        }
      },
    );
  }

  const saving = phase === "saving";
  const catalogLoading = catalogState === "loading" || limitsState === "loading";
  const skipped = parsed?.skipped.length ?? 0;
  const roomCount = new Set(toCreate.map((entry) => foldText(entry.categoryName))).size;

  const renderRow = (index: number) => {
    const entry = final[index];
    const block: PasteBlock | null = fit.blocked[index];
    const target = fit.targets[index] ?? entry.categoryName;
    const id = `paste-item-${index}`;
    const meta = [
      entry.item.quantity > 1 ? `${entry.item.quantity} un.` : "",
      entry.item.priceCents !== null ? money(entry.item.priceCents) : "",
      entry.item.status !== "researching" ? ITEM_STATUS_META[entry.item.status].label : "",
    ].filter(Boolean);
    return (
      <li key={entry.key} className={`paste-row${entry.included ? "" : " is-off"}${block ? " is-blocked" : ""}`}>
        <label className="paste-row-check" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={entry.included}
            disabled={saving}
            onChange={(event) => setExcluded((current) => {
              const next = new Set(current);
              if (event.target.checked) next.delete(entry.key);
              else next.add(entry.key);
              return next;
            })}
          />
          <span className="paste-row-text">
            <strong>{entry.item.name}</strong>
            {meta.length > 0 && <small>{meta.join(" · ")}</small>}
          </span>
        </label>
        <div className="paste-row-room">
          <select
            aria-label={`Cômodo de ${entry.item.name}`}
            value={entry.categoryName}
            disabled={saving || !entry.included}
            onChange={(event) => setRooms((current) => new Map(current).set(entry.key, event.target.value))}
          >
            {roomOptions.map((name) => (
              <option key={name} value={name}>{lockedKeys.has(foldText(name)) ? `${name} (trancado)` : name}</option>
            ))}
          </select>
          {block && entry.included && (
            <span className={`paste-pill${block === "locked" ? " is-locked" : ""}`}>
              {block === "locked" ? "Cômodo trancado" : block === "environments" ? "Sem vaga para cômodo novo" : "Cômodo cheio no gratuito"}
            </span>
          )}
          {!block && entry.included && target !== entry.categoryName && (
            <span className="paste-pill is-moved">Vai para {target}</span>
          )}
        </div>
      </li>
    );
  };

  return (
    <Dialog title="Colar uma lista" isOpen onClose={onClose} busy={saving} className="paste-dialog">
      <div className="paste-flow">
        {phase === "write" && (
          <>
            <section className="paste-opening" aria-labelledby="paste-opening-title">
              <span className="paste-opening-icon" aria-hidden="true"><ListPlus size={22} strokeWidth={1.6} /></span>
              <h3 id="paste-opening-title">Cole a lista que você já tem</h3>
              <p>Fez no ChatGPT, no bloco de notas ou recebeu pelo WhatsApp? Cole aqui que a gente separa em itens e cômodos.</p>
            </section>
            <label className="paste-field">
              <span>Sua lista</span>
              <Textarea
                value={text}
                onChange={(event) => { setText(event.target.value.slice(0, PASTE_LIMITS.maxChars)); setError(""); }}
                rows={9}
                placeholder={EXAMPLE}
                className="paste-textarea"
                aria-describedby="paste-hint"
                data-dialog-autofocus
              />
            </label>
            <p id="paste-hint" className="paste-hint">
              Um item por linha. Títulos como "Cozinha:" viram o cômodo dos itens de baixo; quantidade, preço e ✅ também são lidos.
            </p>
            {error && <p role="alert" className="form-error">{error}</p>}
            <div className="paste-actions">
              <Button variant="brand" size="brand" type="button" className="button button-dark" disabled={!text.trim()} onClick={read}>
                Separar os itens
              </Button>
            </div>
          </>
        )}

        {phase === "review" && parsed && (
          <>
            <section className="paste-opening" aria-labelledby="paste-review-title">
              <h3 id="paste-review-title">
                {plural(parsed.items.length, "item encontrado", "itens encontrados")}
              </h3>
              <p>
                {catalogLoading
                  ? "Procurando o cômodo de cada item…"
                  : `Em ${plural(new Set(final.map((entry) => foldText(entry.categoryName))).size, "cômodo", "cômodos")}. Desmarque o que não quiser e troque o cômodo se precisar.`}
              </p>
              <Button
                variant="brand"
                size="brand"
                type="button"
                className="button button-dark"
                disabled={!toCreate.length || catalogLoading}
                onClick={() => void save()}
              >
                {catalogLoading ? "Só um instante…" : toCreate.length ? `Adicionar ${plural(toCreate.length, "item", "itens")}` : "Nada para adicionar"}
              </Button>
            </section>

            {(blockedCount > 0 || redirectedCount > 0) && (
              <section className="paste-plan" aria-labelledby="paste-plan-title">
                <h4 id="paste-plan-title">
                  {blockedCount > 0
                    ? `${plural(blockedCount, "item não entra", "itens não entram")} no plano gratuito`
                    : "Sua lista pede cômodos novos"}
                </h4>
                {fit.lockedRooms.length > 0 && (
                  <p>
                    {joinNames(fit.lockedRooms)} {fit.lockedRooms.length === 1 ? "está trancado" : "estão trancados"} no plano gratuito.
                    {" "}{plural(lockedEntries.length, "item fica", "itens ficam")} de fora por enquanto.
                  </p>
                )}
                {fit.redirected.map((move) => (
                  <p key={move.from}>
                    Sem vaga para um cômodo novo: {plural(move.count, "item", "itens")} de {move.from} {move.count === 1 ? "foi" : "foram"} para {move.to}.
                  </p>
                ))}
                {fit.blockedRooms.some((name) => !fit.redirected.some((move) => foldText(move.from) === foldText(name))) && (
                  <p>Sem vaga para cômodo novo: {joinNames(fit.blockedRooms.filter((name) => !fit.redirected.some((move) => foldText(move.from) === foldText(name))))} ficou de fora.</p>
                )}
                {fit.blocked.includes("items") && limits?.itemsPerEnvironment ? <p>Cada cômodo aberto guarda até {limits.itemsPerEnvironment} itens no gratuito.</p> : null}
                <p>Abrindo a casa toda, sua lista entra inteira, cada item no seu cômodo.</p>
                {lockedEntries.length > 0 && moveOptions.length > 0 && (
                  <div className="paste-move">
                    <label className="paste-move-field">
                      <span>Ou leve {lockedEntries.length === 1 ? "este item" : "estes itens"} para um cômodo aberto</span>
                      <select value={moveTo} onChange={(event) => setMoveTarget(event.target.value)}>
                        {moveOptions.map((room) => (
                          <option key={room.name} value={room.name}>
                            {room.room === null ? room.name : `${room.name} (cabem ${room.room})`}
                          </option>
                        ))}
                      </select>
                    </label>
                    <Button variant="outline" type="button" className="paste-plan-button" onClick={moveLockedLines}>
                      {lockedEntries.length === 1 ? "Mover o item" : `Mover ${lockedEntries.length} itens`}
                    </Button>
                  </div>
                )}
                <Button variant="outline" type="button" className="paste-plan-button" onClick={openPlans}>
                  {fit.lockedRooms.length || fit.blockedRooms.length ? "Abrir todos os cômodos" : "Conhecer os planos"}
                </Button>
              </section>
            )}

            {(catalogState === "failed" || parsed.truncated || skipped > 0 || fit.newRooms.length > 0) && (
              <ul className="paste-notes">
                {fit.newRooms.length > 0 && <li>Cômodos novos: {fit.newRooms.join(", ")}.</li>}
                {skipped > 0 && <li>Deixei de fora {plural(skipped, "linha", "linhas")}: títulos, frases, linhas sem item ou repetidas.</li>}
                {parsed.truncated && <li>O texto era muito longo e o fim ficou de fora.</li>}
                {catalogState === "failed" && <li>Não consegui consultar o catálogo agora: confira o cômodo dos itens sem título.</li>}
              </ul>
            )}

            {groups.choose.length > 0 && (
              <section className="paste-group is-choice" aria-labelledby="paste-group-choice">
                <h4 id="paste-group-choice">Escolha o cômodo <span>{groups.choose.length}</span></h4>
                <p className="paste-hint">Não soube onde estes ficam. Já sugeri um cômodo; troque se precisar.</p>
                <ul>{groups.choose.map(renderRow)}</ul>
              </section>
            )}
            {groups.rooms.map((group, groupIndex) => (
              <section key={group.name} className="paste-group" aria-labelledby={`paste-group-${groupIndex}`}>
                <h4 id={`paste-group-${groupIndex}`}>{group.name} <span>{group.indexes.length}</span></h4>
                <ul>{group.indexes.map(renderRow)}</ul>
              </section>
            ))}

            <div className="paste-actions">
              <Button variant="ghost" type="button" className="paste-back" onClick={() => setPhase("write")}>Voltar ao texto</Button>
            </div>
          </>
        )}

        {saving && (
          <section className="paste-opening" aria-live="polite">
            <h3>Adicionando {progress.done} de {progress.total}…</h3>
            <progress className="import-progress" value={progress.done} max={Math.max(1, progress.total)} aria-label="Progresso" />
            <p>Mantenha esta janela aberta até terminar. {roomCount > 1 ? `São ${roomCount} cômodos.` : ""}</p>
            <Button variant="outline" type="button" onClick={() => { stopRef.current = true; }}>Parar</Button>
          </section>
        )}
      </div>
    </Dialog>
  );
}
