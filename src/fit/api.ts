// Chamadas do "Cabe no meu apê". Usa o mesmo `request` do app (erros na voz da marca, sessão expirada, analytics).
import { apiRequest } from "../api";
import type {
  Dimensions,
  FitData,
  ItemMeasurement,
  MeasureReading,
  MeasurementSource,
  PortableSpace,
  RoomSpace,
  RoomSpacesExport,
} from "../../shared/fit";

export type SpaceDraft = Partial<PortableSpace>;

export function fetchFit(enxovalId: string) {
  return apiRequest<FitData>(`/api/enxovais/${encodeURIComponent(enxovalId)}/fit`);
}

export function createSpace(categoryId: string, space: SpaceDraft) {
  return apiRequest<RoomSpace>(`/api/categories/${encodeURIComponent(categoryId)}/spaces`, {
    method: "POST",
    body: JSON.stringify(space),
  });
}

export function updateSpace(spaceId: string, space: SpaceDraft) {
  return apiRequest<RoomSpace>(`/api/spaces/${encodeURIComponent(spaceId)}`, {
    method: "PATCH",
    body: JSON.stringify(space),
  });
}

export function deleteSpace(spaceId: string) {
  return apiRequest<void>(`/api/spaces/${encodeURIComponent(spaceId)}`, { method: "DELETE" });
}

export function exportRoomSpaces(categoryId: string) {
  return apiRequest<RoomSpacesExport>(`/api/categories/${encodeURIComponent(categoryId)}/spaces/export`);
}

export function importRoomSpaces(categoryId: string, spaces: PortableSpace[], mode: "append" | "replace" = "append") {
  return apiRequest<{ spaces: RoomSpace[] }>(`/api/categories/${encodeURIComponent(categoryId)}/spaces/import`, {
    method: "POST",
    body: JSON.stringify({ spaces, mode }),
  });
}

export function putItemMeasurement(
  itemId: string,
  measurement: Dimensions & { spaceId: string | null; source: MeasurementSource },
) {
  return apiRequest<{ measurement: ItemMeasurement | null }>(`/api/items/${encodeURIComponent(itemId)}/measurements`, {
    method: "PUT",
    body: JSON.stringify(measurement),
  });
}

/** Leitura com IA das medidas de um link já lido (só quando a ficha da loja não trouxe medidas). */
export function readLinkMeasurements(url: string, enxovalId: string, name?: string) {
  return apiRequest<MeasureReading>("/api/products/measurements", {
    method: "POST",
    body: JSON.stringify({ url, enxovalId, name }),
  });
}
