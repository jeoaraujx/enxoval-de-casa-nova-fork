// Chamadas das "Medidas da planta" no Meu condomínio (server/condo/floorPlans.ts).
import { apiRequest } from '../api';
import type { CondoFloorPlansResponse, FloorPlanCopyResponse, FloorPlanRoom } from '../../shared/condoFloorPlans';

const base = (condoId: string) => `/api/condos/${encodeURIComponent(condoId)}/floor-plans`;
const send = <T>(path: string, body?: unknown, method = 'POST') =>
  apiRequest<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

export const fetchFloorPlans = (condoId: string) => apiRequest<CondoFloorPlansResponse>(base(condoId));
export const shareFloorPlan = (condoId: string, input: { name: string; rooms: FloorPlanRoom[] }) =>
  send<CondoFloorPlansResponse>(base(condoId), input);
export const deleteFloorPlan = (condoId: string, planId: string) =>
  send<CondoFloorPlansResponse>(`${base(condoId)}/${encodeURIComponent(planId)}`, undefined, 'DELETE');
export const setFloorPlanHidden = (condoId: string, planId: string, hidden: boolean) =>
  send<CondoFloorPlansResponse>(`${base(condoId)}/${encodeURIComponent(planId)}/visibility`, { hidden });
export const copyFloorPlan = (condoId: string, planId: string, input: { enxovalId: string; targets: { room: number; categoryId: string }[] }) =>
  send<FloorPlanCopyResponse>(`${base(condoId)}/${encodeURIComponent(planId)}/copy`, input);
