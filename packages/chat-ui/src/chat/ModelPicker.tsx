import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";

import {
  Combobox,
  ComboboxItem,
  ComboboxList,
  ComboboxSearchInput,
  useComboboxFilter,
} from "../ui/combobox";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";
import { useChatUiText } from "../i18n";

export interface ModelPickerModel {
  /** Unique over every group: it is what `onSelect` gives. */
  readonly value: string;
  readonly name: string;
  readonly description?: string;
  /** Why it can't be picked now; it is then shown greyed, with this under its name. */
  readonly disabledReason?: string;
}

/** The models of one Provider. */
export interface ModelPickerGroup {
  readonly id: string;
  readonly name: string;
  readonly icon?: ReactNode;
  readonly models: ReadonlyArray<ModelPickerModel>;
}

/** The composer's model picker: a searchable list, grouped by Provider. */
export function ModelPicker({
  groups,
  value,
  valueName,
  label,
  loading = false,
  disabled = false,
  size = "sm",
  onOpen,
  onSelect,
}: {
  groups: ReadonlyArray<ModelPickerGroup>;
  value: string | undefined;
  /** What the trigger says. */
  valueName: string;
  /** Names the trigger for assistive tech. */
  label: string;
  loading?: boolean;
  disabled?: boolean;
  size?: ComposerControlSize;
  onOpen?: () => void;
  onSelect: (value: string) => void;
}) {
  const t = useChatUiText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const headingId = useId();
  const { contains } = useComboboxFilter();

  // A Provider's name finds all its models.
  const shown = groups.flatMap((group) => {
    const models = contains(group.name, query)
      ? group.models
      : group.models.filter(
          (model) => contains(model.name, query) || contains(model.value, query),
        );
    return models.length > 0 ? [{ ...group, models }] : [];
  });
  const values = (list: ReadonlyArray<ModelPickerGroup>) =>
    list.flatMap((group) => group.models.map((model) => model.value));

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) return;
    setQuery("");
    onOpen?.();
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={
          <ComposerControl
            role="combobox"
            aria-label={label}
            title={label}
            size={size}
            disabled={disabled}
            className="min-w-0 max-w-48 shrink"
          />
        }
      >
        <span data-composer-control-label className="min-w-0 truncate">
          {valueName}
        </span>
        <ChevronDownIcon aria-hidden data-composer-control-chevron className="size-3 opacity-60" />
      </PopoverTrigger>
      <PopoverPopup
        aria-label={t("models.choose")}
        initialFocus={searchRef}
        side="top"
        align="start"
        padding="none"
        className="before:hidden"
      >
        <Combobox<string>
          inline
          open
          autoHighlight
          filter={null}
          items={values(groups)}
          filteredItems={values(shown)}
          inputValue={query}
          onInputValueChange={(next, { reason }) => {
            // Picking a model would fill the search with it.
            if (reason === "input-change" || reason === "input-clear") setQuery(next);
          }}
          value={value ?? null}
          onValueChange={(next) => {
            if (typeof next !== "string") return;
            onSelect(next);
            setOpen(false);
          }}
        >
          <div className="flex max-h-86.5 w-72 max-w-(--available-width) flex-col overflow-hidden">
            <ComboboxSearchInput
              ref={searchRef}
              placeholder={t("models.search")}
              pending={loading}
            />
            <ComboboxList
              aria-label={label}
              scrollAreaClassName="h-auto max-h-72 min-h-0"
            >
              {shown.map((group) => (
                <div
                  key={group.id}
                  role="group"
                  aria-labelledby={`${headingId}-${group.id}`}
                  className="pb-1"
                >
                  <div
                    id={`${headingId}-${group.id}`}
                    className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground"
                  >
                    {group.icon}
                    {group.name}
                  </div>
                  {group.models.map((model) => (
                    <ComboboxItem
                      key={model.value}
                      hideIndicator
                      selectedFill={false}
                      value={model.value}
                      disabled={model.disabledReason !== undefined}
                      title={model.description}
                      className="w-full min-w-0!"
                    >
                      <div className="min-w-0 flex-1 text-left">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm leading-snug">{model.name}</span>
                          {model.value === value ? (
                            <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                          ) : null}
                        </div>
                        {model.disabledReason ? (
                          <div className="text-xs leading-snug text-muted-foreground wrap-break-word">
                            {model.disabledReason}
                          </div>
                        ) : null}
                      </div>
                    </ComboboxItem>
                  ))}
                </div>
              ))}
            </ComboboxList>
            {shown.length === 0 ? (
              <p className="p-3 text-center text-sm text-muted-foreground">
                {loading ? t("loading") : t("models.none")}
              </p>
            ) : null}
          </div>
        </Combobox>
      </PopoverPopup>
    </Popover>
  );
}
