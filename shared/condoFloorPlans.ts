// Medidas da planta no Meu condomínio: quem já mediu o apartamento deixa as medidas dos cômodos para os vizinhos da
// mesma planta. A planta guarda só o nome curto escolhido pela pessoa e, por cômodo, o nome e os espaços (cômodo
// inteiro, nichos e portas) no mesmo formato da exportação do "Cabe no meu apê" (`PortableSpace`, sem ids).
// Regras puras: o servidor valida com elas e o app usa as mesmas para sugerir o destino e explicar o que vai entrar.
import {
  MAX_CM,
  MAX_SPACE_NAME_LENGTH,
  MAX_SPACES_PER_ROOM,
  MIN_CM,
  isSpaceKind,
  type PortableSpace,
  type SpaceKind,
} from './fit.ts';

export const FLOOR_PLAN_LIMITS = {
  /** Plantas por condomínio (contando as ocultas). */
  perCondo: 20,
  /** Plantas por pessoa em cada condomínio: uma pessoa não ocupa a página toda. */
  perAuthor: 3,
  /** Nome da planta ("Final 03, 2 quartos"). */
  name: 80,
  /** Nome do cômodo dentro da planta. */
  roomName: 40,
  /** Cômodos numa planta. */
  rooms: 20,
  /** Tamanho máximo do JSON dos cômodos, em bytes. */
  jsonBytes: 32_000,
} as const;

export interface FloorPlanRoom {
  name: string;
  spaces: PortableSpace[];
}

export interface CondoFloorPlan {
  id: string;
  name: string;
  rooms: FloorPlanRoom[];
  spaceCount: number;
  authorName: string;
  mine: boolean;
  hidden: boolean;
  createdAt: string;
}

export interface CondoFloorPlansResponse {
  plans: CondoFloorPlan[];
  maxPlans: number;
  maxPerAuthor: number;
}

/** O que aconteceu com cada cômodo da planta ao copiar. */
export interface FloorPlanCopyResult {
  room: number;
  categoryId: string;
  added: number;
  /** Já havia espaço com o mesmo nome no cômodo de destino: o da pessoa fica, o da planta é pulado. */
  skippedSameName: number;
  /** O destino já tinha as medidas do cômodo inteiro (só cabe um por ambiente). */
  skippedRoom: number;
  /** Passaria do máximo de espaços por ambiente. */
  skippedLimit: number;
}

export interface FloorPlanCopyResponse {
  results: FloorPlanCopyResult[];
  added: number;
  skipped: number;
}

/** Sem acento, sem caixa e com espaços normalizados (para comparar nomes de cômodo e de espaço). */
export function foldName(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;

/** Texto de uma linha, aparado, sem caracteres de controle nem marcas de direção. `null` quando não serve. */
function cleanLine(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text || text.length > max || CONTROL.test(text)) return null;
  return text;
}

/** Nome da planta: até 80 caracteres, sem "@" (não é lugar de e-mail). */
export function floorPlanNameError(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return 'Dê um nome curto para a planta, como "Final 03, 2 quartos".';
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length > FLOOR_PLAN_LIMITS.name) return `O nome da planta pode ter até ${FLOOR_PLAN_LIMITS.name} caracteres.`;
  if (CONTROL.test(text)) return 'O nome da planta tem caracteres que não aceitamos.';
  if (text.includes('@')) return 'Use um nome para a planta, sem e-mail.';
  return null;
}

function cleanCm(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < MIN_CM || value > MAX_CM) return undefined;
  return Math.round(value * 10) / 10;
}

const DEFAULT_SPACE_NAME: Record<SpaceKind, string> = { comodo: 'Cômodo', nicho: 'Nicho', porta: 'Porta' };

/** Um espaço no formato portátil, conferido como a importação do "Cabe no meu apê" confere. */
export function cleanPortableSpace(raw: unknown): PortableSpace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (!isSpaceKind(body.kind)) return null;
  const name = body.name === undefined || body.name === null || body.name === ''
    ? DEFAULT_SPACE_NAME[body.kind]
    : cleanLine(body.name, MAX_SPACE_NAME_LENGTH);
  if (name === null) return null;
  const widthCm = cleanCm(body.widthCm);
  const heightCm = cleanCm(body.heightCm);
  const depthCm = body.kind === 'porta' ? null : cleanCm(body.depthCm);
  if (widthCm === undefined || heightCm === undefined || depthCm === undefined) return null;
  if (body.kind === 'porta' && (widthCm === null || heightCm === null)) return null;
  if (widthCm === null && heightCm === null && depthCm === null) return null;
  return { kind: body.kind, name, widthCm, heightCm, depthCm };
}

