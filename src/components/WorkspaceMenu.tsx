import { Button } from "@/src/components/ui/button";
import { Label } from "@/src/components/ui/label";
import { useState, type RefObject } from "react";
import {
  Home,
  Plus,
  UserPlus,
  Trash2,
  Pencil,
  Check,
  ChevronDown,
  DoorOpen,
  LogOut,
  X,
  ListChecks,
  MessageCircleHeart,
  ChevronRight,
  ShoppingBag,
  Building2,
} from "@/src/components/icons";
import type {
  AuthUser,
  EnxovalSummary,
  EnxovalCategory,
  EnxovalItem,
  EnxovalMember,
} from "../types";
import { Sheet, SheetContent, SheetTitle } from "./ui/sheet";
import { EnvironmentList } from "./EnvironmentList";
import { activeItems, doneItems } from "../itemStatus";
import { enxovalSelectOptions } from "../enxovais";
import { UserAvatar } from './UserAvatar';

interface WorkspaceMenuProps {
  open: boolean;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  user: AuthUser;
  enxovais: EnxovalSummary[];
  activeEnxoval: EnxovalSummary | null;
  members: EnxovalMember[];
  categories: EnxovalCategory[];
  items: EnxovalItem[];
  activeCategoryId: string;
  onSelectCategory: (id: string) => void;
  /** Mostra os itens de todos os ambientes (a opção "Todos", igual à do topo da lista). */
  onSelectAll: () => void;
  allSelected: boolean;
  onRenameCategory: (category: EnxovalCategory) => void;
  onDeleteCategory: (category: EnxovalCategory) => void;
  onReorderCategories: (ids: string[]) => Promise<void>;
  busy: boolean;
  onSwitch: (id: string) => void;
  onCreate: () => void;
  onRenameEnxoval: (enxoval: EnxovalSummary) => void;
  onInvite: () => void;
  onDelete: (enxoval?: EnxovalSummary) => void;
  onLeave: () => void;
  onLogout: () => void;
  /** Abre a central de ajuda (relatar problema ou sugerir melhoria). */
  onHelp: () => void;
  onProfile: () => void;
  /** Modo loja: só o que falta, com letra grande, para riscar rápido na loja física. */
  onStoreMode?: () => void;
  /** Meu condomínio: indicações e compras em grupo com os vizinhos (não depende do enxoval). */
  onCondo?: () => void;
}

