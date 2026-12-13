// Chamadas da tela Meu condomínio. O código de convite vai sempre no corpo, nunca no caminho (não entra em logs de rota).
import { apiRequest } from '../api';
import type {
  CondoDetail,
  CondoListResponse,
  CondoPriceRange,
  CondoReportReason,
  CondoService,
  CondoTargetType,
} from '../../shared/condo';

const base = (condoId: string) => `/api/condos/${encodeURIComponent(condoId)}`;
const post = <T>(path: string, body?: unknown, method = 'POST') =>
  apiRequest<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });

export const fetchCondos = () => apiRequest<CondoListResponse>('/api/condos');
export const fetchCondo = (condoId: string) => apiRequest<CondoDetail>(base(condoId));

export const createCondo = (input: { name: string; city?: string; state?: string; nickname?: string }) =>
  post<CondoDetail>('/api/condos', input);
export const joinCondo = (input: { code: string; nickname?: string }) => post<CondoDetail>('/api/condos/join', input);

export const updateCondoMe = (condoId: string, input: { nickname?: string; block?: string; unit?: string }) =>
  post<CondoDetail>(`${base(condoId)}/me`, input, 'PATCH');
export const leaveCondo = (condoId: string) => post<void>(`${base(condoId)}/me`, undefined, 'DELETE');
export const regenerateCondoCode = (condoId: string) => post<CondoDetail>(`${base(condoId)}/code`);

export interface RecommendationInput {
  service: CondoService;
  providerName: string;
  rating: number;
  comment: string;
  priceRange: CondoPriceRange | null;
  contactAuthorized: boolean;
  contact?: string;
}
export const addRecommendation = (condoId: string, input: RecommendationInput) =>
  post<CondoDetail>(`${base(condoId)}/recommendations`, input);
export const deleteRecommendation = (condoId: string, id: string) =>
  post<CondoDetail>(`${base(condoId)}/recommendations/${encodeURIComponent(id)}`, undefined, 'DELETE');
export const addEndorsement = (condoId: string, recommendationId: string, input: { rating: number; comment: string }) =>
  post<CondoDetail>(`${base(condoId)}/recommendations/${encodeURIComponent(recommendationId)}/endorsements`, input);
export const deleteEndorsement = (condoId: string, id: string) =>
  post<CondoDetail>(`${base(condoId)}/endorsements/${encodeURIComponent(id)}`, undefined, 'DELETE');

export const createInterestList = (condoId: string, input: { title: string; description: string; service: CondoService }) =>
  post<CondoDetail>(`${base(condoId)}/lists`, input);
export const toggleInterest = (condoId: string, listId: string, interested: boolean) =>
  post<{ interestCount: number; interested: boolean }>(`${base(condoId)}/lists/${encodeURIComponent(listId)}/interest`, { interested });
export const closeInterestList = (condoId: string, listId: string) =>
  post<CondoDetail>(`${base(condoId)}/lists/${encodeURIComponent(listId)}/close`);
export const deleteInterestList = (condoId: string, listId: string) =>
  post<CondoDetail>(`${base(condoId)}/lists/${encodeURIComponent(listId)}`, undefined, 'DELETE');

export const moderateCondoContent = (condoId: string, input: { targetType: CondoTargetType; targetId: string; hidden: boolean }) =>
  post<CondoDetail>(`${base(condoId)}/moderation`, input);
export const reportCondoContent = (condoId: string, input: { targetType: CondoTargetType; targetId: string; reason: CondoReportReason }) =>
  post<{ reported: true }>(`${base(condoId)}/reports`, input);
