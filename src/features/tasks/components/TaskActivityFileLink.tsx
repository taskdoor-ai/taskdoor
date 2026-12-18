import { useMockText } from "@/ai/mock/i18n/MockDataProvider";
import { useI18n } from "@/shared/i18n/I18nProvider";
import { useModuleCopy } from "@/shared/i18n/module-messages";
import { FileText } from "lucide-react";
import React from "react";

export function TaskActivityFileLink({ fileId, fileName, version, currentLink, onOpen }: {
  fileId?: string;
  fileName: string;
  version?: number;
  currentLink?: boolean;
  onOpen: (fileId: string, version?: number, trigger?: HTMLButtonElement) => void;
}) {
  const m = useModuleCopy();
  const mock = useMockText();
  const { locale } = useI18n();
  const displayName = mock.text(fileName);
  const label = version != null ? `v${version}` : currentLink ? (locale === "en" ? "Current file" : "当前文件") : "";
  return <button
    aria-label={fileId ? m("viewFile", { name: label ? `${displayName} ${label}` : displayName }) : m("unavailableFile", { name: displayName })}
    className="task-record-file-link"
    disabled={!fileId}
    onClick={event => { if (fileId) onOpen(fileId, version, event.currentTarget); }}
    title={displayName}
    type="button"
  ><FileText aria-hidden="true" size={14} /><span>{displayName}</span>{fileId && label && <small>{label}</small>}{!fileId && <small>{m('unavailable')}</small>}</button>;
}