export type FloorPlanRoomsResult = { ok: true; rooms: FloorPlanRoom[]; spaceCount: number } | { ok: false; error: string };

/** Confere os cômodos de uma planta: nomes, espaços válidos, um "cômodo inteiro" por cômodo e os limites de tamanho. */
export function validateFloorPlanRooms(raw: unknown): FloorPlanRoomsResult {
  if (!Array.isArray(raw) || raw.length === 0) return { ok: false, error: 'Escolha pelo menos um cômodo com medidas.' };
  if (raw.length > FLOOR_PLAN_LIMITS.rooms) return { ok: false, error: `Uma planta guarda até ${FLOOR_PLAN_LIMITS.rooms} cômodos.` };
  const rooms: FloorPlanRoom[] = [];
  const names = new Set<string>();
  let spaceCount = 0;
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { ok: false, error: 'Confira os cômodos da planta.' };
    const body = entry as Record<string, unknown>;
    const name = cleanLine(body.name, FLOOR_PLAN_LIMITS.roomName);
    if (!name) return { ok: false, error: `Cada cômodo precisa de um nome com até ${FLOOR_PLAN_LIMITS.roomName} caracteres.` };
    if (name.includes('@')) return { ok: false, error: 'Use nomes de cômodo, sem e-mail.' };
    if (names.has(foldName(name))) return { ok: false, error: `O cômodo ${name} aparece duas vezes.` };
    names.add(foldName(name));
    if (!Array.isArray(body.spaces) || body.spaces.length === 0) return { ok: false, error: `O cômodo ${name} está sem medidas.` };
    if (body.spaces.length > MAX_SPACES_PER_ROOM) return { ok: false, error: `Cada cômodo guarda até ${MAX_SPACES_PER_ROOM} espaços medidos.` };
    const spaces: PortableSpace[] = [];
    for (const rawSpace of body.spaces) {
      const space = cleanPortableSpace(rawSpace);
      if (!space) return { ok: false, error: `Confira as medidas de ${name}.` };
      spaces.push(space);
    }
    if (spaces.filter(space => space.kind === 'comodo').length > 1) return { ok: false, error: `${name} tem as medidas do cômodo inteiro mais de uma vez.` };
    spaceCount += spaces.length;
    rooms.push({ name, spaces });
  }
  if (new TextEncoder().encode(JSON.stringify(rooms)).length > FLOOR_PLAN_LIMITS.jsonBytes)
    return { ok: false, error: 'Essa planta ficou grande demais. Compartilhe menos cômodos.' };
  return { ok: true, rooms, spaceCount };
}

/**
 * Cômodo do enxoval sugerido para um cômodo da planta: mesmo nome sem acento e sem caixa; senão, um que comece igual
 * ("Quarto" e "Quarto casal"). Cômodo trancado nunca é sugerido (não recebe medidas). `null`: a pessoa escolhe.
 */
export function suggestFloorPlanTarget(roomName: string, categories: readonly { id: string; name: string; locked?: boolean }[]) {
  const open = categories.filter(category => !category.locked);
  const folded = foldName(roomName);
  const same = open.find(category => foldName(category.name) === folded);
  if (same) return same.id;
  const prefix = open.find(category => {
    const other = foldName(category.name);
    return other.startsWith(`${folded} `) || folded.startsWith(`${other} `);
  });
  return prefix?.id ?? null;
}

/**
 * O que entra ao copiar os espaços de um cômodo da planta para um cômodo que já tem espaços. Nada é apagado: soma.
 * Espaço com o mesmo nome (sem acento e sem caixa) que um que a pessoa já tem é pulado (vale a medida dela);
 * "cômodo inteiro" só entra se o destino não tem; e o total respeita o máximo de espaços por ambiente.
 */
export function mergeFloorPlanSpaces(existing: readonly { kind: SpaceKind; name: string }[], incoming: readonly PortableSpace[], max = MAX_SPACES_PER_ROOM) {
  const names = new Set(existing.map(space => foldName(space.name)));
  let hasRoom = existing.some(space => space.kind === 'comodo');
  let total = existing.length;
  const toAdd: PortableSpace[] = [];
  let skippedSameName = 0, skippedRoom = 0, skippedLimit = 0;
  for (const space of incoming) {
    if (names.has(foldName(space.name))) { skippedSameName += 1; continue; }
    if (space.kind === 'comodo' && hasRoom) { skippedRoom += 1; continue; }
    if (total >= max) { skippedLimit += 1; continue; }
    toAdd.push(space);
    names.add(foldName(space.name));
    if (space.kind === 'comodo') hasRoom = true;
    total += 1;
  }
  return { toAdd, skippedSameName, skippedRoom, skippedLimit };
}
