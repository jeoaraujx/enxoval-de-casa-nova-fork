// "Cabe no meu apê": medidas do cômodo, dos nichos e das portas; medidas do item e o aviso de que não cabe.
// Linguagem visual da leva (Variação A): cartão de abertura macio com uma ação principal e, abaixo, lista limpa.
// O aviso nunca impede salvar: só explica o que não cabe e por quanto.
import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Ruler, Pencil, Trash2, LoaderCircle } from "@/src/components/icons";
import { Button } from "@/src/components/ui/button";
import { Dialog } from "./Dialog";
import { Select } from "./Select";
import { capture } from "../analytics";
import { LIMIT_REACHED_EVENT, type LimitReachedDetail } from "../api";
import type { EnxovalCategory, EnxovalItem, ScrapedProductPreview } from "../types";
import {
  DIMENSIONS,
  DIMENSION_LABEL,
  MAX_SPACE_NAME_LENGTH,
  MAX_SPACES_PER_ROOM,
  SPACE_KINDS,
  SPACE_KIND_LABEL,
  assessItemFit,
  cmNumberText,
  dimensionKey,
  fitInSpace,
  formatDimensions,
  hasAnyDimension,
  parseLengthCm,
  worstVerdict,
  type Dimension,
  type Dimensions,
  type FitResult,
  type FitVerdict,
  type MeasureReading,
  type MeasurementSource,
  type RoomSpace,
  type SpaceKind,
} from "../../shared/fit";
import { readLinkMeasurements } from "../fit/api";
import {
  ROOM_MEASURES_EVENT,
  loadFit,
  openRoomMeasures,
  removeSpace,
  saveItemMeasurement,
  saveSpace,
  useFitState,
  useItemFit,
  useItemMeasurement,
  useRoomSpaces,
  type RoomMeasuresDetail,
} from "../fit/store";
import "../fit.css";

export { openRoomMeasures };

const VERDICT_LABEL: Record<FitVerdict, string> = {
  fits: "Cabe",
  tight: "Fica justo",
  doesnt_fit: "Não cabe",
  unknown: "Faltam medidas",
};

const KIND_HINT: Record<SpaceKind, string> = {
  comodo: "O cômodo de parede a parede e o pé-direito.",
  nicho: "Um vão com nome, como o da geladeira ou do guarda-roupa.",
  porta: "A passagem livre, com a porta aberta.",
};

const NAME_PLACEHOLDER: Record<SpaceKind, string> = {
  comodo: "Ex.: Cozinha",
  nicho: "Ex.: Nicho da geladeira",
  porta: "Ex.: Porta de entrada",
};

/* ------------------------------------------------------------ campo de medida */

type DimensionTexts = Record<Dimension, string>;

const emptyTexts = (): DimensionTexts => ({ width: "", height: "", depth: "" });

function textsFrom(dimensions: Partial<Dimensions> | null | undefined): DimensionTexts {
  return {
    width: cmNumberText(dimensions?.widthCm),
    height: cmNumberText(dimensions?.heightCm),
    depth: cmNumberText(dimensions?.depthCm),
  };
}

