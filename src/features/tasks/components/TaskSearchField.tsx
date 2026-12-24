import { Search, X } from "lucide-react";
import { useId, useRef } from "react";
import { useI18n } from "@/shared/i18n/I18nProvider";
import { Input } from "@/shared/ui/input";

type TaskSearchFieldProps = {
  query: string;
  onQueryChange: (query: string) => void;
};

export function TaskSearchField({ query, onQueryChange }: TaskSearchFieldProps) {
  const { t } = useI18n();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const clear = () => {
    onQueryChange("");
    inputRef.current?.focus({ preventScroll: true });
  };

  return <div className="task-search-slot">
    <div className="task-search-field" role="search">
      <label className="cursor-text" htmlFor={inputId}><Search aria-hidden="true" size={14} /></label>
      <Input
        id={inputId}
        ref={inputRef}
        type="search"
        autoComplete="off"
        aria-label={t("list.search")}
        className="task-workspace-search"
        placeholder={t("list.input")}
        value={query}
        onChange={event => onQueryChange(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "Escape" || !query || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          event.stopPropagation();
          clear();
        }}
      />
      {query && <div className="task-search-actions">
        <button aria-label={t("list.clearSearch")} className="task-search-clear" onClick={clear} title={t("list.clearSearch")} type="button">
          <X aria-hidden="true" size={14} />
        </button>
      </div>}
    </div>
  </div>;
}
