import React,{
useCallback,
useEffect,
useMemo,
useRef,
useState,
} from "react";
import {
appRoutePath,
isAppPath,
parseAppRoute,
type AppRoute,
type WorkspaceView,
} from "../appRoute";
import { SESSION_EXPIRED_EVENT } from "../sessionActivity";
import { clearSubscriptionStatus } from "../subscriptionStatus";
import { consumeAuthReturn } from "../analytics/authReturn";
import {
  GOOGLE_AUTH_ERROR_MESSAGES,
  GOOGLE_AUTH_NOTICE_MESSAGES,
  isGoogleAuthErrorCode,
  isGoogleAuthNoticeCode,
} from "../../shared/googleAuth";

import {
ApiError,
createCategory as createCategoryRequest,
createEnxoval as createEnxovalRequest,
createItem as createItemRequest,
deleteCategory as deleteCategoryRequest,
deleteEnxoval as deleteEnxovalRequest,
deleteItem as deleteItemRequest,
deleteItemOnLeave,
fetchBootstrap,
fetchNinoStatus,
fetchEnxoval as fetchEnxovalRequest,
fetchInvitations as fetchInvitationsRequest,
inviteMember as inviteMemberRequest,
logout as logoutRequest,
openLockedRoom as openLockedRoomRequest,
removeMember as removeMemberRequest,
renameCategory as renameCategoryRequest,
reorderCategories as reorderCategoriesRequest,
reorderItems as reorderItemsRequest,
revokeInvitation as revokeInvitationRequest,
syncBilling,
updateEnxoval as updateEnxovalRequest,
updateItem as updateItemRequest,
} from "../api";
import { ItemRow } from "../components/ItemRow";
import { LockedItemRow } from "../components/LockedRooms";
import { lockedIds, lockedRoomError, openLockedRoomPaywall } from "../lockedRooms";
import { computeRoomSlots, type LockedRoomReason } from "../../shared/lockedRooms";
import { pickNextStep } from "../components/NextStepCard";
import { type PlanningUpdates } from "../components/PurchasePlan";
import { type UndoToastMessage } from "../components/UndoToast";
import type { NinoMode, NinoProposal, NinoStatus } from "../../shared/nino";
import * as analytics from "../analytics";
import { normalizeEnvironmentName } from "../data";
import { readStoredEnxovalId, storeEnxovalId, storeSignedInHint } from "../enxovais";
import {
DEFAULT_ITEM_STATUS,
activeItems,
discountApplies,
doneItems,
ITEM_STATUS_META,
isDoneStatus,
isItemStatus,
isPendingStatus,
sumBought,
sumItemDiscounts,
sumReceived,
withStatusUpdate,
type ItemStatus,
} from "../itemStatus";
import {
QUICK_FILTER_TITLE,
buyWeekRank,
computeListInsights,
dealIds,
groupByBuyWeek,
isBoughtWithoutPrice,
matchesAssignee,
matchesQuickFilter,
roomMoves,
roomSuggestions,
thisWeekIds,
type AssigneeFilter,
type QuickFilter,
} from "../listInsights";
import { buildPurchasePlan } from "../planning/purchasePlan";
import type {
AuthUser,
BootstrapData,
EnxovalCategory,
EnxovalInvitation,
EnxovalItem,
EnxovalMember,
EnxovalSummary,
EnxovalWorkspace,
ItemExtrasInput,
ItemTrackingInput,
} from "../types";
import { measureTextWidth } from "../utils/textWidth";
import { useItemCompletionOrder } from "./useItemCompletionOrder";
import { useStableCallback } from "./useStableCallback";

/** Quanto tempo a exclusão de um item espera um "Desfazer" antes de ir ao servidor (o aviso some antes disso). */
export const DELETE_UNDO_WINDOW_MS = 10_000;

/** Devolve o item à lista na posição em que estava (ou no fim, se a lista encolheu). */
export function restoreAt<T>(list: T[], item: T, index: number) {
  const next = [...list];
  next.splice(Math.min(index, next.length), 0, item);
  return next;
}

type ItemSortMode = "manual" | "name" | "updated" | "week";

const ITEM_EXTRA_KEYS = [
  "installments",
  "firstInstallmentOn",
  "purchasedAt",
  "paymentMethod",
  "installmentCents",
  "assigneeId",
  "giftFrom",
  "giftMessage",
  "thanked",
  "warrantyMonths",
  "warrantyUntil",
  "storeName",
] as const satisfies readonly (keyof ItemExtrasInput)[];
type CategorySwipeDirection = "next" | "previous";

const APP_NAME = "Casa Mia";
// A dica de "npm run dev" só existe no desenvolvimento: o Vite troca `import.meta.env.DEV` por
// `false` no build e remove o texto, então ela nunca chega ao bundle de produção.
const STALE_SERVER_MESSAGE = import.meta.env.DEV
  ? "O servidor está desatualizado e não reconheceu os dados do item (situação, desconto ou quantidade). Reinicie o servidor (npm run dev) e tente de novo."
  : "Não foi possível salvar o item agora. Atualize a página e tente novamente.";

/** Título padrão da aba. Janelas e telas específicas ainda mostram "Contexto | Casa Mia". */
const APP_TITLE = `${APP_NAME} | Enxoval de casa nova`;

function makeTitle(context?: string) {
  return context ? `${context} | ${APP_NAME}` : APP_TITLE;
}

function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const currencyFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const dateTimeFormatter = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function normalizePriceCents(priceCents: number | string | null | undefined) {
  if (typeof priceCents === "number" && Number.isFinite(priceCents))
    return Math.round(priceCents);
  if (typeof priceCents === "string" && priceCents.trim()) {
    const parsed = Number(priceCents);
    return Number.isFinite(parsed) ? Math.round(parsed) : null;
  }
  return null;
}

function formatCurrency(priceCents: number | string | null | undefined) {
  const normalizedPriceCents = normalizePriceCents(priceCents);
  return normalizedPriceCents !== null
    ? currencyFormatter.format(normalizedPriceCents / 100)
    : currencyFormatter.format(0);
}

function priceTextToCents(value: string) {
  const digits = value.replace(/\D/g, "");
  const cents = digits ? Number(digits) : 0;
  return cents > 0 ? cents : null;
}

function formatPriceInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 12);
  return digits ? currencyFormatter.format(Number(digits) / 100) : "";
}

function getUpdatedAtTime(item: Pick<EnxovalItem, "updatedAt">) {
  const time = new Date(item.updatedAt).getTime();
  return Number.isFinite(time) ? time : 0;
}

function formatUpdatedAt(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return dateTimeFormatter.format(date);
}

const SIDEBAR_MIN_WIDTH = 280;
// Estilos fixos do cabeçalho do celular: objetos estáveis, para não invalidar quem os recebe a cada render.
const MOBILE_HEADER_STYLE: React.CSSProperties = { paddingTop: "10px", paddingBottom: "10px" };
const MOBILE_TITLE_STYLE: React.CSSProperties = { fontSize: "20px" };
const MOBILE_CATEGORY_BAR_STYLE: React.CSSProperties = { marginTop: "8px" };
/** A linha "Compartilhado com" esmaece com a rolagem pela variável --header-progress (ver o efeito de rolagem). */
const EYEBROW_STYLE: React.CSSProperties = {
  opacity: "calc(1 - var(--header-progress, 0))" as unknown as number,
  transform: "translateY(calc(var(--header-progress, 0) * -4px))",
};
const SIDEBAR_ROW_CHROME = 228;