/** Lê os três textos. Devolve as medidas ou a primeira mensagem de erro. */
function readTexts(texts: DimensionTexts, only: Dimension[] = [...DIMENSIONS]): { dimensions: Dimensions; error: string | null } {
  const dimensions: Dimensions = { widthCm: null, heightCm: null, depthCm: null };
  for (const dimension of only) {
    const parsed = parseLengthCm(texts[dimension]);
    if ("error" in parsed) return { dimensions, error: `${capitalize(DIMENSION_LABEL[dimension])}: ${parsed.error}` };
    dimensions[dimensionKey(dimension)] = parsed.value;
  }
  return { dimensions, error: null };
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * Três campos L × A × P, com rótulo visível, 16 px e teclado numérico. Ao sair do campo, o valor aparece convertido
 * para cm ("1,80 m" vira "180"), para a pessoa ver como foi lido.
 */
function DimensionFields({
  id,
  texts,
  onChange,
  disabled,
  dimensions = DIMENSIONS,
  legend,
}: {
  id: string;
  texts: DimensionTexts;
  onChange: (texts: DimensionTexts) => void;
  disabled?: boolean;
  dimensions?: readonly Dimension[];
  legend: string;
}) {
  const [errors, setErrors] = useState<Partial<Record<Dimension, string>>>({});
  return (
    <fieldset className="fit-dimensions" disabled={disabled}>
      <legend className="fit-legend">{legend}</legend>
      <div className="fit-dimension-grid" data-count={dimensions.length}>
        {dimensions.map((dimension) => (
          <div key={dimension} className="fit-dimension">
            <label htmlFor={`${id}-${dimension}`}>{capitalize(DIMENSION_LABEL[dimension])}</label>
            <div className="fit-input-unit">
              <input
                id={`${id}-${dimension}`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                enterKeyHint="next"
                maxLength={12}
                value={texts[dimension]}
                aria-invalid={errors[dimension] ? true : undefined}
                aria-describedby={errors[dimension] ? `${id}-${dimension}-error` : `${id}-unit-hint`}
                onChange={(event) => {
                  onChange({ ...texts, [dimension]: event.target.value });
                  if (errors[dimension]) setErrors((current) => ({ ...current, [dimension]: undefined }));
                }}
                onBlur={() => {
                  const parsed = parseLengthCm(texts[dimension]);
                  if ("error" in parsed) setErrors((current) => ({ ...current, [dimension]: parsed.error }));
                  else if (parsed.value !== null) onChange({ ...texts, [dimension]: cmNumberText(parsed.value) });
                }}
              />
              <span aria-hidden="true">cm</span>
            </div>
            {errors[dimension] && (
              <p id={`${id}-${dimension}-error`} className="fit-field-error">{errors[dimension]}</p>
            )}
          </div>
        ))}
      </div>
      <p id={`${id}-unit-hint`} className="fit-hint">Em centímetros. Pode escrever 1,80 m ou 1800 mm.</p>
    </fieldset>
  );
}

/* ------------------------------------------------------------ resultado */

function FitMessages({ result, title }: { result: FitResult; title: string }) {
  return (
    <div className="fit-result" data-verdict={result.verdict}>
      <p className="fit-result-title">
        <span className="fit-dot" aria-hidden="true" />
        <strong>{VERDICT_LABEL[result.verdict]}</strong>
        <span className="fit-result-place">{title}</span>
      </p>
      {result.messages.length > 0 && (
        <ul>
          {result.messages.map((message) => <li key={message}>{message}</li>)}
        </ul>
      )}
    </div>
  );
}

function placeTitle(result: FitResult) {
  if (result.kind === "porta") return `na passagem: ${result.spaceName || "porta"}`;
  if (result.kind === "comodo") return "no cômodo";
  return `em ${result.spaceName || "nicho"}`;
}

/* ------------------------------------------------------------ selo na linha do item */

const warned = new Set<string>();

/**
 * Selo discreto na linha do item quando ele não cabe ou fica justo. O texto acessível diz onde. Não cria alvo de toque
 * novo: o card inteiro já abre o item, onde estão os detalhes.
 */
export function FitBadge({ item }: { item: Pick<EnxovalItem, "id" | "name" | "categoryId"> }) {
  const assessment = useItemFit(item);
  const verdict = assessment?.verdict;
  const show = verdict === "doesnt_fit" || verdict === "tight";
  const worst = assessment
    ? [assessment.place, ...assessment.doors].find((result) => result && result.verdict === verdict) ?? null
    : null;
  useEffect(() => {
    if (!show || !worst) return;
    const key = `${item.id}:${verdict}`;
    if (warned.has(key)) return;
    warned.add(key);
    capture("fit_warning_shown", { verdict: verdict!, kind: worst.kind });
  }, [show, verdict, worst, item.id]);
  if (!show || !worst) return null;
  const where = placeTitle(worst);
  return (
    <span className="item-fit-tag" data-verdict={verdict} title={worst.messages[0]}>
      <Ruler size={11} aria-hidden="true" />
      <span aria-hidden="true">{verdict === "doesnt_fit" ? "Não cabe" : "Justo"}</span>
      <span className="sr-only">{`Medidas: ${VERDICT_LABEL[verdict!].toLowerCase()} ${where}.`}</span>
    </span>
  );
}

/* ------------------------------------------------------------ seção "Medidas" do item */

export interface ItemMeasuresHandle {
  /** Confere os campos sem gravar. Devolve a mensagem de erro, ou `null`. */
  validate: () => string | null;
  /** Grava as medidas se mudaram. Devolve a mensagem de erro, ou `null` quando deu certo. */
  commit: () => Promise<string | null>;
  /** Medidas lidas do link: preenche se estiver vazio ou pergunta antes de trocar o que a pessoa já digitou. */
  applyPreview: (preview: ScrapedProductPreview, url: string) => void;
}

type Suggestion = { dimensions: Dimensions; source: MeasurementSource; sourceText: string | null };

/** Resumo de uma linha para o bloco fechado. */
export function useMeasuresSummary(item: Pick<EnxovalItem, "id" | "name" | "categoryId">) {
  const measurement = useItemMeasurement(item.id);
  const assessment = useItemFit(item);
  if (!measurement || !hasAnyDimension(measurement)) return { hasData: false, summary: "Largura, altura e profundidade" };
  const verdict = assessment?.verdict;
  const tail = verdict && verdict !== "unknown" ? ` · ${VERDICT_LABEL[verdict]}` : "";
  return { hasData: true, summary: `${formatDimensions(measurement)}${tail}` };
}

export const ItemMeasuresSection = forwardRef<ItemMeasuresHandle, {
  item: Pick<EnxovalItem, "id" | "name" | "categoryId">;
  /** Nome e ambiente do rascunho (podem mudar antes de salvar). */
  draftName: string;
  draftCategoryId: string;
  enxovalId?: string;
  disabled?: boolean;
  /** Chamado quando chegam medidas lidas do link, para o bloco abrir. */
  onSuggestion?: () => void;
}>(function ItemMeasuresSection({ item, draftName, draftCategoryId, enxovalId: enxovalProp, disabled, onSuggestion }, ref) {
  const id = useId();
  const saved = useItemMeasurement(item.id);
  const fitState = useFitState();
  const enxovalId = enxovalProp ?? fitState.enxovalId ?? undefined;
  const spaces = useRoomSpaces(draftCategoryId);
  const [texts, setTexts] = useState<DimensionTexts>(() => textsFrom(saved));
  const [spaceId, setSpaceId] = useState(saved?.spaceId ?? "");
  const [source, setSource] = useState<MeasurementSource>(saved?.source ?? "manual");
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [reading, setReading] = useState<"idle" | "loading" | "filled" | "limit" | "none">("idle");
  const readTicket = useRef(0);
  const textsRef = useRef(texts);
  textsRef.current = texts;
  const dirty = useRef(false);
  useEffect(() => () => { readTicket.current += 1; }, []);

  // As medidas podem chegar depois de o formulário abrir (carga do enxoval): enquanto a pessoa não mexeu, acompanha.
  useEffect(() => {
    if (dirty.current) return;
    setTexts(textsFrom(saved));
    setSpaceId(saved?.spaceId ?? "");
    setSource(saved?.source ?? "manual");
  }, [saved]);

  // Trocar de ambiente no rascunho desfaz o "onde vai ficar": o espaço era do outro ambiente.
  useEffect(() => {
    if (fitState.status === "ready" && spaceId && !spaces.some((space) => space.id === spaceId)) setSpaceId("");
  }, [spaces, spaceId, fitState.status]);

  const places = spaces.filter((space) => space.kind !== "porta");
  const parsed = readTexts(texts);
  const live = useMemo(
    () => (parsed.error ? null : assessItemFit({ name: draftName, dimensions: parsed.dimensions, spaceId: spaceId || null }, spaces)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [texts, spaceId, spaces, draftName],
  );

  const fill = (next: Suggestion) => {
    dirty.current = true;
    setTexts(textsFrom(next.dimensions));
    setSource(next.source);
    setSuggestion(null);
    setReading("filled");
  };

  const offer = (next: Suggestion) => {
    const current = readTexts(textsRef.current).dimensions;
    if (DIMENSIONS.every((dimension) => current[dimensionKey(dimension)] === next.dimensions[dimensionKey(dimension)])) return;
    const typed = DIMENSIONS.some((dimension) => textsRef.current[dimension].trim());
    if (typed) {
      setSuggestion(next);
      setReading("idle");
    } else fill(next);
    capture("measure_suggestion", { source: next.source, outcome: typed ? "asked" : "filled" });
    onSuggestion?.();
  };

  useImperativeHandle(ref, () => ({
    validate: () => readTexts(textsRef.current).error,
    async commit() {
      const { dimensions, error } = readTexts(textsRef.current);
      if (error) return error;
      const nextSpace = spaceId || null;
      const unchanged = saved
        ? saved.widthCm === dimensions.widthCm && saved.heightCm === dimensions.heightCm
          && saved.depthCm === dimensions.depthCm && (saved.spaceId ?? null) === nextSpace
        : !hasAnyDimension(dimensions) && !nextSpace;
      if (unchanged) return null;
      try {
        const result = await saveItemMeasurement(item.id, { ...dimensions, spaceId: nextSpace, source });
        dirty.current = false;
        if (result) capture("item_measured", { source, has_place: Boolean(nextSpace) });
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : "Não foi possível salvar as medidas.";
      }
    },
    applyPreview(preview, url) {
      const ticket = ++readTicket.current;
      if (preview.dimensions && hasAnyDimension(preview.dimensions)) {
        offer({ dimensions: preview.dimensions, source: "loja", sourceText: preview.dimensionsSource ?? null });
        return;
      }
      if (!preview.measurementsReadable || !enxovalId || preview.partial) return;
      setReading("loading");
      readLinkMeasurements(preview.url || url, enxovalId, preview.title)
        .then((result: MeasureReading) => {
          if (ticket !== readTicket.current) return;
          if (result.dimensions) offer({ dimensions: result.dimensions, source: result.source === "ia" ? "ia" : "loja", sourceText: result.sourceText });
          else setReading(result.reason === "limit" ? "limit" : "none");
        })
        .catch(() => { if (ticket === readTicket.current) setReading("none"); });
    },
  }), [saved, spaceId, source, item.id, enxovalId]);

  const placeOptions = [
    { value: "", label: places.length ? "Ainda não sei" : "Sem espaços medidos" },
    ...places.map((space) => ({ value: space.id, label: space.kind === "comodo" ? `${space.name} (cômodo inteiro)` : space.name })),
  ];

  return (
    <div className="fit-item-section">
      {reading === "loading" && (
        <p className="fit-status" role="status"><LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> Procurando as medidas na página da loja…</p>
      )}
      {reading === "filled" && (
        <p className="fit-status" role="status">
          {source === "ia" ? "Medidas lidas na descrição da loja." : "Medidas lidas na ficha da loja."} Confira antes de salvar.
        </p>
      )}
      {reading === "limit" && (
        <p className="fit-status" role="status">
          A leitura automática de medidas de hoje acabou. Anote à mão ou{" "}
          <button
            type="button"
            className="fit-link-button"
            onClick={() => window.dispatchEvent(new CustomEvent<LimitReachedDetail>(LIMIT_REACHED_EVENT, {
              detail: { code: "LIMIT_REACHED_MEASURE", message: "As leituras automáticas de medidas de hoje acabaram." },
            }))}
          >
            conheça os planos
          </button>
          .
        </p>
      )}
      {suggestion && (
        <div className="fit-suggestion" role="group" aria-label="Medidas lidas do link">
          <p>
            <strong>{suggestion.source === "ia" ? "Lemos na descrição da loja:" : "A loja informa:"}</strong>{" "}
            {formatDimensions(suggestion.dimensions)}
          </p>
          {suggestion.sourceText && <p className="fit-quote">{suggestion.sourceText}</p>}
          <div className="fit-actions">
            <Button variant="brand" size="brand" type="button" className="button button-outline button-small" onClick={() => fill(suggestion)}>
              Usar estas medidas
            </Button>
            <Button variant="brand" size="brand" type="button" className="button button-text button-small" onClick={() => setSuggestion(null)}>
              Manter as minhas
            </Button>
          </div>
        </div>
      )}
      <DimensionFields
        id={`${id}-item`}
        legend="Tamanho do item (L × A × P)"
        texts={texts}
        disabled={disabled}
        onChange={(next) => { dirty.current = true; setTexts(next); setSource("manual"); if (reading === "filled") setReading("idle"); }}
      />
      <div className="fit-place">
        <label htmlFor={`${id}-place`} className="fit-legend">Onde vai ficar</label>
        <Select id={`${id}-place`} value={spaceId} onChange={(value) => { dirty.current = true; setSpaceId(value); }} options={placeOptions} disabled={disabled || !places.length} />
        <Button
          variant="brand"
          size="brand"
          type="button"
          className="fit-link-button fit-room-link"
          onClick={() => openRoomMeasures(draftCategoryId, "item_form")}
        >
          {spaces.length ? "Ver medidas do cômodo" : "Anotar medidas do cômodo"}
        </Button>
      </div>
      {live?.place && <FitMessages result={live.place} title={placeTitle(live.place)} />}
      {live?.doors.filter((door) => door.verdict !== "fits").map((door) => (
        <FitMessages key={door.spaceId ?? door.spaceName} result={door} title={placeTitle(door)} />
      ))}
      {!live && hasAnyDimension(parsed.dimensions) && !spaces.length && (
        <p className="fit-hint">Anote as medidas do cômodo para saber se o item cabe e passa pela porta.</p>
      )}
    </div>
  );
});

/* ------------------------------------------------------------ diálogo "Medidas do cômodo" */

function SpaceForm({
  categoryId,
  space,
  defaultKind,
  hasRoom,
  onDone,
}: {
  categoryId: string;
  space?: RoomSpace;
  defaultKind: SpaceKind;
  hasRoom: boolean;
  onDone: (saved?: RoomSpace) => void;
}) {
  const id = useId();
  const [kind, setKind] = useState<SpaceKind>(space?.kind ?? defaultKind);
  const [name, setName] = useState(space?.name ?? "");
  const [texts, setTexts] = useState<DimensionTexts>(() => (space ? textsFrom(space) : emptyTexts()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const firstField = useRef<HTMLInputElement>(null);
  useEffect(() => { firstField.current?.focus({ preventScroll: true }); }, []);
  const dimensions: Dimension[] = kind === "porta" ? ["width", "height"] : [...DIMENSIONS];
  const kinds = SPACE_KINDS.filter((option) => option !== "comodo" || !hasRoom || space?.kind === "comodo");

  async function submit() {
    const { dimensions: values, error: invalid } = readTexts(texts, dimensions);
    if (invalid) { setError(invalid); return; }
    if (!hasAnyDimension(values)) { setError("Anote pelo menos uma medida."); return; }
    if (kind === "porta" && (values.widthCm === null || values.heightCm === null)) {
      setError("Para a porta, anote a largura e a altura da passagem.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await saveSpace(categoryId, { kind, name: name.trim(), ...values }, space?.id);
      capture("room_space_saved", { kind, action: space ? "edit" : "create" });
      onDone(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível salvar. Tente de novo.");
      setBusy(false);
    }
  }

  return (
    // Não é um <form>: pode abrir dentro do formulário do item, e formulário dentro de formulário não vale no HTML.
    <div
      className="fit-space-form"
      role="group"
      aria-label={space ? `Editar ${space.name}` : "Novo espaço"}
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.target as HTMLElement).tagName === "INPUT") {
          event.preventDefault();
          void submit();
        }
      }}
    >
      <fieldset className="fit-kinds" disabled={busy}>
        <legend className="fit-legend">O que você vai medir</legend>
        <div className="fit-kind-options">
          {kinds.map((option) => (
            <label key={option} className="fit-kind" data-selected={option === kind || undefined}>
              <input type="radio" name={`${id}-kind`} value={option} checked={option === kind} onChange={() => setKind(option)} />
              <span>{SPACE_KIND_LABEL[option]}</span>
            </label>
          ))}
        </div>
        <p className="fit-hint">{KIND_HINT[kind]}</p>
      </fieldset>
      <div className="fit-field">
        <label htmlFor={`${id}-name`} className="fit-legend">Nome (opcional)</label>
        <input
          ref={firstField}
          id={`${id}-name`}
          type="text"
          value={name}
          maxLength={MAX_SPACE_NAME_LENGTH}
          placeholder={NAME_PLACEHOLDER[kind]}
          autoComplete="off"
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <DimensionFields id={`${id}-dims`} legend="Medidas" texts={texts} onChange={setTexts} dimensions={dimensions} disabled={busy} />
      {error && <p className="fit-field-error" role="alert">{error}</p>}
      <div className="fit-actions">
        <Button variant="brand" size="brand" type="button" className="button button-dark button-small" disabled={busy} onClick={() => void submit()}>
          {busy ? "Salvando…" : space ? "Salvar medidas" : "Guardar espaço"}
        </Button>
        <Button variant="brand" size="brand" type="button" className="button button-outline button-small" disabled={busy} onClick={() => onDone()}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

function SpaceRow({
  space,
  onEdit,
  disabled,
}: {
  space: RoomSpace;
  onEdit: () => void;
  disabled: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dims = space.kind === "porta"
    ? `${cmNumberText(space.widthCm) || "?"} × ${cmNumberText(space.heightCm) || "?"} cm (L × A)`
    : `${formatDimensions(space)} (L × A × P)`;
  return (
    <li className="fit-space">
      <div className="fit-space-text">
        <strong>{space.name}</strong>
        <span>{SPACE_KIND_LABEL[space.kind]} · {dims}</span>
      </div>
      {confirming ? (
        <div className="fit-actions fit-space-confirm" role="group" aria-label={`Excluir ${space.name}?`}>
          <Button
            variant="brand"
            size="brand"
            type="button"
            className="button button-outline button-small fit-danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await removeSpace(space.id);
                capture("room_space_saved", { kind: space.kind, action: "delete" });
              } catch (err) {
                setError(err instanceof Error ? err.message : "Não foi possível excluir.");
                setBusy(false);
              }
            }}
          >
            Excluir
          </Button>
          <Button variant="brand" size="brand" type="button" className="button button-text button-small" disabled={busy} onClick={() => setConfirming(false)}>
            Manter
          </Button>
        </div>
      ) : (
        <div className="fit-space-actions">
          <button type="button" className="fit-icon-button" aria-label={`Editar ${space.name}`} onClick={onEdit} disabled={disabled}>
            <Pencil size={17} aria-hidden="true" />
          </button>
          <button type="button" className="fit-icon-button" aria-label={`Excluir ${space.name}`} onClick={() => setConfirming(true)} disabled={disabled}>
            <Trash2 size={17} aria-hidden="true" />
          </button>
        </div>
      )}
      {error && <p className="fit-field-error" role="alert">{error}</p>}
    </li>
  );
}

/** Itens do ambiente que não cabem ou ficam justos, para a pessoa ver o efeito das medidas. */
function useRoomWarnings(items: Pick<EnxovalItem, "id" | "name" | "categoryId">[], categoryId: string) {
  const { spaces, measurements } = useFitState();
  return useMemo(() => {
    const roomSpaces = spaces.filter((space) => space.categoryId === categoryId);
    if (!roomSpaces.length) return [];
    return items
      .filter((item) => item.categoryId === categoryId && measurements[item.id])
      .flatMap((item) => {
        const measurement = measurements[item.id];
        const result = assessItemFit({ name: item.name, dimensions: measurement, spaceId: measurement.spaceId }, roomSpaces);
        return result && (result.verdict === "doesnt_fit" || result.verdict === "tight") ? [{ item, verdict: result.verdict }] : [];
      });
  }, [items, categoryId, spaces, measurements]);
}

function RoomMeasuresDialog({
  category,
  items,
  isOpen,
  onClose,
}: {
  category: EnxovalCategory | null;
  items: EnxovalItem[];
  isOpen: boolean;
  onClose: () => void;
}) {
  const spaces = useRoomSpaces(category?.id);
  const { status, enxovalId } = useFitState();
  const [editing, setEditing] = useState<"new" | string | null>(null);
  const warnings = useRoomWarnings(items, category?.id ?? "");
  useEffect(() => { if (!isOpen) setEditing(null); }, [isOpen]);
  if (!category) return null;
  const hasRoom = spaces.some((space) => space.kind === "comodo");
  const full = spaces.length >= MAX_SPACES_PER_ROOM;
  const defaultKind: SpaceKind = hasRoom ? "nicho" : "comodo";
  return (
    <Dialog title="Medidas do cômodo" isOpen={isOpen} onClose={onClose} className="fit-dialog">
      <div className="fit-dialog-body">
        <section className="fit-opening" aria-labelledby="fit-opening-title">
          <h3 id="fit-opening-title">{spaces.length ? category.name : `Anote as medidas: ${category.name}`}</h3>
          <p>
            {spaces.length
              ? `${spaces.length} ${spaces.length === 1 ? "espaço anotado" : "espaços anotados"}. Quanto mais nichos e portas, melhor o aviso de que algo não cabe.`
              : "Meça o cômodo, os nichos e as portas. Quando o item tiver medidas, avisamos se ele não cabe ou não passa."}
          </p>
          {editing === null && !full && (
            <Button variant="brand" size="brand" type="button" className="button button-dark button-small" onClick={() => setEditing("new")}>
              <Ruler size={17} aria-hidden="true" /> {spaces.length ? "Anotar outro espaço" : hasRoom ? "Anotar um espaço" : "Medir o cômodo"}
            </Button>
          )}
          {full && editing === null && <p className="fit-hint">Este ambiente já tem {MAX_SPACES_PER_ROOM} espaços, o máximo. Edite ou exclua um para anotar outro.</p>}
        </section>

        {editing === "new" && (
          <SpaceForm categoryId={category.id} defaultKind={defaultKind} hasRoom={hasRoom} onDone={() => setEditing(null)} />
        )}

        {status === "loading" && !spaces.length && <p className="fit-hint" role="status">Carregando medidas…</p>}
        {status === "error" && (
          <p className="fit-field-error" role="alert">
            Não conseguimos carregar as medidas.{" "}
            <button type="button" className="fit-link-button" onClick={() => void loadFit(enxovalId, true)}>Tentar de novo</button>
          </p>
        )}

        {spaces.length > 0 && (
          <ul className="fit-space-list" aria-label={`Espaços medidos em ${category.name}`}>
            {spaces.map((space) =>
              editing === space.id ? (
                <li key={space.id} className="fit-space is-editing">
                  <SpaceForm categoryId={category.id} space={space} defaultKind={space.kind} hasRoom={hasRoom} onDone={() => setEditing(null)} />
                </li>
              ) : (
                <SpaceRow key={space.id} space={space} disabled={editing !== null} onEdit={() => setEditing(space.id)} />
              ),
            )}
          </ul>
        )}

        {warnings.length > 0 && (
          <section className="fit-warnings" aria-label="Itens com aviso de medida">
            <h4>Itens para conferir</h4>
            <ul>
              {warnings.map(({ item, verdict }) => (
                <li key={item.id} data-verdict={verdict}>
                  <span className="fit-dot" aria-hidden="true" />
                  <span className="fit-warning-name">{item.name}</span>
                  <span>{VERDICT_LABEL[verdict]}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}

/**
 * Monta uma vez no App: carrega as medidas do enxoval aberto e abre o diálogo quando alguém chama `openRoomMeasures`
 * (menu do ambiente, cartão da lista, formulário do item ou outra tela).
 */
export function RoomMeasuresHost({
  enxovalId,
  categories,
  items,
}: {
  enxovalId: string | null | undefined;
  categories: EnxovalCategory[];
  items: EnxovalItem[];
}) {
  const [categoryId, setCategoryId] = useState<string | null>(null);
  useEffect(() => { void loadFit(enxovalId); }, [enxovalId]);
  useEffect(() => {
    const open = (event: Event) => {
      const detail = (event as CustomEvent<RoomMeasuresDetail>).detail;
      if (!detail?.categoryId) return;
      setCategoryId(detail.categoryId);
      capture("room_measures_opened", { entry: detail.entry });
    };
    window.addEventListener(ROOM_MEASURES_EVENT, open);
    return () => window.removeEventListener(ROOM_MEASURES_EVENT, open);
  }, []);
  const category = categories.find((entry) => entry.id === categoryId) ?? null;
  return <RoomMeasuresDialog category={category} items={items} isOpen={Boolean(category)} onClose={() => setCategoryId(null)} />;
}

/* ------------------------------------------------------------ cartão na lista do ambiente */

const DISMISS_KEY = "casamia:fit-card-dismissed";

function readDismissed(): string[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(DISMISS_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Na lista de um ambiente: sem medidas, um cartão de abertura macio ("Anote as medidas do cômodo") com uma ação; com
 * medidas (ou depois de "Agora não"), uma linha curta que leva ao diálogo e conta os itens que não cabem.
 */
export function RoomMeasuresCard({ category, items }: { category: EnxovalCategory; items: EnxovalItem[] }) {
  const spaces = useRoomSpaces(category.id);
  const { status } = useFitState();
  const [dismissed, setDismissed] = useState(() => readDismissed().includes(category.id));
  const warnings = useRoomWarnings(items, category.id);
  useEffect(() => { setDismissed(readDismissed().includes(category.id)); }, [category.id]);
  if (status !== "ready") return null;
  const open = (entry: string) => openRoomMeasures(category.id, entry);
  // Ambiente ainda vazio: quem fala primeiro são as sugestões de itens. O convite das medidas espera o primeiro item.
  const roomHasItems = items.some((item) => item.categoryId === category.id);
  if (!spaces.length && !roomHasItems) return null;
  if (!spaces.length && !dismissed) {
    return (
      <section className="fit-opening fit-list-card" aria-labelledby={`fit-card-${category.id}`}>
        <h3 id={`fit-card-${category.id}`}>Anote as medidas do cômodo</h3>
        <p>Geladeira, sofá e cama precisam caber no nicho e passar pela porta. Com as medidas, avisamos antes da compra.</p>
        <div className="fit-actions">
          <Button variant="brand" size="brand" type="button" className="button button-dark button-small" onClick={() => open("list_card")}>
            <Ruler size={17} aria-hidden="true" /> Anotar medidas
          </Button>
          <Button
            variant="brand"
            size="brand"
            type="button"
            className="button button-text button-small"
            onClick={() => {
              const next = [...new Set([...readDismissed(), category.id])].slice(-50);
              try { window.localStorage.setItem(DISMISS_KEY, JSON.stringify(next)); } catch { /* sem armazenamento: só nesta visita */ }
              setDismissed(true);
            }}
          >
            Agora não
          </Button>
        </div>
      </section>
    );
  }
  const worst = warnings.length ? worstVerdict(warnings.map((warning) => warning.verdict)) : null;
  const detail: ReactNode = warnings.length
    ? <span className="fit-line-warning" data-verdict={worst ?? undefined}>{warnings.length} {warnings.length === 1 ? "item para conferir" : "itens para conferir"}</span>
    : spaces.length
      ? <span>{spaces.length} {spaces.length === 1 ? "espaço anotado" : "espaços anotados"}</span>
      : <span>Nenhuma medida ainda</span>;
  return (
    <div className="fit-line">
      <Ruler size={18} aria-hidden="true" />
      <p><strong>Medidas do cômodo</strong> · {detail}</p>
      <Button variant="brand" size="brand" type="button" className="button button-outline button-small" onClick={() => open("list_line")}>
        {spaces.length ? "Ver medidas" : "Anotar"}
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------ medidas lidas no item novo */

/**
 * No "Novo item": mostra as medidas lidas do link e deixa guardar no item ao salvar. Sem ficha, tenta a leitura com IA.
 * `value` é o que será gravado (ou `null`).
 */
export function LinkMeasuresNote({
  preview,
  url,
  enxovalId,
  onChange,
}: {
  preview: ScrapedProductPreview | null;
  url: string;
  enxovalId?: string;
  onChange: (value: { dimensions: Dimensions; source: MeasurementSource } | null) => void;
}) {
  const [found, setFound] = useState<Suggestion | null>(null);
  const [keep, setKeep] = useState(true);
  const [state, setState] = useState<"idle" | "loading" | "limit">("idle");
  const id = useId();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    let active = true;
    setFound(null);
    setKeep(true);
    setState("idle");
    if (!preview || preview.partial) return;
    if (preview.dimensions && hasAnyDimension(preview.dimensions)) {
      setFound({ dimensions: preview.dimensions, source: "loja", sourceText: preview.dimensionsSource ?? null });
      return;
    }
    if (!preview.measurementsReadable || !enxovalId) return;
    setState("loading");
    readLinkMeasurements(preview.url || url, enxovalId, preview.title)
      .then((result) => {
        if (!active) return;
        setState(result.reason === "limit" ? "limit" : "idle");
        if (result.dimensions) setFound({ dimensions: result.dimensions, source: "ia", sourceText: result.sourceText });
      })
      .catch(() => { if (active) setState("idle"); });
    return () => { active = false; };
  }, [preview, url, enxovalId]);
  useEffect(() => {
    onChangeRef.current(found && keep ? { dimensions: found.dimensions, source: found.source } : null);
  }, [found, keep]);
  if (state === "loading") return <p className="fit-status" role="status"><LoaderCircle size={16} className="animate-spin" aria-hidden="true" /> Procurando as medidas…</p>;
  if (!found) return null;
  return (
    <div className="fit-suggestion fit-new-item">
      <p>
        <Ruler size={15} aria-hidden="true" /> <strong>{found.source === "ia" ? "Medidas na descrição:" : "Medidas da loja:"}</strong>{" "}
        {formatDimensions(found.dimensions)} <span className="fit-hint">(L × A × P)</span>
      </p>
      <label htmlFor={`${id}-keep`} className="fit-check">
        <input id={`${id}-keep`} type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
        Guardar no item para saber se cabe
      </label>
    </div>
  );
}

/** Grava as medidas do item novo (chamado depois de criar). Falha não desfaz o item: as medidas são um extra. */
export async function saveNewItemMeasures(itemId: string, value: { dimensions: Dimensions; source: MeasurementSource } | null) {
  if (!value || !hasAnyDimension(value.dimensions)) return;
  try {
    await saveItemMeasurement(itemId, { ...value.dimensions, spaceId: null, source: value.source });
    capture("item_measured", { source: value.source, has_place: false });
  } catch {
    // Sem as medidas, o item continua; a pessoa pode anotar depois no próprio item.
  }
}

export { fitInSpace };
