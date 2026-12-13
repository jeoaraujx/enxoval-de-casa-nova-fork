import { Button } from "@/src/components/ui/button";
import { ChevronRight, DoorOpen, ListPlus, PackagePlus, Sparkles } from "@/src/components/icons";
import { Dialog } from "./Dialog";

/** Folha do botão "Adicionar" da barra inferior: a pessoa escolhe entre item e ambiente, pede ao Nino ou cola uma lista pronta. */
export function AddChoiceDialog({
  isOpen,
  onClose,
  onItem,
  onCategory,
  onNino,
  onPaste,
}: {
  isOpen: boolean;
  onClose: () => void;
  onItem: () => void;
  onCategory: () => void;
  /** Sem ele (Nino desligado), a opção não aparece. */
  onNino?: () => void;
  /** "Colar uma lista": texto do ChatGPT, do bloco de notas ou do WhatsApp. */
  onPaste?: () => void;
}) {
  const choose = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <Dialog title="Adicionar" isOpen={isOpen} onClose={onClose}>
      <div className="add-choice">
        {onNino && (
          <Button variant="brand" size="brand" type="button" className="add-choice-nino" onClick={choose(onNino)}>
            <span className="add-choice-icon" aria-hidden="true">
              <Sparkles size={22} strokeWidth={1.6} />
            </span>
            <span className="add-choice-text">
              <strong>Pedir ao Nino</strong>
              <small>Escreva do seu jeito: "comprei a geladeira por 3 mil"</small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </Button>
        )}
        {onPaste && (
          <Button variant="brand" size="brand" type="button" onClick={choose(onPaste)}>
            <span className="add-choice-icon" aria-hidden="true">
              <ListPlus size={22} strokeWidth={1.6} />
            </span>
            <span className="add-choice-text">
              <strong>Colar uma lista</strong>
              <small>Fez no ChatGPT ou no bloco de notas? Cole aqui</small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </Button>
        )}
        <Button variant="brand" size="brand" type="button" onClick={choose(onItem)}>
          <span className="add-choice-icon" aria-hidden="true">
            <PackagePlus size={22} strokeWidth={1.6} />
          </span>
          <span className="add-choice-text">
            <strong>Item</strong>
            <small>Um produto para a sua lista</small>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </Button>
        <Button variant="brand" size="brand" type="button" onClick={choose(onCategory)}>
          <span className="add-choice-icon" aria-hidden="true">
            <DoorOpen size={22} strokeWidth={1.6} />
          </span>
          <span className="add-choice-text">
            <strong>Ambiente</strong>
            <small>Um cômodo ou espaço da casa</small>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </Button>
      </div>
    </Dialog>
  );
}