export function useWorkspace() {
  // The URL selects the workspace as well as its screen; storage is only a legacy fallback.
  const [initialRoute] = useState(
    () =>
      parseAppRoute(window.location.pathname) ?? {
        view: "list" as const,
        categoryId: "",
      },
  );
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>(
    initialRoute.view,
  );
  // Ambiente da URL só pode ser aplicado quando o primeiro carregamento trouxer os ambientes.
  const workspaceRequestRef = useRef(0);
  const historyNavigationRef = useRef(false);
  const [selectedEnxovalId, setSelectedEnxovalId] = useState(
    initialRoute.enxovalId,
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [enxovais, setEnxovais] = useState<EnxovalSummary[]>([]);
  const [activeEnxoval, setActiveEnxoval] = useState<EnxovalSummary | null>(
    null,
  );
  const [members, setMembers] = useState<EnxovalMember[]>([]);
  const [items, setItems] = useState<EnxovalItem[]>([]);
  const completionOrder = useItemCompletionOrder(items, activeEnxoval?.id);
  const [categories, setCategories] = useState<EnxovalCategory[]>([]);
  // Casa toda com cadeado: cômodos abertos no plano gratuito (nulo no pago). As vagas saem dos cômodos (`locked`).
  const [roomLimit, setRoomLimit] = useState<number | null>(null);
  const lockedCategoryIds = useMemo(() => lockedIds(categories), [categories]);
  const roomSlots = useMemo(() => computeRoomSlots(categories, roomLimit), [categories, roomLimit]);
  /** Ação num cômodo trancado: abre o convite aos planos e devolve true para quem chamou parar ali. */
  const guardLockedRoom = (categoryId: string | undefined, reason: LockedRoomReason) => {
    if (!categoryId || !lockedCategoryIds.has(categoryId)) return false;
    openLockedRoomPaywall(reason);
    return true;
  };
  const [activeCategoryId, setActiveCategoryId] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [showOnlyPricedItems, setShowOnlyPricedItems] = useState(false);
  const [showOnlyCheckedItems, setShowOnlyCheckedItems] = useState(false);
  const [showOnlyUnpricedItems, setShowOnlyUnpricedItems] = useState(false);
  const [statusFilter, setStatusFilter] = useState<ItemStatus | "all">("all");
  const [itemSortMode, setItemSortMode] = useState<ItemSortMode>("manual");
  // Atalho escolhido acima da lista (esta semana, baixou de preço, compras sem valor).
  const [quickFilter, setQuickFilter] = useState<QuickFilter | null>(null);
  // Quem vai comprar (Fase 11.2): meus itens, sem responsável ou de alguém do enxoval.
  const [assigneeFilter, setAssigneeFilter] = useState<AssigneeFilter>("all");
  // Item recém-criado: na lista de todos os ambientes (agrupada por ambiente) ele aparece no topo de tudo, até a pessoa mudar de lista.
  const [justAddedItemId, setJustAddedItemId] = useState<string | null>(null);
  const [toast, setToast] = useState<UndoToastMessage | null>(null);
  const showToast = useCallback(
    (text: string, undo?: UndoToastMessage["undo"], actionLabel?: string) => {
      setToast({ id: Date.now(), text, undo, actionLabel });
    },
    [],
  );
  const [categorySwipeOffset, setCategorySwipeOffset] = useState(0);
  const [categorySwipeDirection, setCategorySwipeDirection] =
    useState<CategorySwipeDirection | null>(null);
  const [isWorkspaceMenuOpen, setIsWorkspaceMenuOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  // Central de ajuda: quem abriu (botão do topo ou menu do celular) recebe o foco de volta ao fechar.
  const helpTriggerRef = useRef<HTMLElement | null>(null);
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const openWorkspaceMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    menuTriggerRef.current = event.currentTarget;
    setIsWorkspaceMenuOpen(true);
  };
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAddChoiceOpen, setIsAddChoiceOpen] = useState(false);
  // "Colar uma lista" (PasteListDialog): aberto pela folha Adicionar e pelo estado vazio da lista.
  const [isPasteListOpen, setIsPasteListOpen] = useState(false);
  const chipsScrollRef = useRef<HTMLDivElement>(null);
  const [isCreateCategoryOpen, setIsCreateCategoryOpen] = useState(false);
  const [isCreateEnxovalOpen, setIsCreateEnxovalOpen] = useState(false);
  const [isRenameEnxovalOpen, setIsRenameEnxovalOpen] = useState(false);
  const [enxovalToRename, setEnxovalToRename] = useState<EnxovalSummary | null>(null);
  const [isDeleteEnxovalOpen, setIsDeleteEnxovalOpen] = useState(false);
  const [enxovalToDelete, setEnxovalToDelete] = useState<EnxovalSummary | null>(null);
  const [isLeaveEnxovalOpen, setIsLeaveEnxovalOpen] = useState(false);
  const [isDiscountsOpen, setIsDiscountsOpen] = useState(false);
  const [discountCategoryId, setDiscountCategoryId] = useState("");
  const [discountItemId, setDiscountItemId] = useState("");
  const [discountText, setDiscountText] = useState("");
  const [itemToDelete, setItemToDelete] = useState<EnxovalItem | null>(null);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [newEnxovalName, setNewEnxovalName] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryToRename, setCategoryToRename] =
    useState<EnxovalCategory | null>(null);
  const [renameCategoryName, setRenameCategoryName] = useState("");
  const [categoryToDelete, setCategoryToDelete] =
    useState<EnxovalCategory | null>(null);
  const [isOrdering, setIsOrdering] = useState(false);
  const [newEnxovalUseDefaultTemplate, setNewEnxovalUseDefaultTemplate] =
    useState(true);
  const [renameEnxovalName, setRenameEnxovalName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [invitations, setInvitations] = useState<EnxovalInvitation[]>([]);
  const [inviteNotice, setInviteNotice] = useState("");
  /** Id de quem aguarda a segunda confirmação para ser removido do enxoval. */
  const [memberToRemoveId, setMemberToRemoveId] = useState("");
  const [dialogError, setDialogError] = useState("");
  const [isDialogSubmitting, setIsDialogSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [bootstrapError, setBootstrapError] = useState("");
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [isWorkspaceLoading, setIsWorkspaceLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // O indicador de "puxar para atualizar" é desenhado por CSS (variável --pull), sem renderizar o app a cada movimento.
  const pullIndicatorRef = useRef<HTMLDivElement>(null);
  const mobileHeaderRef = useRef<HTMLElement>(null);
  const [isHeaderMobile, setIsHeaderMobile] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 639px)").matches,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    setJustAddedItemId(null);
  }, [activeCategoryId, itemSortMode, activeEnxoval?.id]);
  useEffect(() => {
    if (workspaceView !== "list") return;
    const frame = window.requestAnimationFrame(() => {
      const scroller = chipsScrollRef.current;
      if (!scroller || scroller.clientWidth === 0) return;
      const selected = scroller.querySelector<HTMLElement>(
        '.environment-select[aria-current="true"]',
      );
      if (!selected) return;
      const containerRect = scroller.getBoundingClientRect();
      const selectedRect = selected.getBoundingClientRect();
      scroller.scrollTo({
        left:
          scroller.scrollLeft +
          selectedRect.left -
          containerRect.left -
          (scroller.clientWidth - selectedRect.width) / 2,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeCategoryId, workspaceView, categories, isHeaderMobile]);
  const categorySwipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    isSwiping: boolean;
    isCanceled: boolean;
  } | null>(null);
  const categorySwipeAnimationTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (categorySwipeAnimationTimerRef.current !== null) {
        window.clearTimeout(categorySwipeAnimationTimerRef.current);
      }
    },
    [],
  );
  const applyWorkspace = (workspace: EnxovalWorkspace) => {
    setSelectedEnxovalId(workspace.enxoval.id);
    setActiveEnxoval(workspace.enxoval);
    setMembers(workspace.members);
    setCategories(workspace.categories);
    setRoomLimit(workspace.roomSlots?.limit ?? null);
    setItems(workspace.items);
    setActiveCategoryId("");
  };

  const applyBootstrap = (
    data: BootstrapData,
    options?: { promptCreateEnxoval?: boolean; route?: AppRoute },
  ) => {
    consumeAuthReturn(data.user);
    storeSignedInHint(true);
    setUser(data.user);
    setEnxovais(data.enxovais);
    setActiveEnxoval(data.activeEnxoval);
    setMembers(data.members);
    setCategories(data.categories);
    setRoomLimit(data.roomSlots?.limit ?? null);
    setItems(data.items);
    const route =
      options?.route ?? parseAppRoute(window.location.pathname) ?? initialRoute;
    const selected =
      data.activeEnxoval?.id ??
      data.enxovais.find((enxoval) => enxoval.id === route.enxovalId)?.id ??
      data.enxovais[0]?.id;
    setSelectedEnxovalId(selected);
    const routeCategoryId =
      !route.enxovalId || route.enxovalId === selected ? route.categoryId : "";
    setWorkspaceView(route.view);
    setActiveCategoryId(
      data.categories.some((category) => category.id === routeCategoryId)
        ? routeCategoryId
        : "",
    );

    if (options?.promptCreateEnxoval) {
      setDialogError("");
      setNewEnxovalName("");
      setNewEnxovalUseDefaultTemplate(true);
      setIsCreateEnxovalOpen(true);
    }
  };

  const completeAuthentication = async (data: BootstrapData) => {
    historyNavigationRef.current = false;
    const route = parseAppRoute(window.location.pathname);
    if (
      !data.user.mustChangePassword &&
      data.user.emailVerified !== false &&
      route?.enxovalId &&
      data.activeEnxoval?.id !== route.enxovalId &&
      data.enxovais.some((enxoval) => enxoval.id === route.enxovalId)
    ) {
      const request = ++workspaceRequestRef.current;
      setIsLoading(true);
      try {
        const selected = await fetchBootstrap(route.enxovalId);
        if (request === workspaceRequestRef.current)
          applyBootstrap(selected, { route });
      } catch (err) {
        if (request === workspaceRequestRef.current) {
          applyBootstrap(data, { route });
          setBootstrapError(
            err instanceof Error
              ? err.message
              : "Não foi possível abrir o enxoval.",
          );
        }
      } finally {
        if (request === workspaceRequestRef.current) setIsLoading(false);
      }
    } else applyBootstrap(data);
  };

  useEffect(() => {
    let isMounted = true;
    setIsLoading(true);

    // Volta para o enxoval que a pessoa estava usando (o servidor ignora se ela não tiver mais acesso).
    const loadInitialWorkspace = async () => {
      let targetEnxoval =
        parseAppRoute(window.location.pathname)?.enxovalId ??
        readStoredEnxovalId();
      const params = new URLSearchParams(window.location.search);
      const authNotice = params.get("auth_notice");
      const authError = params.get("auth_error");
      if ((authNotice || authError) && isAppPath(window.location.pathname)) {
        params.delete("auth_notice");
        params.delete("auth_error");
        window.history.replaceState(
          window.history.state,
          "",
          `${window.location.pathname}${params.size ? `?${params}` : ""}`,
        );
        if (isGoogleAuthNoticeCode(authNotice)) {
          showToast(GOOGLE_AUTH_NOTICE_MESSAGES[authNotice]);
        }
        if (isGoogleAuthErrorCode(authError)) {
          setError(GOOGLE_AUTH_ERROR_MESSAGES[authError]);
        }
      }
      if (params.get("assinatura") === "sucesso") {
        try {
          const confirmed = await syncBilling(
            params.get("session_id") ?? undefined,
            true,
          );
          if (confirmed.accessAllowed) {
            targetEnxoval ??= confirmed.enxovalId ?? undefined;
            storeEnxovalId(targetEnxoval ?? null);
            params.delete("assinatura");
            params.delete("plano");
            params.delete("session_id");
            // Mantém a sub-rota de onde o checkout saiu.
            const returnPath = isAppPath(window.location.pathname)
              ? window.location.pathname
              : "/app";
            window.history.replaceState(
              null,
              "",
              `${returnPath}${params.size ? `?${params}` : ""}`,
            );
          }
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) throw err;
          // Keep the session and let the access screen retry confirmation.
        }
      }
      return fetchBootstrap(targetEnxoval);
    };
    loadInitialWorkspace()
      .then((data) => {
        if (isMounted) {
          setBootstrapError("");
          applyBootstrap(data);
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        if (err instanceof ApiError && err.status === 401) {
          storeSignedInHint(false);
          setBootstrapError("");
          setUser(null);
          return;
        }
        setBootstrapError(
          err instanceof Error
            ? err.message
            : "Não foi possível carregar seus dados.",
        );
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [bootstrapAttempt]);

  useEffect(() => {
    if (user) storeEnxovalId(selectedEnxovalId ?? null);
  }, [user, selectedEnxovalId]);

  useEffect(() => {
    const expire = () => {
      clearSubscriptionStatus();
      storeSignedInHint(false);
      setUser(null);
      setItems([]);
      setCategories([]);
      setMembers([]);
      setEnxovais([]);
      setActiveEnxoval(null);
      setSelectedEnxovalId(undefined);
      workspaceRequestRef.current++;
      historyNavigationRef.current = false;
      setIsWorkspaceLoading(false);
      syncedRoutePathRef.current = null;
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expire);
  }, []);

  // Tela atual -> URL. Navegar pelo app cria uma entrada no histórico (voltar/avançar funcionam);
  // a primeira sincronização só corrige a URL aberta (ambiente que não existe cai em /app).
  const syncedRoutePathRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      isLoading ||
      isWorkspaceLoading ||
      historyNavigationRef.current ||
      !user ||
      user.mustChangePassword ||
      user.emailVerified === false
    )
      return;
    if (!isAppPath(window.location.pathname)) return;
    const path = appRoutePath({
      view: workspaceView,
      categoryId: activeCategoryId,
      enxovalId: selectedEnxovalId,
    });
    const isFirstSync = syncedRoutePathRef.current === null;
    syncedRoutePathRef.current = path;
    if (window.location.pathname === path) return;
    if (isFirstSync) {
      window.history.replaceState(
        window.history.state,
        "",
        `${path}${window.location.search}${window.location.hash}`,
      );
    } else {
      window.history.pushState(null, "", path);
    }
  }, [
    activeCategoryId,
    isLoading,
    isWorkspaceLoading,
    user,
    workspaceView,
    selectedEnxovalId,
  ]);

  // URL -> tela, ao voltar/avançar no navegador.
  useEffect(() => {
    const onPopState = async () => {
      if (user && window.location.pathname === "/") {
        const activePath = appRoutePath({
          view: workspaceView,
          categoryId: activeCategoryId,
          enxovalId: selectedEnxovalId,
        });
        window.history.replaceState(window.history.state, "", activePath);
        return;
      }
      const route = parseAppRoute(window.location.pathname);
      if (!route || !user) return;
      const request = ++workspaceRequestRef.current;
      if (route.enxovalId !== selectedEnxovalId) {
        historyNavigationRef.current = true;
        setIsWorkspaceLoading(true);
        setError("");
        try {
          const data = await fetchBootstrap(route.enxovalId);
          if (request !== workspaceRequestRef.current) return;
          applyBootstrap(data, { route });
          const selected =
            data.activeEnxoval?.id ??
            data.enxovais.find((enxoval) => enxoval.id === route.enxovalId)
              ?.id ??
            data.enxovais[0]?.id;
          const categoryId =
            (!route.enxovalId || route.enxovalId === selected) &&
            data.categories.some((category) => category.id === route.categoryId)
              ? route.categoryId
              : "";
          const path = appRoutePath({
            ...route,
            enxovalId: selected,
            categoryId,
          });
          syncedRoutePathRef.current = path;
          window.history.replaceState(
            window.history.state,
            "",
            `${path}${window.location.search}${window.location.hash}`,
          );
        } catch (err) {
          if (request !== workspaceRequestRef.current) return;
          setError(
            err instanceof Error
              ? err.message
              : "Não foi possível abrir o enxoval.",
          );
          const path = appRoutePath({
            enxovalId: selectedEnxovalId,
            view: workspaceView,
            categoryId: activeCategoryId,
          });
          window.history.replaceState(window.history.state, "", path);
        } finally {
          if (request === workspaceRequestRef.current) {
            historyNavigationRef.current = false;
            setIsWorkspaceLoading(false);
          }
        }
        return;
      }
      historyNavigationRef.current = false;
      setIsWorkspaceLoading(false);
      const categoryId = categories.some(
        (category) => category.id === route.categoryId,
      )
        ? route.categoryId
        : "";
      const path = appRoutePath({
        view: route.view,
        categoryId,
        enxovalId: selectedEnxovalId,
      });
      // Ambiente excluído desde então: corrige a URL sem criar outra entrada.
      if (path !== window.location.pathname)
        window.history.replaceState(window.history.state, "", path);
      syncedRoutePathRef.current = path;
      setWorkspaceView(route.view);
      setActiveCategoryId(categoryId);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [categories, selectedEnxovalId, user, workspaceView, activeCategoryId]);

  const needsOnboarding = Boolean(
    user &&
    !user.isGuest &&
    !user.mustChangePassword &&
    user.emailVerified !== false &&
    user.plan === "free" &&
    !user.onboardingCompleted &&
    !user.trialUsed &&
    enxovais.length === 0,
  );
  useEffect(() => {
    if (!isLoading && needsOnboarding && window.location.pathname !== "/")
      window.location.replace("/comecar");
  }, [isLoading, needsOnboarding]);

  useEffect(() => {
    if (!isLoading && user && window.location.pathname === "/") {
      window.location.replace(
        user.mustChangePassword
          ? "/change-password"
          : needsOnboarding
            ? "/comecar"
            : "/app",
      );
    }
  }, [isLoading, user, needsOnboarding]);

  useEffect(() => {
    if (user?.mustChangePassword) {
      document.title = makeTitle("Defina sua nova senha");
      return;
    }
    if (window.location.pathname === "/") {
      document.title = APP_TITLE;
      return;
    }
    if (isLoading) {
      document.title = APP_TITLE;
      return;
    }

    if (!user) {
      return;
    }

    if (isCreateEnxovalOpen) {
      document.title = makeTitle("Novo enxoval");
      return;
    }

    if (isCreateCategoryOpen) {
      document.title = makeTitle("Novo ambiente");
      return;
    }

    if (isRenameEnxovalOpen) {
      document.title = makeTitle(
        activeEnxoval ? "Editar " + activeEnxoval.name : "Editar enxoval",
      );
      return;
    }

    if (isDeleteEnxovalOpen) {
      document.title = makeTitle(
        activeEnxoval ? "Excluir " + activeEnxoval.name : "Excluir enxoval",
      );
      return;
    }

    if (isLeaveEnxovalOpen) {
      document.title = makeTitle(
        activeEnxoval ? "Sair de " + activeEnxoval.name : "Sair do enxoval",
      );
      return;
    }

    if (isDiscountsOpen) {
      document.title = makeTitle("Descontos e cashback");
      return;
    }

    if (itemToDelete) {
      document.title = makeTitle("Excluir " + itemToDelete.name);
      return;
    }

    if (categoryToDelete) {
      document.title = makeTitle("Excluir " + categoryToDelete.name);
      return;
    }

    if (isInviteOpen) {
      document.title = makeTitle(
        activeEnxoval
          ? "Convidar para " + activeEnxoval.name
          : "Convidar pessoa",
      );
      return;
    }

    // Sem janela aberta, o título segue a rota.
    const routeCategory = categories.find(
      (category) => category.id === activeCategoryId,
    );
    document.title =
      workspaceView === "overview"
        ? makeTitle("Meu Lar")
        : workspaceView === "plan"
          ? makeTitle("Planejamento")
          : workspaceView === "housewarming"
            ? makeTitle("Chá de Casa Nova")
          : workspaceView === "condo"
            ? makeTitle("Meu condomínio")
          : workspaceView === "store"
            ? makeTitle("Modo loja")
            : routeCategory
            ? makeTitle(routeCategory.name)
            : APP_TITLE;
  }, [
    activeCategoryId,
    categories,
    workspaceView,
    activeEnxoval,
    isCreateCategoryOpen,
    isCreateEnxovalOpen,
    isDeleteEnxovalOpen,
    isDiscountsOpen,
    isInviteOpen,
    isLeaveEnxovalOpen,
    isLoading,
    isRenameEnxovalOpen,
    isWorkspaceLoading,
    itemToDelete,
    categoryToDelete,
    user,
  ]);

  // Celular ou não: só muda ao cruzar o limite de largura, não a cada redimensionamento.
  useEffect(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const update = () => setIsHeaderMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // A rolagem esmaece a linha de apoio do cabeçalho por uma variável CSS (--header-progress, de 0 a 1). Antes era
  // estado do React: cada quadro de rolagem redesenhava o workspace inteiro, com todos os itens.
  useEffect(() => {
    if (!isHeaderMobile) {
      mobileHeaderRef.current?.style.removeProperty("--header-progress");
      if (mobileHeaderRef.current) delete mobileHeaderRef.current.dataset.headerScrolled;
      return;
    }
    let animationFrame = 0;
    let last = -1;
    const update = () => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(() => {
        const root = mobileHeaderRef.current;
        if (!root) return;
        const progress = Math.min(Math.max(window.scrollY / 140, 0), 1);
        if (progress === last) return;
        last = progress;
        root.style.setProperty("--header-progress", progress.toFixed(3));
        if (progress > 0.9) root.dataset.headerScrolled = "true";
        else delete root.dataset.headerScrolled;
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      cancelAnimationFrame(animationFrame);
      window.removeEventListener("scroll", update);
    };
  }, [isHeaderMobile]);

  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return;

    setIsRefreshing(true);
    setError("");

    try {
      const currentCategoryId = activeCategoryId;
      const request = workspaceRequestRef.current;
      const data = await fetchBootstrap(selectedEnxovalId);
      if (request !== workspaceRequestRef.current) return;
      applyBootstrap(data);

      if (
        currentCategoryId &&
        data.categories.some((category) => category.id === currentCategoryId)
      ) {
        setActiveCategoryId(currentCategoryId);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível atualizar o enxoval.",
      );
    } finally {
      setIsRefreshing(false);
    }
  }, [activeCategoryId, selectedEnxovalId, isRefreshing]);

  // "Puxar para atualizar" no celular. O movimento do dedo só é escutado de forma bloqueante (passive: false) enquanto
  // a pessoa puxa a partir do topo; no resto do tempo o navegador rola sem esperar o JavaScript. O indicador anda
  // pela variável CSS --pull, sem redesenhar o app a cada movimento.
  const handleRefreshRef = useRef(handleRefresh);
  handleRefreshRef.current = handleRefresh;
  const isRefreshingRef = useRef(isRefreshing);
  isRefreshingRef.current = isRefreshing;
  useEffect(() => {
    if (!user || !isHeaderMobile || isWorkspaceMenuOpen) return;

    const pullThreshold = 72;
    let resetTimer: number | undefined;
    let startY: number | null = null;
    let distance = 0;

    const paint = (value: number) => {
      pullIndicatorRef.current?.style.setProperty("--pull", String(value));
    };
    const isInteractiveTarget = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(
        target.closest('button, input, textarea, select, a, [role="button"]'),
      );

    const stopTracking = () => {
      window.removeEventListener("touchmove", handleTouchMove);
      window.removeEventListener("touchend", handleTouchEnd);
      window.removeEventListener("touchcancel", cancelPull);
      startY = null;
    };
    const cancelPull = () => {
      stopTracking();
      distance = 0;
      paint(0);
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (startY === null) return;
      if (event.touches.length !== 1) {
        cancelPull();
        return;
      }
      const delta = event.touches[0].clientY - startY;
      if (delta <= 0 || window.scrollY > 0) {
        cancelPull();
        return;
      }
      distance = Math.min(Math.round(delta * 0.55), 96);
      paint(distance);
      if (distance > 4 && event.cancelable) event.preventDefault();
    };

    const handleTouchEnd = () => {
      const shouldRefresh = distance >= pullThreshold;
      stopTracking();
      distance = 0;
      if (!shouldRefresh) {
        paint(0);
        return;
      }
      paint(pullThreshold);
      void handleRefreshRef.current().finally(() => {
        resetTimer = window.setTimeout(() => paint(0), 180);
      });
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (
        isRefreshingRef.current ||
        window.scrollY > 0 ||
        event.touches.length !== 1 ||
        isInteractiveTarget(event.target) ||
        (event.target instanceof Element &&
          Boolean(event.target.closest('[role="dialog"], [role="menu"], [contenteditable="true"]')))
      ) {
        return;
      }
      if (resetTimer) window.clearTimeout(resetTimer);
      stopTracking();
      startY = event.touches[0].clientY;
      distance = 0;
      window.addEventListener("touchmove", handleTouchMove, { passive: false });
      window.addEventListener("touchend", handleTouchEnd);
      window.addEventListener("touchcancel", cancelPull);
    };

    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    return () => {
      if (resetTimer) window.clearTimeout(resetTimer);
      window.removeEventListener("touchstart", handleTouchStart);
      stopTracking();
      paint(0);
    };
  }, [isWorkspaceMenuOpen, isHeaderMobile, user]);

  // Sem ambiente selecionado (activeCategoryId vazio) a lista mostra todos os itens.
  const activeCategory = categories.find(
    (category) => category.id === activeCategoryId,
  );
  const isAllEnvironments = !activeCategory;
  const normalizedSearchQuery = normalizeSearchText(searchQuery);
  const isSearching = normalizedSearchQuery.length > 0;
  const isShowingLatestChanges = itemSortMode === "updated";
  const hasItemFilters =
    showOnlyPricedItems ||
    showOnlyUnpricedItems ||
    showOnlyCheckedItems ||
    statusFilter !== "all" ||
    assigneeFilter !== "all" ||
    quickFilter !== null;
  const activeFilterCount =
    (quickFilter ? 1 : 0) +
    (assigneeFilter !== "all" ? 1 : 0) +
    (showOnlyPricedItems ? 1 : 0) +
    (showOnlyUnpricedItems ? 1 : 0) +
    (showOnlyCheckedItems ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (itemSortMode !== "manual" ? 1 : 0);
  // Semana de compra de cada item: calculada uma vez por mudança nos itens ou no perfil do enxoval.
  const purchasePlan = useMemo(
    () =>
      activeEnxoval
        ? buildPurchasePlan(items, {
            tier: activeEnxoval.spendingTier,
            moveDate: activeEnxoval.moveDate,
            monthlyBudgetCents: activeEnxoval.monthlyBudgetCents,
          })
        : null,
    [items, activeEnxoval],
  );
  const moveDate = activeEnxoval?.moveDate ?? null;
  // Itens que entram nos atalhos "Esta semana" e "Baixou de preço".
  const weekIdSet = useMemo(
    () => thisWeekIds(purchasePlan, moveDate),
    [purchasePlan, moveDate],
  );
  const dealIdSet = useMemo(() => dealIds(items), [items]);
  const categoryById = useMemo(
    () => new Map(categories.map((category) => [category.id, category])),
    [categories],
  );
  const filteredItems = useMemo(() => {
    const baseItems =
      isShowingLatestChanges || isAllEnvironments
        ? items
        : activeCategory
          ? items.filter((item) => item.categoryId === activeCategory.id)
          : [];

    const searchedItems = isSearching
      ? baseItems.filter((item) => {
          const categoryName =
            categoryById.get(item.categoryId)?.name ?? item.category;
          const searchableText = normalizeSearchText(
            [
              item.name,
              item.description,
              item.link,
              item.priceCents === null ? "" : String(item.priceCents / 100),
              categoryName,
            ].join(" "),
          );

          return searchableText.includes(normalizedSearchQuery);
        })
      : baseItems;

    const narrowedItems = searchedItems.filter((item) => {
      if (showOnlyPricedItems) {
        const priceCents = normalizePriceCents(item.priceCents);
        if (priceCents === null || priceCents <= 0) return false;
      }

      if (showOnlyCheckedItems && !item.checked) return false;
      // "Sem preço" repete a conta do resumo: itens pendentes que ainda não têm preço.
      if (
        showOnlyUnpricedItems &&
        (!isPendingStatus(item.status) ||
          (normalizePriceCents(item.priceCents) ?? 0) > 0)
      )
        return false;
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (quickFilter === "week" && !weekIdSet.has(item.id)) return false;
      if (quickFilter === "deals" && !dealIdSet.has(item.id)) return false;
      if (quickFilter === "boughtUnpriced" && !isBoughtWithoutPrice(item))
        return false;
      if (quickFilter && !matchesQuickFilter(item, quickFilter, user?.id))
        return false;
      if (!matchesAssignee(item, assigneeFilter, user?.id)) return false;
      return true;
    });

    const categoryPosition = new Map(
      categories.map((category, index) => [category.id, index]),
    );
    return [...narrowedItems].sort((firstItem, secondItem) => {
      const completionDifference =
        completionOrder.orderOf(firstItem) -
        completionOrder.orderOf(secondItem);
      if (completionDifference) return completionDifference;
      if (itemSortMode === "manual")
        return (
          (isAllEnvironments && justAddedItemId
            ? Number(secondItem.id === justAddedItemId) -
              Number(firstItem.id === justAddedItemId)
            : 0) ||
          (isAllEnvironments
            ? (categoryPosition.get(firstItem.categoryId) ?? 0) -
              (categoryPosition.get(secondItem.categoryId) ?? 0)
            : 0) ||
          firstItem.sortOrder - secondItem.sortOrder ||
          firstItem.name.localeCompare(secondItem.name, "pt-BR")
        );
      if (itemSortMode === "updated") {
        const updatedDifference =
          getUpdatedAtTime(secondItem) - getUpdatedAtTime(firstItem);
        if (updatedDifference !== 0) return updatedDifference;
      }
      if (itemSortMode === "week") {
        const weekDifference =
          buyWeekRank(
            firstItem,
            purchasePlan,
            completionOrder.pendingIds.has(firstItem.id),
          ) -
          buyWeekRank(
            secondItem,
            purchasePlan,
            completionOrder.pendingIds.has(secondItem.id),
          );
        if (weekDifference !== 0) return weekDifference;
      }

      return (
        firstItem.name.localeCompare(secondItem.name, "pt-BR", {
          sensitivity: "base",
        }) ||
        firstItem.category.localeCompare(secondItem.category, "pt-BR", {
          sensitivity: "base",
        })
      );
    });
  }, [
    activeCategory,
    categories,
    categoryById,
    isAllEnvironments,
    isSearching,
    isShowingLatestChanges,
    itemSortMode,
    items,
    completionOrder.completions,
    justAddedItemId,
    normalizedSearchQuery,
    purchasePlan,
    quickFilter,
    assigneeFilter,
    user?.id,
    dealIdSet,
    weekIdSet,
    showOnlyCheckedItems,
    showOnlyPricedItems,
    showOnlyUnpricedItems,
    statusFilter,
  ]);
  const filteredCheckedCount = doneItems(filteredItems).length;
  const filteredActiveCount = activeItems(filteredItems).length;
  const itemCountText = `${filteredItems.length} ${filteredItems.length === 1 ? "item" : "itens"}`;
  const listTitle = isSearching
    ? "Resultados da busca"
    : isShowingLatestChanges
      ? "Últimas alterações"
      : quickFilter
        ? activeCategory
          ? `${QUICK_FILTER_TITLE[quickFilter]} em ${activeCategory.name}`
          : QUICK_FILTER_TITLE[quickFilter]
        : hasItemFilters
          ? activeCategory
            ? `Itens filtrados em ${activeCategory.name}`
            : "Itens filtrados"
          : activeCategory
            ? `Progresso de ${activeCategory.name}`
            : "Progresso do enxoval";
  const listCounterText =
    !isSearching && !isShowingLatestChanges && !hasItemFilters
      ? `${filteredCheckedCount} de ${filteredActiveCount} itens`
      : itemCountText;
  const searchScopeLabel = activeCategory
    ? `Buscar em ${activeCategory.name}`
    : "Buscar em todos os ambientes";
  const canSwipeCategories =
    categories.length > 0 && !isSearching && !isShowingLatestChanges;
  const categorySwipeAnimationClass =
    categorySwipeDirection === "next"
      ? "category-list-enter-next"
      : categorySwipeDirection === "previous"
        ? "category-list-enter-previous"
        : "";
  const categorySwipeStyle: React.CSSProperties | undefined =
    categorySwipeOffset !== 0
      ? {
          opacity: 1 - Math.min(Math.abs(categorySwipeOffset) / 360, 0.16),
          transform: `translateX(${categorySwipeOffset}px)`,
          transition: "none",
        }
      : undefined;

  // Na lista de um ambiente, os totais (progresso e gastos) são só daquele ambiente.
  const scopeItems = useMemo(
    () =>
      workspaceView === "list" && activeCategory
        ? items.filter((item) => item.categoryId === activeCategory.id)
        : null,
    [activeCategory, items, workspaceView],
  );
  const progressStats = useMemo(() => {
    const scoped = scopeItems ?? items;
    const total = activeItems(scoped).length;
    const completed = doneItems(scoped).length;
    const percentage = total === 0 ? 0 : Math.round((completed / total) * 100);
    return { total, completed, percentage };
  }, [items, scopeItems]);
  const checkedSubtotalSpentCents = useMemo(() => sumBought(items), [items]);
  const receivedValueCents = useMemo(() => sumReceived(items), [items]);
  const enxovalDiscountCents =
    normalizePriceCents(activeEnxoval?.discountCents) ?? 0;
  const itemDiscountsTotalCents = useMemo(
    () => sumItemDiscounts(items),
    [items],
  );
  const discountInputCents = priceTextToCents(discountText) ?? 0;
  const selectedDiscountItem =
    items.find((item) => item.id === discountItemId) ?? null;
  const discountItemOptions = items
    .filter(
      (item) =>
        item.categoryId === discountCategoryId && discountApplies(item.status),
    )
    .map((item) => ({
      value: item.id,
      label: `${item.name} · ${
        normalizePriceCents(item.priceCents)
          ? formatCurrency(item.priceCents)
          : "sem preço"
      }`,
    }));
  const registeredDiscountItems = items.filter(
    (item) => discountApplies(item.status) && item.discountCents > 0,
  );
  const checkedTotalSpentCents = Math.max(
    0,
    checkedSubtotalSpentCents - enxovalDiscountCents,
  );
  const savedDiscountText = formatCurrency(enxovalDiscountCents);
  const receivedValueText = formatCurrency(receivedValueCents);
  const hasEnxoval = enxovais.length > 0 && Boolean(activeEnxoval);
  const isOwner = activeEnxoval?.role === "owner";
  // O cabeçalho é sticky e ocupa espaço no fluxo: se a altura dele mudar com a rolagem, o conteúdo abaixo anda junto
  // e a página "pula" sob o dedo. Por isso as medidas ficam fixas e a rolagem só esmaece a linha de apoio (CSS).
  const headerStyle = isHeaderMobile ? MOBILE_HEADER_STYLE : undefined;
  const eyebrowStyle = EYEBROW_STYLE;
  const titleStyle = isHeaderMobile ? MOBILE_TITLE_STYLE : undefined;
  const categoryBarStyle = isHeaderMobile ? MOBILE_CATEGORY_BAR_STYLE : undefined;

  const startCategorySwipeAnimation = useCallback(
    (direction: CategorySwipeDirection) => {
      if (categorySwipeAnimationTimerRef.current !== null) {
        window.clearTimeout(categorySwipeAnimationTimerRef.current);
      }

      setCategorySwipeDirection(direction);
      categorySwipeAnimationTimerRef.current = window.setTimeout(() => {
        setCategorySwipeDirection(null);
        categorySwipeAnimationTimerRef.current = null;
      }, 220);
    },
    [],
  );

  const changeCategoryBySwipe = useCallback(
    (direction: CategorySwipeDirection) => {
      if (!canSwipeCategories) return false;

      // -1 representa "todos os ambientes", antes do primeiro ambiente.
      const currentCategoryIndex = activeCategory
        ? categories.findIndex((category) => category.id === activeCategory.id)
        : -1;
      const nextCategoryIndex =
        direction === "next"
          ? currentCategoryIndex + 1
          : currentCategoryIndex - 1;
      if (nextCategoryIndex < -1 || nextCategoryIndex >= categories.length)
        return false;

      startCategorySwipeAnimation(direction);
      setActiveCategoryId(
        nextCategoryIndex === -1 ? "" : categories[nextCategoryIndex].id,
      );
      return true;
    },
    [
      activeCategory,
      canSwipeCategories,
      categories,
      startCategorySwipeAnimation,
    ],
  );

  const resetCategorySwipe = useCallback(() => {
    categorySwipeRef.current = null;
    setCategorySwipeOffset(0);
  }, []);

  const handleCategoryListPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (
        !canSwipeCategories ||
        (event.pointerType === "mouse" && event.button !== 0)
      )
        return;

      const target = event.target;
      // Menus suspensos abrem num portal: o evento sobe pela árvore do React, mas não é um toque na lista.
      // Capturar o ponteiro aqui roubava o "soltar" da opção e o select não escolhia nada.
      if (!(target instanceof Node) || !event.currentTarget.contains(target)) return;
      if (
        target instanceof Element &&
        target.closest('button, input, textarea, select, a, [role="button"]') &&
        !target.closest(".item-title-button")
      )
        return;

      categorySwipeRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        isSwiping: false,
        isCanceled: false,
      };
      setCategorySwipeOffset(0);
      if (!(target instanceof Element && target.closest(".item-title-button")))
        event.currentTarget.setPointerCapture(event.pointerId);
    },
    [canSwipeCategories],
  );

  const handleCategoryListPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const swipe = categorySwipeRef.current;
      if (!swipe || swipe.pointerId !== event.pointerId || swipe.isCanceled)
        return;

      const deltaX = event.clientX - swipe.startX;
      const deltaY = event.clientY - swipe.startY;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);

      if (!swipe.isSwiping) {
        if (absY > 12 && absY > absX) {
          swipe.isCanceled = true;
          setCategorySwipeOffset(0);
          return;
        }

        if (absX < 16 || absX < absY * 1.2) return;
        swipe.isSwiping = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }

      event.preventDefault();
      setCategorySwipeOffset(Math.max(-72, Math.min(72, deltaX * 0.45)));
    },
    [],
  );

  const handleCategoryListPointerEnd = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const swipe = categorySwipeRef.current;
      if (!swipe || swipe.pointerId !== event.pointerId) return;

      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }

      const deltaX = event.clientX - swipe.startX;
      const deltaY = event.clientY - swipe.startY;
      const absX = Math.abs(deltaX);
      const absY = Math.abs(deltaY);

      if (
        !swipe.isCanceled &&
        swipe.isSwiping &&
        absX >= 56 &&
        absX > absY * 1.1
      ) {
        void changeCategoryBySwipe(deltaX < 0 ? "next" : "previous");
      }

      resetCategorySwipe();
    },
    [changeCategoryBySwipe, resetCategorySwipe],
  );

  const handleCategoryListPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      resetCategorySwipe();
    },
    [resetCategorySwipe],
  );

  const handleEnxovalChange = async (enxovalId: string) => {
    if (isOrdering) return;
    if (!enxovalId || enxovalId === activeEnxoval?.id) return;

    const request = ++workspaceRequestRef.current;
    historyNavigationRef.current = false;
    setIsWorkspaceLoading(true);
    setError("");

    try {
      const workspace = await fetchEnxovalRequest(enxovalId);
      if (request !== workspaceRequestRef.current) return;
      applyWorkspace(workspace);
    } catch (err) {
      if (request !== workspaceRequestRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível abrir o enxoval.",
      );
    } finally {
      if (request === workspaceRequestRef.current) setIsWorkspaceLoading(false);
    }
  };

  /** Atalho do resumo: lista só os itens pendentes sem preço, nos ambientes que estavam em foco. */
  const showUnpricedItems = () => {
    setQuickFilter(null);
    setShowOnlyPricedItems(false);
    setShowOnlyCheckedItems(false);
    setStatusFilter("all");
    setShowOnlyUnpricedItems(true);
    setSearchQuery("");
    setWorkspaceView("list");
  };

  /** Item devolvido pelo servidor depois de mexer nas lojas ou nos documentos dele. */
  const replaceItem = (saved: EnxovalItem) => {
    setItems((current) =>
      current.map((item) => (item.id === saved.id ? saved : item)),
    );
  };

  const updateItem = async (
    id: string,
    updates: Partial<EnxovalItem> & ItemTrackingInput & ItemExtrasInput,
  ) => {
    // Cômodo trancado (de onde o item sai ou para onde vai): o servidor recusaria; o convite abre na hora.
    const lockedReason: LockedRoomReason =
      typeof updates.categoryId === "string" ? "move"
        : typeof updates.status === "string" || typeof updates.checked === "boolean" ? "status" : "edit_item";
    if (
      guardLockedRoom(items.find((item) => item.id === id)?.categoryId, lockedReason) ||
      guardLockedRoom(updates.categoryId, "move")
    )
      throw lockedRoomError();
    const shouldOptimisticallyUpdate =
      Object.keys(updates).length === 1 &&
      (typeof updates.checked === "boolean" ||
        typeof updates.status === "string");
    const previousItem = shouldOptimisticallyUpdate
      ? items.find((item) => item.id === id)
      : undefined;

    if (shouldOptimisticallyUpdate) {
      setItems((current) =>
        current.map((item) =>
          item.id === id ? withStatusUpdate(item, updates) : item,
        ),
      );
    }

    const payload: Parameters<typeof updateItemRequest>[1] = {};
    if (typeof updates.name === "string") payload.name = updates.name;
    if (typeof updates.status === "string") payload.status = updates.status;
    else if (typeof updates.checked === "boolean")
      payload.checked = updates.checked;
    if (typeof updates.link === "string") payload.link = updates.link;
    if (typeof updates.description === "string")
      payload.description = updates.description;
    if (typeof updates.priceCents === "number" || updates.priceCents === null)
      payload.priceCents = updates.priceCents;
    if (typeof updates.discountCents === "number")
      payload.discountCents = updates.discountCents;
    if (typeof updates.quantity === "number")
      payload.quantity = updates.quantity;
    if (typeof updates.categoryId === "string")
      payload.categoryId = updates.categoryId;
    if (typeof updates.buyWeek === "number" || updates.buyWeek === null)
      payload.buyWeek = updates.buyWeek;
    for (const key of ['leadTimeWeeks', 'researchWeeks', 'hasTemporarySolution', 'dependsOnItemId'] as const) {
      if (updates[key] !== undefined) (payload as Record<string, unknown>)[key] = updates[key];
    }
    if (updates.targetPriceCents !== undefined)
      payload.targetPriceCents = updates.targetPriceCents;
    if (typeof updates.priceAlertEnabled === "boolean")
      payload.priceAlertEnabled = updates.priceAlertEnabled;
    if (updates.trackedProductUrl !== undefined)
      payload.trackedProductUrl = updates.trackedProductUrl;
    if (updates.initialPriceCents !== undefined)
      payload.initialPriceCents = updates.initialPriceCents;
    if (updates.selectedVariation !== undefined)
      payload.selectedVariation = updates.selectedVariation;
    if (updates.priceBasis !== undefined)
      payload.priceBasis = updates.priceBasis;
    // Parcelas, responsável, presente e garantia seguem como vieram (o servidor valida).
    for (const key of ITEM_EXTRA_KEYS) {
      if (updates[key] !== undefined)
        (payload as Record<string, unknown>)[key] = updates[key];
    }

    if (Object.keys(payload).length === 0) return;
    if (payload.categoryId) await flushPendingDeletes();

    try {
      const savedItem = await updateItemRequest(id, payload);
      // Um servidor que ainda roda o código antigo devolve o item sem situação e ignoraria a alteração.
      if (
        !isItemStatus(savedItem.status) ||
        typeof savedItem.quantity !== "number"
      )
        throw new Error(STALE_SERVER_MESSAGE);
      setItems((current) =>
        current.map((item) => (item.id === id ? savedItem : item)),
      );
    } catch (err) {
      if (previousItem) {
        setItems((current) =>
          current.map((item) => (item.id === id ? previousItem : item)),
        );
      }
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível salvar a alteração.",
      );
      throw err;
    }
  };

  /** Data da mudança, lugar e perfil de gasto (só o dono): o servidor valida e devolve o enxoval atualizado. */
  const updatePlanning = async (updates: PlanningUpdates) => {
    if (!activeEnxoval) return;
    const updatedEnxoval = await updateEnxovalRequest(
      activeEnxoval.id,
      updates,
    );
    setActiveEnxoval(updatedEnxoval);
    setEnxovais((current) =>
      current.map((enxoval) =>
        enxoval.id === updatedEnxoval.id ? updatedEnxoval : enxoval,
      ),
    );
  };

  const addItemReturningItem = async (
    name: string,
    categoryId?: string,
    categoryName?: string,
    details: Pick<
      EnxovalItem,
      | "priceCents"
      | "quantity"
      | "discountCents"
      | "link"
      | "description"
      | "status"
    > &
      ItemTrackingInput &
      ItemExtrasInput = {
      priceCents: null,
      quantity: 1,
      discountCents: 0,
      link: "",
      description: "",
      status: DEFAULT_ITEM_STATUS,
    },
  ) => {
    if (!activeEnxoval)
      throw new Error("Selecione um enxoval antes de adicionar itens.");
    if (guardLockedRoom(categoryId, "add_item")) throw lockedRoomError();
    // O limite do plano conta o que está no servidor: exclusões à espera do desfazer saem antes do item novo.
    await flushPendingDeletes();

    // Parcelas, responsável, garantia e presente são validados no PATCH; o POST cria só o item base.
    const {
      installments,
      firstInstallmentOn,
      purchasedAt,
      paymentMethod,
      installmentCents,
      assigneeId,
      giftFrom,
      giftMessage,
      thanked,
      warrantyMonths,
      warrantyUntil,
      storeName,
      ...base
    } = details;
    const extras: ItemExtrasInput = {
      installments,
      firstInstallmentOn,
      purchasedAt,
      paymentMethod,
      installmentCents,
      assigneeId,
      giftFrom,
      giftMessage,
      thanked,
      warrantyMonths,
      warrantyUntil,
      storeName,
    };
    const extrasToSave = Object.fromEntries(
      Object.entries(extras).filter(([, value]) => value !== undefined),
    ) as ItemExtrasInput;

    const created = await createItemRequest({
      enxovalId: activeEnxoval.id,
      name,
      categoryId,
      categoryName,
      ...base,
    });
    let result = created;
    let extrasFailed = false;
    if (Object.keys(extrasToSave).length > 0) {
      try {
        result = { ...created, item: await updateItemRequest(created.item.id, extrasToSave) };
      } catch {
        extrasFailed = true;
      }
    }
    if (
      !isItemStatus(result.item.status) ||
      typeof result.item.quantity !== "number"
    )
      throw new Error(STALE_SERVER_MESSAGE);

    setCategories((current) => {
      if (current.some((category) => category.id === result.category.id))
        return current;
      return [...current, result.category].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      );
    });

    // O item novo vem no topo do ambiente (o servidor o grava antes dos demais) e, em "Todos", no topo da lista.
    setItems((current) => [result.item, ...current]);
    setJustAddedItemId(result.item.id);
    window.requestAnimationFrame(() =>
      document
        .querySelector(`[data-item-id="${result.item.id}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" }),
    );
    // Na lista de todos os ambientes continua nela; a categoria só muda quando já havia uma ativa.
    setActiveCategoryId((current) => (current ? result.category.id : ""));
    if (extrasFailed)
      showToast(`${name} entrou na lista, mas parcelas, garantia ou responsável não foram salvos. Abra o item para repetir.`);
    return result.item;
  };
  const addItem = async (...args: Parameters<typeof addItemReturningItem>) => {
    await addItemReturningItem(...args);
  };

  const openDeleteItem = (item: EnxovalItem) => {
    if (guardLockedRoom(item.categoryId, "delete_item")) return;
    setDialogError("");
    setItemToDelete(item);
  };

  // Exclusão com desfazer: o item sai da tela na hora e só é apagado no servidor quando a janela de desfazer acaba
  // (ou quando a pessoa sai da página). Apagar no servidor leva junto preço, lojas e documentos, sem volta.
  const pendingDeletesRef = useRef(
    new Map<string, { item: EnxovalItem; index: number; timer: number }>(),
  );
  const commitPendingDelete = useStableCallback(async (id: string) => {
    const pending = pendingDeletesRef.current.get(id);
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingDeletesRef.current.delete(id);
    try {
      await deleteItemRequest(id);
    } catch (err) {
      // Não saiu no servidor: o item volta para a lista no lugar em que estava.
      setItems((current) =>
        current.some((item) => item.id === id)
          ? current
          : restoreAt(current, pending.item, pending.index),
      );
      setError(
        err instanceof Error ? err.message : "Não foi possível remover o item.",
      );
    }
  });
  const flushPendingDeletes = () =>
    Promise.all([...pendingDeletesRef.current.keys()].map((id) => commitPendingDelete(id)));
  useEffect(() => {
    const pending = pendingDeletesRef.current;
    // Fechar ou recarregar a aba não pode deixar a exclusão pela metade: o pedido sai com keepalive.
    const flushOnLeave = () => {
      for (const id of [...pending.keys()]) {
        window.clearTimeout(pending.get(id)!.timer);
        pending.delete(id);
        deleteItemOnLeave(id);
      }
    };
    window.addEventListener("pagehide", flushOnLeave);
    return () => {
      window.removeEventListener("pagehide", flushOnLeave);
      for (const id of [...pending.keys()]) void commitPendingDelete(id);
    };
  }, [commitPendingDelete]);
  // Trocar de enxoval confirma as exclusões que ainda esperavam o desfazer.
  useEffect(() => {
    for (const id of [...pendingDeletesRef.current.keys()]) void commitPendingDelete(id);
  }, [activeEnxoval?.id, commitPendingDelete]);

  /** Tira o item da lista e oferece desfazer. Devolve false quando o item já não estava na lista. */
  const removeItemWithUndo = (target: EnxovalItem, text = `${target.name} saiu da lista.`) => {
    const index = items.findIndex((item) => item.id === target.id);
    if (index < 0) return false;
    setItems((current) => current.filter((item) => item.id !== target.id));
    const timer = window.setTimeout(
      () => void commitPendingDelete(target.id),
      DELETE_UNDO_WINDOW_MS,
    );
    pendingDeletesRef.current.set(target.id, { item: items[index], index, timer });
    showToast(text, () => {
      const pending = pendingDeletesRef.current.get(target.id);
      if (!pending) throw new Error("O item já foi excluído.");
      window.clearTimeout(pending.timer);
      pendingDeletesRef.current.delete(target.id);
      setItems((current) => restoreAt(current, pending.item, pending.index));
    });
    return true;
  };

  const handleDeleteItem = async () => {
    if (!itemToDelete) return;
    setDialogError("");
    removeItemWithUndo(itemToDelete);
    setItemToDelete(null);
  };

  // Nino: a caixa de pedido e o chat. O servidor propõe; aqui a proposta vira gravação, pelas mesmas rotas do
  // formulário, e sempre com desfazer.
  const [ninoPanel, setNinoPanel] = useState<{ mode: NinoMode; entry: string } | null>(null);
  const [ninoStatus, setNinoStatus] = useState<NinoStatus | null>(null);
  const activeEnxovalId = activeEnxoval?.id;
  useEffect(() => {
    setNinoStatus(null);
    if (!activeEnxovalId) return;
    let cancelled = false;
    fetchNinoStatus(activeEnxovalId)
      .then((status) => { if (!cancelled) setNinoStatus(status); })
      .catch(() => { if (!cancelled) setNinoStatus({ available: false, remainingToday: null, dailyLimit: null }); });
    return () => { cancelled = true; };
  }, [activeEnxovalId]);
  const openNino = (mode: NinoMode, entry: string) => {
    setNinoPanel({ mode, entry });
    analytics.capture("nino_opened", { mode, entry });
  };

  /**
   * Grava uma proposta confirmada e oferece desfazer. `categoryId` vem da escolha da pessoa quando o Nino deixou o
   * ambiente em aberto. Devolve a frase do que foi feito.
   */
  const applyNinoProposal = async (proposal: NinoProposal, mode: NinoMode, categoryId?: string) => {
    const { action } = proposal;
    const track = (outcome: "confirmed" | "undone" | "failed") =>
      analytics.capture("nino_action", { tool: proposal.tool, outcome, mode });
    try {
      let done: string;
      let undo: () => Promise<void>;
      if (action.type === "create") {
        const created = await addItemReturningItem(
          action.name,
          categoryId ?? action.category?.id,
          categoryId || action.category ? undefined : action.newCategoryName,
          { priceCents: action.priceCents, quantity: action.quantity, discountCents: 0, link: "", description: "", status: action.status },
        );
        const where = categories.find((category) => category.id === created.categoryId)?.name ?? action.newCategoryName;
        done = where ? `${created.name} entrou em ${where}.` : `${created.name} entrou na lista.`;
        undo = async () => {
          await deleteItemRequest(created.id);
          setItems((current) => current.filter((item) => item.id !== created.id));
        };
      } else {
        const previous = items.find((item) => item.id === action.itemId);
        if (!previous) throw new Error(`${action.itemName} não está mais na lista.`);
        if (action.type === "update") {
          await updateItem(previous.id, action.changes);
          const back: Partial<EnxovalItem> = {};
          if (action.changes.name !== undefined) back.name = previous.name;
          if ("priceCents" in action.changes) back.priceCents = previous.priceCents;
          if (action.changes.quantity !== undefined) back.quantity = previous.quantity;
          done = `${action.changes.name ?? previous.name} foi atualizado.`;
          undo = () => updateItem(previous.id, back);
        } else if (action.type === "move") {
          await updateItem(previous.id, { categoryId: action.to.id });
          done = `${previous.name} foi para ${action.to.name}.`;
          undo = () => updateItem(previous.id, { categoryId: previous.categoryId });
        } else {
          const changes: Partial<EnxovalItem> = { status: action.status };
          if (action.priceCents !== undefined) changes.priceCents = action.priceCents;
          await updateItem(previous.id, changes);
          const back: Partial<EnxovalItem> = { status: previous.status };
          if (action.priceCents !== undefined) back.priceCents = previous.priceCents;
          done = `${previous.name} ficou como ${ITEM_STATUS_META[action.status].label.toLowerCase()}.`;
          undo = () => updateItem(previous.id, back);
        }
      }
      track("confirmed");
      // O mesmo desfazer serve ao cartão do Nino e ao aviso no rodapé; só a primeira vez vale.
      let undone: Promise<void> | null = null;
      const undoOnce = () => {
        undone ??= undo().then(() => track("undone"), (err) => { undone = null; throw err; });
        return undone;
      };
      showToast(done, undoOnce);
      return { text: done, undo: undoOnce };
    } catch (err) {
      track("failed");
      throw err;
    }
  };

  const handleCreateCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeEnxoval) return;

    const name = normalizeEnvironmentName(newCategoryName);
    if (!name) return;

    setIsDialogSubmitting(true);
    setDialogError("");

    try {
      const category = await createCategoryRequest(activeEnxoval.id, name);
      setCategories((current) => {
        const alreadyExists = current.some(
          (existing) => existing.id === category.id,
        );
        const nextCategories = alreadyExists
          ? current.map((existing) =>
              existing.id === category.id ? category : existing,
            )
          : [...current, category];

        return nextCategories.sort(
          (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
        );
      });
      setActiveCategoryId(category.id);
      setSearchQuery("");
      setNewCategoryName("");
      setIsCreateCategoryOpen(false);
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível criar o ambiente.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const handleCreateEnxoval = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = newEnxovalName.trim();
    if (!name) return;

    setIsDialogSubmitting(true);
    setDialogError("");

    try {
      const workspace = await createEnxovalRequest(
        name,
        newEnxovalUseDefaultTemplate,
      );
      setEnxovais((current) => [...current, workspace.enxoval]);
      applyWorkspace(workspace);
      setNewEnxovalName("");
      setNewEnxovalUseDefaultTemplate(true);
      setIsCreateEnxovalOpen(false);
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível criar o enxoval.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const handleRenameEnxoval = async (event: React.FormEvent) => {
    event.preventDefault();
    const target = enxovalToRename ?? activeEnxoval;
    if (!target) return;

    const name = renameEnxovalName.trim();
    if (!name) return;

    setIsDialogSubmitting(true);
    setDialogError("");

    try {
      const updatedEnxoval = await updateEnxovalRequest(target.id, name);
      if (updatedEnxoval.id === activeEnxoval?.id) {
        setActiveEnxoval(updatedEnxoval);
      }
      setEnxovais((current) =>
        current.map((enxoval) =>
          enxoval.id === updatedEnxoval.id ? updatedEnxoval : enxoval,
        ),
      );
      setRenameEnxovalName("");
      setEnxovalToRename(null);
      setIsRenameEnxovalOpen(false);
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível renomear o enxoval.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const handleDeleteEnxoval = async () => {
    const target = enxovalToDelete ?? activeEnxoval;
    if (!target) return;

    setIsDialogSubmitting(true);
    setDialogError("");

    try {
      const deletedId = target.id;
      await deleteEnxovalRequest(deletedId);

      const remainingEnxovais = enxovais.filter(
        (enxoval) => enxoval.id !== deletedId,
      );
      setEnxovais(remainingEnxovais);
      setEnxovalToDelete(null);
      setIsDeleteEnxovalOpen(false);

      if (deletedId === activeEnxoval?.id) {
        const nextEnxoval = remainingEnxovais[0];
        if (nextEnxoval) {
          const workspace = await fetchEnxovalRequest(nextEnxoval.id);
          applyWorkspace(workspace);
        } else {
          setActiveEnxoval(null);
          setSelectedEnxovalId(undefined);
          setMembers([]);
          setCategories([]);
          setItems([]);
          setActiveCategoryId("");
        }
      }
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível excluir o enxoval.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };
  const handleLeaveEnxoval = async () => {
    if (!activeEnxoval || !user || activeEnxoval.role === "owner") return;

    setIsDialogSubmitting(true);
    setDialogError("");

    try {
      const leftId = activeEnxoval.id;
      await removeMemberRequest(leftId, user.id);

      const remainingEnxovais = enxovais.filter(
        (enxoval) => enxoval.id !== leftId,
      );
      setEnxovais(remainingEnxovais);
      setIsLeaveEnxovalOpen(false);

      const nextEnxoval = remainingEnxovais[0];
      if (nextEnxoval) {
        const workspace = await fetchEnxovalRequest(nextEnxoval.id);
        applyWorkspace(workspace);
      } else {
        storeEnxovalId(null);
        setActiveEnxoval(null);
        setSelectedEnxovalId(undefined);
        setMembers([]);
        setCategories([]);
        setItems([]);
        setActiveCategoryId("");
      }
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível sair do enxoval.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const handleInviteMember = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeEnxoval) return;

    const email = inviteEmail.trim();
    if (!email) return;

    setIsDialogSubmitting(true);
    setDialogError("");

    setInviteNotice("");

    try {
      const invitation = await inviteMemberRequest(activeEnxoval.id, email);
      // Convidar de novo o mesmo e-mail só renova o convite pendente.
      setInvitations((current) => [
        invitation,
        ...current.filter((existing) => existing.id !== invitation.id),
      ]);
      setInviteNotice(`Convite enviado para ${invitation.email}.`);
      setInviteEmail("");
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível convidar essa pessoa.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const handleRevokeInvitation = async (invitation: EnxovalInvitation) => {
    if (!activeEnxoval) return;
    setIsDialogSubmitting(true);
    setDialogError("");
    setInviteNotice("");

    try {
      await revokeInvitationRequest(activeEnxoval.id, invitation.id);
      setInvitations((current) =>
        current.filter((existing) => existing.id !== invitation.id),
      );
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível cancelar o convite.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const handleRemoveMember = async (member: EnxovalMember) => {
    if (!activeEnxoval) return;
    // Primeiro toque pede a confirmação; o segundo remove de fato.
    if (memberToRemoveId !== member.id) {
      setMemberToRemoveId(member.id);
      return;
    }
    setIsDialogSubmitting(true);
    setDialogError("");
    setInviteNotice("");

    try {
      await removeMemberRequest(activeEnxoval.id, member.id);
      setMembers((current) =>
        current.filter((existing) => existing.id !== member.id),
      );
      setMemberToRemoveId("");
      setInviteNotice(`${member.name} não tem mais acesso a este enxoval.`);
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível remover essa pessoa.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const openCreateEnxoval = () => {
    setDialogError("");
    setNewEnxovalName("");
    setNewEnxovalUseDefaultTemplate(true);
    setIsCreateEnxovalOpen(true);
  };

  const openCreateCategory = () => {
    setDialogError("");
    setNewCategoryName("");
    setIsCreateCategoryOpen(true);
  };

  const openRenameEnxoval = (target?: EnxovalSummary) => {
    const chosen = target ?? activeEnxoval;
    if (!chosen) return;
    setDialogError("");
    setEnxovalToRename(chosen);
    setRenameEnxovalName(chosen.name);
    setIsRenameEnxovalOpen(true);
  };

  const openDiscounts = () => {
    if (!activeEnxoval) return;
    setDialogError("");
    setDiscountCategoryId(activeCategory?.id ?? categories[0]?.id ?? "");
    setDiscountItemId("");
    setDiscountText("");
    setIsDiscountsOpen(true);
  };

  const selectDiscountItem = (itemId: string) => {
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item) return;
    setDialogError("");
    setDiscountCategoryId(item.categoryId);
    setDiscountItemId(item.id);
    setDiscountText(
      item.discountCents > 0
        ? formatPriceInput(String(item.discountCents))
        : "",
    );
  };

  const saveItemDiscount = async (itemId: string, discountCents: number) => {
    setIsDialogSubmitting(true);
    setDialogError("");

    try {
      const savedItem = await updateItemRequest(itemId, { discountCents });
      setItems((current) =>
        current.map((item) => (item.id === itemId ? savedItem : item)),
      );
      // Escolhido o desconto, o formulário volta limpo para o próximo item.
      setDiscountItemId("");
      setDiscountText("");
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível salvar o desconto.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const handleSaveDiscounts = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedDiscountItem) {
      setDialogError("Escolha o item que recebeu o desconto.");
      return;
    }
    const price = normalizePriceCents(selectedDiscountItem.priceCents) ?? 0;
    if (discountInputCents <= 0) {
      setDialogError("Informe o valor do desconto ou cashback.");
      return;
    }
    if (price <= 0) {
      setDialogError(
        "Informe o preço do item antes de registrar o desconto ou cashback.",
      );
      return;
    }
    if (discountInputCents > price) {
      setDialogError(
        "O desconto ou cashback não pode ser maior que o preço do item.",
      );
      return;
    }
    await saveItemDiscount(selectedDiscountItem.id, discountInputCents);
  };

  const removeGeneralDiscount = async () => {
    if (!activeEnxoval) return;

    setIsDialogSubmitting(true);
    setDialogError("");

    try {
      const updatedEnxoval = await updateEnxovalRequest(activeEnxoval.id, {
        discountCents: 0,
      });
      setActiveEnxoval(updatedEnxoval);
      setEnxovais((current) =>
        current.map((enxoval) =>
          enxoval.id === updatedEnxoval.id ? updatedEnxoval : enxoval,
        ),
      );
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível remover o desconto geral.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };

  const openDeleteEnxoval = (target?: EnxovalSummary) => {
    const chosen = target ?? activeEnxoval;
    if (!chosen) return;
    setDialogError("");
    setEnxovalToDelete(chosen);
    setIsDeleteEnxovalOpen(true);
  };

  const openLeaveEnxoval = () => {
    if (!activeEnxoval || activeEnxoval.role === "owner") return;
    setDialogError("");
    setIsLeaveEnxovalOpen(true);
  };

  const openInvite = () => {
    // Só o dono convida; quem foi convidado não tem esta ação.
    if (!activeEnxoval || activeEnxoval.role !== "owner") return;
    const enxovalId = activeEnxoval.id;
    setDialogError("");
    setInviteNotice("");
    setInviteEmail("");
    setMemberToRemoveId("");
    setInvitations([]);
    setIsInviteOpen(true);
    fetchInvitationsRequest(enxovalId)
      .then((pending) => setInvitations(pending))
      .catch((err) =>
        setDialogError(
          err instanceof Error
            ? err.message
            : "Não foi possível carregar os convites pendentes.",
        ),
      );
  };

  const showAllItems = () => {
    setActiveCategoryId("");
    setWorkspaceView("list");
    setSearchQuery("");
    setItemSortMode("manual");
  };
  // Quem divide a lista vê, ao abrir, quantos itens mudaram desde a última visita deste aparelho
  // (o app não registra quem mudou; "Ver" abre a lista em Últimas alterações).
  const changesCheckedFor = useRef<string | null>(null);
  useEffect(() => {
    const enxovalId = activeEnxoval?.id;
    if (!enxovalId || isLoading || isWorkspaceLoading) return;
    const key = `casamia:ultima-visita:${enxovalId}`;
    const remember = () => {
      try {
        localStorage.setItem(key, String(Date.now()));
      } catch {
        // Sem armazenamento local (aba privada): o aviso só não aparece.
      }
    };
    if (changesCheckedFor.current !== enxovalId) {
      changesCheckedFor.current = enxovalId;
      let lastVisit = 0;
      try {
        lastVisit = Number(localStorage.getItem(key)) || 0;
      } catch {
        lastVisit = 0;
      }
      remember();
      const changed = lastVisit
        ? items.filter((item) => getUpdatedAtTime(item) > lastVisit).length
        : 0;
      // O app não guarda quem riscou: se mudou enquanto a pessoa estava fora, foi outra pessoa do enxoval.
      const takenOver = lastVisit
        ? items.filter(
            (item) =>
              item.assigneeId === user?.id &&
              isDoneStatus(item.status) &&
              getUpdatedAtTime(item) > lastVisit,
          )
        : [];
      if (members.length > 1 && takenOver.length > 0)
        showToast(
          takenOver.length === 1
            ? `${takenOver[0].name}, que estava com você, já foi conquistado.`
            : `${takenOver.length} itens que estavam com você já foram conquistados.`,
          () => {
            showAllItems();
            setItemSortMode("updated");
          },
          "Ver",
        );
      else if (members.length > 1 && changed > 0)
        showToast(
          `${changed} ${changed === 1 ? "item mudou" : "itens mudaram"} desde a sua última visita.`,
          () => {
            showAllItems();
            setItemSortMode("updated");
          },
          "Ver",
        );
    }
    // As mudanças feitas nesta visita não contam como novidade na próxima.
    const onHide = () => {
      if (document.visibilityState === "hidden") remember();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", remember);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", remember);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEnxoval?.id, isLoading, isWorkspaceLoading]);
  const selectEnvironment = (id: string) => {
    setActiveCategoryId(id);
    setWorkspaceView("list");
    setSearchQuery("");
    setItemSortMode("manual");
  };
  const commitEnvironmentOrder = async (ids: string[]) => {
    if (!activeEnxoval || isOrdering)
      throw new Error("Aguarde a operação atual.");
    setIsOrdering(true);
    setError("");
    try {
      setCategories(await reorderCategoriesRequest(activeEnxoval.id, ids));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível salvar a ordem dos ambientes.",
      );
      throw err;
    } finally {
      setIsOrdering(false);
    }
  };
  const commitItemOrder = async (ids: string[]) => {
    if (!activeEnxoval || !activeCategory || isOrdering)
      throw new Error("Aguarde a operação atual.");
    if (guardLockedRoom(activeCategory.id, "reorder")) throw lockedRoomError();
    setIsOrdering(true);
    setError("");
    try {
      const ordered = await reorderItemsRequest(
        activeEnxoval.id,
        activeCategory.id,
        ids,
      );
      const byId = new Map(ordered.map((item) => [item.id, item]));
      setItems((current) => current.map((item) => byId.get(item.id) ?? item));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível salvar a ordem dos itens.",
      );
      throw err;
    } finally {
      setIsOrdering(false);
    }
  };
  const openRenameCategory = (category: EnxovalCategory) => {
    if (guardLockedRoom(category.id, "rename_room")) return;
    setCategoryToRename(category);
    setRenameCategoryName(category.name);
    setDialogError("");
  };
  const handleRenameCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeEnxoval || !categoryToRename) return;
    setIsDialogSubmitting(true);
    setDialogError("");
    try {
      const saved = await renameCategoryRequest(
        activeEnxoval.id,
        categoryToRename.id,
        normalizeEnvironmentName(renameCategoryName),
      );
      setCategories((current) =>
        current.map((category) =>
          category.id === saved.id ? saved : category,
        ),
      );
      setItems((current) =>
        current.map((item) =>
          item.categoryId === saved.id
            ? { ...item, category: saved.name }
            : item,
        ),
      );
      setCategoryToRename(null);
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível editar o ambiente.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };
  const deleteCategoryItemCount = categoryToDelete
    ? items.filter((item) => item.categoryId === categoryToDelete.id).length
    : 0;
  const openDeleteCategory = (category: EnxovalCategory) => {
    if (guardLockedRoom(category.id, "delete_room")) return;
    setCategoryToDelete(category);
    setDialogError("");
  };
  const handleDeleteCategory = async () => {
    if (!activeEnxoval || !categoryToDelete) return;
    setIsDialogSubmitting(true);
    setDialogError("");
    try {
      const deletedId = categoryToDelete.id;
      await deleteCategoryRequest(activeEnxoval.id, deletedId);
      const index = categories.findIndex(
        (category) => category.id === deletedId,
      );
      const remaining = categories.filter(
        (category) => category.id !== deletedId,
      );
      setCategories(remaining);
      setItems((current) =>
        current.filter((item) => item.categoryId !== deletedId),
      );
      if (activeCategory?.id === deletedId) setActiveCategoryId("");
      setCategoryToDelete(null);
    } catch (err) {
      setDialogError(
        err instanceof Error
          ? err.message
          : "Não foi possível excluir o ambiente.",
      );
    } finally {
      setIsDialogSubmitting(false);
    }
  };
  // Casa toda com cadeado: abrir um cômodo trancado com a vaga livre do plano gratuito (depois de excluir um aberto).
  const [isOpeningRoom, setIsOpeningRoom] = useState(false);
  const openRoomWithFreeSlot = async (category: EnxovalCategory) => {
    if (!activeEnxoval || isOpeningRoom) return;
    setIsOpeningRoom(true);
    setError("");
    try {
      const result = await openLockedRoomRequest(activeEnxoval.id, category.id);
      setCategories(result.categories);
      setRoomLimit(result.roomSlots.limit);
      showToast(`${category.name} está aberto para editar.`);
    } catch (err) {
      // Sem vaga (outra aba usou antes): o convite aos planos já abriu pelo código do limite.
      if (!(err instanceof ApiError && err.code?.startsWith("LIMIT_REACHED")))
        setError(err instanceof Error ? err.message : "Não foi possível abrir o cômodo.");
    } finally {
      setIsOpeningRoom(false);
    }
  };
  const openAllRoomsPaywall = (reason: LockedRoomReason = "room_card") => openLockedRoomPaywall(reason);
  const openLockedItem = useStableCallback(() => openLockedRoomPaywall("open_item"));
  const activeCategoryLocked = Boolean(activeCategory && lockedCategoryIds.has(activeCategory.id));
  // Largura da barra lateral: cresce o bastante para o maior nome de ambiente caber inteiro, em uma linha.
  // Espaço fixo da linha (alça, ícone, contagem, editar, excluir e margens) somado à largura real do texto.
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [fontsTick, setFontsTick] = useState(0);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    // A fonte da marca carrega depois da página: mede de novo quando ela chega.
    void document.fonts?.ready.then(() => setFontsTick((tick) => tick + 1));
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const sidebarWidth = useMemo(() => {
    const longest = categories.reduce(
      (max, category) =>
        Math.max(
          max,
          measureTextWidth(
            category.name,
            '13px "Nunito Variable", Nunito, ui-sans-serif, system-ui, sans-serif',
          ),
        ),
      0,
    );
    const wanted = Math.ceil(longest + SIDEBAR_ROW_CHROME);
    // Teto: a barra cresce até 60% da tela (e 960 px) para o maior nome caber inteiro. Passando disso, a barra rola de lado.
    const cap = Math.max(
      SIDEBAR_MIN_WIDTH,
      Math.min(Math.round(viewportWidth * 0.6), 960),
    );
    return Math.min(Math.max(wanted, SIDEBAR_MIN_WIDTH), cap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories, viewportWidth, fontsTick]);

  // Itens cuja semana sugerida já passou: o Planejamento mostra quantos precisam de nova semana.
  const rescheduleCount = purchasePlan?.totals.overdueCount ?? 0;
  const sharedWithNames = members
    .filter((member) => member.id !== user?.id)
    .map((member) => member.name.split(" ")[0] || member.email)
    .join(", ");
  const nextStep = useMemo(
    () => pickNextStep(purchasePlan, activeCategory?.id, user?.id),
    [purchasePlan, activeCategory?.id, user?.id],
  );
  const showNextStep =
    Boolean(nextStep) &&
    !isSearching &&
    !hasItemFilters &&
    !isShowingLatestChanges;
  // Os atalhos olham o ambiente aberto (ou todos) e somem durante a busca e os outros filtros.
  const insightItems = useMemo(
    () =>
      activeCategory
        ? items.filter((item) => item.categoryId === activeCategory.id)
        : items,
    [activeCategory, items],
  );
  const listInsights = useMemo(
    () =>
      computeListInsights(insightItems, weekIdSet, Boolean(moveDate), {
        userId: user?.id,
        shared: members.length > 1,
      }),
    [insightItems, weekIdSet, moveDate, user?.id, members.length],
  );
  const hasOtherItemFilters = hasItemFilters && quickFilter === null;
  const showListInsights =
    !isSearching && !isShowingLatestChanges && !hasOtherItemFilters;
  const suggestionsForRoom = useMemo(
    () => (activeCategory ? roomSuggestions(activeCategory.name, items) : []),
    [activeCategory, items],
  );
  const movesForRoom = useMemo(
    () => (activeCategory ? roomMoves(activeCategory, items, categories) : []),
    [activeCategory, items, categories],
  );
  const showRoomSuggestions =
    Boolean(activeCategory) &&
    !isSearching &&
    !hasItemFilters &&
    !isShowingLatestChanges &&
    (suggestionsForRoom.length > 0 || movesForRoom.length > 0);
  const weekGroups = useMemo(
    () =>
      itemSortMode === "week"
        ? groupByBuyWeek(
            filteredItems,
            purchasePlan,
            moveDate,
            undefined,
            completionOrder.pendingIds,
          )
        : null,
    [
      filteredItems,
      itemSortMode,
      moveDate,
      purchasePlan,
      completionOrder.completions,
    ],
  );
  /** "Ver item" do próximo passo: leva até a linha e abre os detalhes, onde dá para riscar ou ajustar. */
  const openItemFromNextStep = (itemId: string) => {
    const row = document.querySelector<HTMLElement>(
      `[data-item-id="${itemId}"]`,
    );
    if (!row) return;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    row.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "center",
    });
    const title = row.querySelector<HTMLButtonElement>(".item-title-button");
    if (title && title.getAttribute("aria-expanded") !== "true") title.click();
    title?.focus({ preventScroll: true });
  };
  // Callbacks e dados das linhas com identidade estável: a linha de item é memorizada e só redesenha quando os
  // dados dela mudam (antes, qualquer render do workspace refazia todas as linhas).
  const updateItemStable = useStableCallback(updateItem);
  const replaceItemStable = useStableCallback(replaceItem);
  const openDeleteItemStable = useStableCallback(openDeleteItem);
  const onItemCompletionChange = useStableCallback(
    ({ id, name, previous, done }: { id: string; name: string; previous: ItemStatus; done: boolean }) =>
      showToast(
        done ? `Riscado da lista: ${name}.` : `${name} voltou para a fila.`,
        () => updateItem(id, { status: previous }),
      ),
  );
  const buyPlans = useMemo(() => {
    const plans = new Map<string, NonNullable<React.ComponentProps<typeof ItemRow>["buyPlan"]>>();
    if (!purchasePlan) return plans;
    for (const [id, planned] of purchasePlan.byId) {
      plans.set(id, {
        week: planned.placement.week,
        manual: planned.placement.source === "manual",
        reason: planned.placement.reason,
        moveDate: activeEnxoval?.moveDate ?? null,
        overdue: planned.overdue,
      });
    }
    return plans;
  }, [purchasePlan, activeEnxoval?.moveDate]);
  const renderItem = (item: EnxovalItem, dragHandle?: React.ReactNode) =>
    lockedCategoryIds.has(item.categoryId) ? (
      <LockedItemRow
        key={item.id}
        item={item}
        categoryName={
          activeCategory && !isSearching && !isShowingLatestChanges
            ? undefined
            : (categoryById.get(item.categoryId)?.name ?? item.category)
        }
        onTap={openLockedItem}
      />
    ) : (
    <ItemRow
      key={item.id}
      item={item}
      completionExiting={
        completionOrder.completions.get(item.id)?.phase === "exiting"
      }
      categories={categories}
      dragHandle={dragHandle}
      buyPlan={buyPlans.get(item.id)}
      planningItems={items}
      // Dentro de um ambiente a etiqueta só repetiria o título da lista.
      categoryName={
        activeCategory && !isSearching && !isShowingLatestChanges
          ? undefined
          : (categoryById.get(item.categoryId)?.name ?? item.category)
      }
      showUpdatedAt={isShowingLatestChanges}
      updatedAtLabel={formatUpdatedAt(item.updatedAt)}
      onUpdate={updateItemStable}
      onReplace={replaceItemStable}
      members={members}
      currentUserId={user?.id}
      knownGiftNames={knownGiftNames}
      onDelete={openDeleteItemStable}
      onCompletionChange={onItemCompletionChange}
    />
    );
  // Nomes de quem já deu presente neste enxoval: o campo "De quem foi o presente?" sugere os mesmos.
  const knownGiftNames = useMemo(
    () =>
      [...new Set(items.map((item) => item.giftFrom?.trim()).filter(Boolean) as string[])].sort(
        (a, b) => a.localeCompare(b, "pt-BR"),
      ),
    [items],
  );
  const canReorderItems =
    itemSortMode === "manual" &&
    !isSearching &&
    !hasItemFilters &&
    Boolean(activeCategory) &&
    !activeCategoryLocked;

  const handleLogout = async () => {
    clearSubscriptionStatus();
    await logoutRequest().catch(() => undefined);
    clearSubscriptionStatus();
    window.history.replaceState({}, "", "/");
    storeEnxovalId(null);
    storeSignedInHint(false);
    setUser(null);
    setEnxovais([]);
    setActiveEnxoval(null);
    setSelectedEnxovalId(undefined);
    workspaceRequestRef.current++;
    historyNavigationRef.current = false;
    setIsWorkspaceLoading(false);
    syncedRoutePathRef.current = null;
    setIsRenameEnxovalOpen(false);
    setIsDeleteEnxovalOpen(false);
    setIsDiscountsOpen(false);
    setItemToDelete(null);
    setCategoryToDelete(null);
    setMembers([]);
    setItems([]);
    setCategories([]);
    setActiveCategoryId("");
  };

  return {
    isLoading,
    user,
    completeAuthentication,
    handleLogout,
    bootstrapError,
    setBootstrapAttempt,
    needsOnboarding,
    enxovais,
    selectedEnxovalId,
    handleRefresh,
    activeEnxoval,
    workspaceView,
    sidebarWidth,
    isWorkspaceMenuOpen,
    setWorkspaceView,
    isAllEnvironments,
    showAllItems,
    items,
    hasEnxoval,
    categories,
    activeCategoryId,
    selectEnvironment,
    openRenameCategory,
    openDeleteCategory,
    commitEnvironmentOrder,
    isWorkspaceLoading,
    isOrdering,
    openCreateCategory,
    rescheduleCount,
    handleEnxovalChange,
    openCreateEnxoval,
    helpTriggerRef,
    setIsFeedbackOpen,
    openRenameEnxoval,
    members,
    sharedWithNames,
    isOwner,
    openInvite,
    openLeaveEnxoval,
    openDiscounts,
    openDeleteEnxoval,
    setIsProfileOpen,
    pullIndicatorRef,
    mobileHeaderRef,
    isRefreshing,
    headerStyle,
    titleStyle,
    eyebrowStyle,
    openWorkspaceMenu,
    chipsScrollRef,
    categoryBarStyle,
    error,
    purchasePlan,
    updatePlanning,
    updateItem,
    addItem,
    addItemReturningItem,
    enxovalDiscountCents,
    scopeItems,
    activeCategory,
    setActiveCategoryId,
    setSearchQuery,
    setItemSortMode,
    showUnpricedItems,
    isSearching,
    isShowingLatestChanges,
    filteredItems,
    setIsAddModalOpen,
    handleCategoryListPointerDown,
    handleCategoryListPointerMove,
    handleCategoryListPointerEnd,
    handleCategoryListPointerCancel,
    canSwipeCategories,
    categorySwipeAnimationClass,
    categorySwipeStyle,
    showNextStep,
    nextStep,
    moveDate,
    openItemFromNextStep,
    showListInsights,
    listInsights,
    quickFilter,
    setQuickFilter,
    assigneeFilter,
    setAssigneeFilter,
    replaceItem,
    showToast,
    showRoomSuggestions,
    suggestionsForRoom,
    movesForRoom,
    searchScopeLabel,
    searchQuery,
    setIsFilterOpen,
    activeFilterCount,
    hasItemFilters,
    listTitle,
    listCounterText,
    canReorderItems,
    commitItemOrder,
    renderItem,
    roomSlots,
    activeCategoryLocked,
    isOpeningRoom,
    openRoomWithFreeSlot,
    openAllRoomsPaywall,
    weekGroups,
    setIsAddChoiceOpen,
    ninoPanel,
    setNinoPanel,
    ninoStatus,
    setNinoStatus,
    openNino,
    applyNinoProposal,
    toast,
    setToast,
    isFeedbackOpen,
    menuTriggerRef,
    setIsWorkspaceMenuOpen,
    isAddChoiceOpen,
    isPasteListOpen,
    setIsPasteListOpen,
    categoryToRename,
    setCategoryToRename,
    isDialogSubmitting,
    handleRenameCategory,
    renameCategoryName,
    setRenameCategoryName,
    dialogError,
    isAddModalOpen,
    isFilterOpen,
    setShowOnlyPricedItems,
    setShowOnlyCheckedItems,
    setShowOnlyUnpricedItems,
    setStatusFilter,
    showOnlyPricedItems,
    showOnlyUnpricedItems,
    showOnlyCheckedItems,
    statusFilter,
    itemSortMode,
    isCreateCategoryOpen,
    setIsCreateCategoryOpen,
    handleCreateCategory,
    newCategoryName,
    setNewCategoryName,
    isCreateEnxovalOpen,
    setIsCreateEnxovalOpen,
    handleCreateEnxoval,
    newEnxovalName,
    setNewEnxovalName,
    setNewEnxovalUseDefaultTemplate,
    newEnxovalUseDefaultTemplate,
    isDiscountsOpen,
    setIsDiscountsOpen,
    handleSaveDiscounts,
    discountCategoryId,
    setDiscountCategoryId,
    setDiscountItemId,
    setDiscountText,
    setDialogError,
    discountItemId,
    discountItemOptions,
    selectDiscountItem,
    discountText,
    formatPriceInput,
    selectedDiscountItem,
    normalizePriceCents,
    formatCurrency,
    discountInputCents,
    registeredDiscountItems,
    categoryById,
    saveItemDiscount,
    savedDiscountText,
    removeGeneralDiscount,
    itemDiscountsTotalCents,
    receivedValueCents,
    receivedValueText,
    checkedTotalSpentCents,
    isRenameEnxovalOpen,
    setIsRenameEnxovalOpen,
    enxovalToRename,
    handleRenameEnxoval,
    renameEnxovalName,
    setRenameEnxovalName,
    isDeleteEnxovalOpen,
    setIsDeleteEnxovalOpen,
    enxovalToDelete,
    handleDeleteEnxoval,
    isLeaveEnxovalOpen,
    setIsLeaveEnxovalOpen,
    handleLeaveEnxoval,
    categoryToDelete,
    setCategoryToDelete,
    deleteCategoryItemCount,
    handleDeleteCategory,
    itemToDelete,
    setItemToDelete,
    handleDeleteItem,
    isInviteOpen,
    setIsInviteOpen,
    handleInviteMember,
    inviteEmail,
    setInviteEmail,
    memberToRemoveId,
    handleRemoveMember,
    setMemberToRemoveId,
    invitations,
    handleRevokeInvitation,
    inviteNotice,
    isProfileOpen,
    setUser,
  };
}
