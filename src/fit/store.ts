// Estado do "Cabe no meu apê" fora do useWorkspace: espaços e medidas do enxoval aberto, num store pequeno lido com
// useSyncExternalStore. Assim a linha do item, o formulário e o diálogo de medidas leem o mesmo dado sem passar props
// pela árvore inteira (e sem invalidar a memorização das linhas a cada mudança).
import { useMemo, useSyncExternalStore } from "react";
import {
  assessItemFit,
  type Dimensions,
  type ItemFitAssessment,
  type ItemMeasurement,
  type MeasurementSource,
  type PortableSpace,
  type RoomSpace,
} from "../../shared/fit";
import * as api from "./api";

interface FitState {
  enxovalId: string | null;
  status: "idle" | "loading" | "ready" | "error";
  spaces: RoomSpace[];
  measurements: Record<string, ItemMeasurement>;
}

let state: FitState = { enxovalId: null, status: "idle", spaces: [], measurements: {} };
const listeners = new Set<() => void>();
let loadTicket = 0;

function setState(next: Partial<FitState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getSnapshot = () => state;

/** Carrega (ou recarrega) os espaços e medidas de um enxoval. Chamado pelo RoomMeasuresHost. */
export async function loadFit(enxovalId: string | null | undefined, force = false) {
  if (!enxovalId) {
    loadTicket += 1;
    setState({ enxovalId: null, status: "idle", spaces: [], measurements: {} });
    return;
  }
  if (!force && state.enxovalId === enxovalId && state.status !== "error") return;
  const ticket = ++loadTicket;
  setState({ enxovalId, status: "loading", ...(state.enxovalId === enxovalId ? {} : { spaces: [], measurements: {} }) });
  try {
    const data = await api.fetchFit(enxovalId);
    if (ticket !== loadTicket) return;
    setState({
      status: "ready",
      spaces: data.spaces,
      measurements: Object.fromEntries(data.measurements.map((entry) => [entry.itemId, entry])),
    });
  } catch {
    if (ticket === loadTicket) setState({ status: "error" });
  }
}

export function useFitState() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useRoomSpaces(categoryId: string | null | undefined) {
  const { spaces } = useFitState();
  return useMemo(() => (categoryId ? spaces.filter((space) => space.categoryId === categoryId) : []), [spaces, categoryId]);
}

export function useItemMeasurement(itemId: string): ItemMeasurement | null {
  return useFitState().measurements[itemId] ?? null;
}

/** Resultado do item contra os espaços do ambiente dele. `null` sem medidas ou sem espaços medidos. */
export function useItemFit(item: { id: string; name: string; categoryId: string }): ItemFitAssessment | null {
  const { spaces, measurements } = useFitState();
  const measurement = measurements[item.id] ?? null;
  return useMemo(() => {
    if (!measurement) return null;
    const roomSpaces = spaces.filter((space) => space.categoryId === item.categoryId);
    return assessItemFit({ name: item.name, dimensions: measurement, spaceId: measurement.spaceId }, roomSpaces);
  }, [spaces, measurement, item.name, item.categoryId]);
}

export function isFitReady() {
  return state.status === "ready";
}

export async function saveSpace(categoryId: string, draft: api.SpaceDraft, spaceId?: string) {
  const saved = spaceId ? await api.updateSpace(spaceId, draft) : await api.createSpace(categoryId, draft);
  const exists = state.spaces.some((space) => space.id === saved.id);
  const measurements = saved.kind === "porta"
    ? Object.fromEntries(Object.entries(state.measurements).map(([id, entry]) => [id, entry.spaceId === saved.id ? { ...entry, spaceId: null } : entry]))
    : state.measurements;
  setState({
    spaces: exists ? state.spaces.map((space) => (space.id === saved.id ? saved : space)) : [...state.spaces, saved],
    measurements,
  });
  return saved;
}

export async function removeSpace(spaceId: string) {
  await api.deleteSpace(spaceId);
  setState({
    spaces: state.spaces.filter((space) => space.id !== spaceId),
    measurements: Object.fromEntries(
      Object.entries(state.measurements).map(([id, entry]) => [id, entry.spaceId === spaceId ? { ...entry, spaceId: null } : entry]),
    ),
  });
}

export async function saveItemMeasurement(
  itemId: string,
  value: Dimensions & { spaceId: string | null; source: MeasurementSource },
) {
  const { measurement } = await api.putItemMeasurement(itemId, value);
  const measurements = { ...state.measurements };
  if (measurement) measurements[itemId] = measurement;
  else delete measurements[itemId];
  setState({ measurements });
  return measurement;
}

/** Copia as medidas de um ambiente para outro (mesma planta). Para a integração com "Meu condomínio". */
export async function copyRoomSpaces(fromCategoryId: string, toCategoryId: string, mode: "append" | "replace" = "replace") {
  const exported = await api.exportRoomSpaces(fromCategoryId);
  return importRoomSpaces(toCategoryId, exported.spaces, mode);
}

export async function importRoomSpaces(categoryId: string, spaces: PortableSpace[], mode: "append" | "replace" = "append") {
  const { spaces: saved } = await api.importRoomSpaces(categoryId, spaces, mode);
  const kept = mode === "replace" ? state.spaces.filter((space) => space.categoryId !== categoryId) : state.spaces;
  // Trocar os espaços apaga os antigos: no banco o "onde vai ficar" dos itens volta a vazio, e aqui também.
  const removed = new Set(state.spaces.filter((space) => !kept.includes(space)).map((space) => space.id));
  const measurements = removed.size
    ? Object.fromEntries(Object.entries(state.measurements).map(([id, entry]) =>
        [id, entry.spaceId && removed.has(entry.spaceId) ? { ...entry, spaceId: null } : entry]))
    : state.measurements;
  setState({ spaces: [...kept, ...saved], measurements });
  return saved;
}

// ---------------------------------------------------------------------------------------------
// Abrir o diálogo de medidas de qualquer lugar (menu do ambiente, cartão da lista, formulário do item, planejamento)
// ---------------------------------------------------------------------------------------------

export const ROOM_MEASURES_EVENT = "casamia:open-room-measures";
export type RoomMeasuresDetail = { categoryId: string; entry: string };

/**
 * Abre o diálogo "Medidas do cômodo" do ambiente. Quem integra (ex.: a etapa `actionKey: 'measure'` do planejamento)
 * só precisa chamar isto; o RoomMeasuresHost montado no App escuta o evento.
 */
export function openRoomMeasures(categoryId: string, entry = "other") {
  window.dispatchEvent(new CustomEvent<RoomMeasuresDetail>(ROOM_MEASURES_EVENT, { detail: { categoryId, entry } }));
}