export function WorkspaceMenu(props: WorkspaceMenuProps) {
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const hasEnxoval = Boolean(props.activeEnxoval);
  const isOwner = props.activeEnxoval?.role === "owner";
  const run = (action: () => void) => {
    setSwitcherOpen(false);
    props.onClose();
    action();
  };
  return (
    <Sheet open={props.open} onOpenChange={open => { if (!open) { setSwitcherOpen(false); props.onClose(); } }}>
      <SheetContent brandLayout layoutClassName="workspace-menu-layer" overlayClassName="workspace-menu-backdrop" showCloseButton={false}
        id="workspace-menu" className="workspace-menu-panel" aria-labelledby="workspace-menu-title" aria-describedby={undefined}
        onCloseAutoFocus={event => { event.preventDefault(); props.triggerRef.current?.focus(); }}>
        <div className="workspace-menu-heading">
          <div>
            <SheetTitle id="workspace-menu-title">Menu do enxoval</SheetTitle>
          </div>
          <Button variant="brand" size="brand"
            type="button"
            className="workspace-menu-close"
            aria-label="Fechar menu do enxoval"
            onClick={props.onClose}
          >
            <X size={20} />
          </Button>
        </div>
        <div className="workspace-menu-content">
          {/* O perfil abre o menu: quem é a pessoa vem antes do que ela organiza. */}
          <Button variant="brand" size="brand" type="button" className="profile-entry-mobile" aria-label="Meu perfil"
            onClick={() => run(props.onProfile)}>
            <UserAvatar name={props.user.name} src={props.user.avatarUrl} className="profile-entry-avatar" />
            <span className="profile-entry-text">
              <strong>Meu perfil</strong>
              <small>{props.user.name}</small>
            </span>
            <ChevronRight size={18} className="profile-entry-chevron" aria-hidden="true" />
          </Button>
          <section
            className="workspace-menu-switcher"
            aria-label="Seus enxovais"
          >
            <Label htmlFor="menu-enxoval">
              <Home size={17} /> Trocar de enxoval
            </Label>
            <div className="enxoval-dropdown">
              <button
                type="button"
                id="menu-enxoval"
                className="casamia-select-trigger enxoval-dropdown-trigger"
                aria-expanded={switcherOpen}
                aria-haspopup="listbox"
                disabled={props.busy}
                onClick={() => setSwitcherOpen((open) => !open)}
              >
                <span className="enxoval-dropdown-label">
                  {props.activeEnxoval?.name ?? "Selecione um enxoval"}
                </span>
                <ChevronDown size={16} aria-hidden="true" className={switcherOpen ? "is-open" : undefined} />
              </button>
              {switcherOpen && (
                <div className="enxoval-dropdown-list" role="listbox" aria-label="Lista de enxovais">
                  {props.enxovais.length > 0 ? (
                    props.enxovais.map((item) => {
                      const isActive = item.id === props.activeEnxoval?.id;
                      const itemIsOwner = item.role === "owner";
                      return (
                        <div key={item.id} className={`enxoval-dropdown-row${isActive ? " is-active" : ""}`}>
                          <button
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            className="enxoval-dropdown-option"
                            disabled={props.busy}
                            onClick={() => run(() => props.onSwitch(item.id))}
                          >
                            <span className="enxoval-dropdown-check" aria-hidden="true">
                              {isActive && <Check size={14} />}
                            </span>
                            <span className="enxoval-dropdown-name">
                              {item.name}
                              {!itemIsOwner && <small> ({item.ownerName})</small>}
                            </span>
                          </button>
                          {itemIsOwner && (
                            <div className="enxoval-dropdown-actions">
                              <button
                                type="button"
                                className="enxoval-dropdown-icon"
                                aria-label={`Alterar nome de ${item.name}`}
                                disabled={props.busy}
                                onClick={() => run(() => props.onRenameEnxoval(item))}
                              >
                                <Pencil size={15} aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                className="enxoval-dropdown-icon is-danger"
                                aria-label={`Excluir ${item.name}`}
                                disabled={props.busy}
                                onClick={() => run(() => props.onDelete(item))}
                              >
                                <Trash2 size={15} aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <p className="enxoval-dropdown-empty">Vamos começar seu primeiro enxoval?</p>
                  )}
                  {props.user.isGuest !== true && (
                    <button
                      type="button"
                      className="enxoval-dropdown-create"
                      disabled={props.busy}
                      onClick={() => run(props.onCreate)}
                    >
                      <Plus size={16} aria-hidden="true" /> Criar novo enxoval
                    </button>
                  )}
                </div>
              )}
            </div>
          </section>
          {hasEnxoval && props.onStoreMode && (
            <Button variant="brand" size="brand"
              type="button"
              className="workspace-menu-create workspace-menu-store"
              disabled={props.busy}
              onClick={() => run(props.onStoreMode!)}
            >
              <ShoppingBag size={17} /> Estou na loja
            </Button>
          )}
          {props.onCondo && (
            <Button variant="brand" size="brand"
              type="button"
              className="workspace-menu-create workspace-menu-store"
              disabled={props.busy}
              onClick={() => run(props.onCondo!)}
            >
              <Building2 size={17} /> Meu condomínio
            </Button>
          )}
          {hasEnxoval && !isOwner && (
            <section
              className="workspace-menu-invite workspace-menu-guest"
              aria-label="Sobre este enxoval compartilhado"
            >
              <div className="invite-avatars" aria-hidden="true">
                {props.members.slice(0, 4).map((member) => (
                  <span key={member.id}>
                    {member.name.slice(0, 1).toUpperCase()}
                  </span>
                ))}
              </div>
              <div className="invite-copy">
                <strong>Enxoval de {props.activeEnxoval?.ownerName}</strong>
                <p>
                  Você participa como convidado: edita a lista junto. Só o dono
                  convida pessoas ou exclui o enxoval.
                </p>
              </div>
            </section>
          )}
          {hasEnxoval && !isOwner && (
            <div className="workspace-menu-danger">
              <Button variant="brand" size="brand"
                type="button"
                disabled={props.busy}
                onClick={() => run(props.onLeave)}
              >
                <DoorOpen size={18} /> Sair do enxoval
              </Button>
              <p>Você confirma antes de sair.</p>
            </div>
          )}
          {hasEnxoval && isOwner && (
            <section
              className="workspace-menu-invite"
              aria-label="Convidar pessoas"
            >
              <div className="invite-avatars" aria-hidden="true">
                {props.members.slice(0, 4).map((member) => (
                  <span key={member.id}>
                    {member.name.slice(0, 1).toUpperCase()}
                  </span>
                ))}
                {props.members.length > 4 && (
                  <span>+{props.members.length - 4}</span>
                )}
                <span className="invite-avatar-add">
                  <Plus size={16} strokeWidth={2.2} />
                </span>
              </div>
              <div className="invite-copy">
                <strong>Organizem juntos</strong>
                <p>
                  {props.members.length > 1
                    ? `${props.members.length} pessoas montando este enxoval. Chame mais alguém.`
                    : "Chame quem vai montar a casa com você: vocês editam a mesma lista."}
                </p>
              </div>
              <Button variant="brand" size="brand"
                type="button"
                className="invite-button"
                disabled={props.busy}
                onClick={() => run(props.onInvite)}
              >
                <UserPlus size={18} aria-hidden="true" /> Convidar pessoas
              </Button>
            </section>
          )}
          {hasEnxoval && (
            <section
              className="workspace-menu-environments"
              aria-label="Ambientes do menu lateral"
            >
              <h3>Ambientes</h3>
              <p>Segure a alça e arraste para mudar a ordem.</p>
              <div
                className={`environment-row environment-all-row ${props.allSelected ? "active" : ""}`}
              >
                <span className="environment-all-spacer" aria-hidden="true" />
                <Button variant="brand" size="brand"
                  type="button"
                  className="environment-select"
                  disabled={props.busy}
                  aria-current={props.allSelected ? "true" : undefined}
                  onClick={() => run(props.onSelectAll)}
                >
                  <ListChecks size={18} strokeWidth={1.6} aria-hidden="true" />
                  <span>Todos</span>
                  <small className="environment-progress">
                    <span className="environment-count" aria-hidden="true">
                      {doneItems(props.items).length}/{activeItems(props.items).length}
                    </span>
                    <span className="sr-only">
                      , {doneItems(props.items).length} de {activeItems(props.items).length} conquistados
                    </span>
                  </small>
                </Button>
              </div>
              <EnvironmentList
                categories={props.categories}
                items={props.items}
                activeId={props.activeCategoryId}
                disabled={props.busy}
                onSelect={(id) => run(() => props.onSelectCategory(id))}
                onRename={(category) =>
                  run(() => props.onRenameCategory(category))
                }
                onDelete={(category) =>
                  run(() => props.onDeleteCategory(category))
                }
                onReorder={props.onReorderCategories}
              />
            </section>
          )}
          {isOwner && (
            <div className="workspace-menu-danger">
              <Button variant="brand" size="brand"
                type="button"
                disabled={props.busy}
                onClick={() => run(props.onDelete)}
              >
                <Trash2 size={18} /> Excluir enxoval
              </Button>
            </div>
          )}
          <div className="workspace-menu-help">
            <Button variant="brand" size="brand" type="button" onClick={() => run(props.onHelp)}>
              <span className="workspace-menu-help-icon" aria-hidden="true">
                <MessageCircleHeart size={20} />
              </span>
              <span className="workspace-menu-help-text">
                <strong>Central de ajuda</strong>
                <small>Relate um problema ou sugira uma melhoria</small>
              </span>
            </Button>
          </div>
        </div>
        <div className="workspace-menu-account">
          <UserAvatar name={props.user.name} src={props.user.avatarUrl} className="workspace-menu-avatar" />
          <div>
            <strong>{props.user.name}</strong>
            <span>{props.user.email}</span>
          </div>
          <Button variant="brand" size="brand" type="button" onClick={() => run(props.onLogout)}>
            <LogOut size={17} /> Sair
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
