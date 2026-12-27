import { useEffect, useRef } from "react";
import type { TaskFileNode } from "@/shared/model/task-model";
import { TaskFileGlyph } from "@/features/tasks/files/components/TaskFileGlyph";
import { TaskFileThumbnail } from "@/features/tasks/files/components/TaskFileThumbnail";
import { createHoverScrollController } from "@/features/tasks/files/lib/hover-name-scroll";
import { getPreviewKind } from "@/features/tasks/files/lib/task-file-tree";
import "@/features/tasks/styles/discussion-attachment.css";

/** A reference must never show a newer image as the message's fixed-version material. */
export function DiscussionAttachmentContent({ file, name, version, unavailableLabel }: { file?: TaskFileNode; name: string; version?: number; unavailableLabel: string }) {
  const labelRef = useRef<HTMLSpanElement>(null);
  const scrollerRef = useRef<ReturnType<typeof createHoverScrollController> | null>(null);
  if (!scrollerRef.current) scrollerRef.current = createHoverScrollController();

  useEffect(() => {
    const scroller = scrollerRef.current;
    return () => scroller?.reset(labelRef.current);
  }, [name]);

  const matchesVersion = Boolean(file && (version === undefined || (file.version ?? 1) === version));
  const glyphFile: TaskFileNode = matchesVersion && file ? file : { id: "attachment-reference", kind: "file", name, parentId: null, updatedAt: "" };
  // The reference keeps its image layout even when its original pixels are unavailable.
  const image = getPreviewKind(name, matchesVersion ? file?.mimeType : undefined) === "image";
  return <span className="discussion-attachment-card" data-preview={image ? "image" : "file"}
    onPointerEnter={event => { if (event.pointerType === "mouse") scrollerRef.current?.start(labelRef.current); }}
    onPointerLeave={event => { if (event.pointerType === "mouse") scrollerRef.current?.reset(labelRef.current); }}
    onWheel={() => scrollerRef.current?.stop()}
    onPointerDown={() => scrollerRef.current?.stop()}>
    {matchesVersion && file
      ? <TaskFileThumbnail className="discussion-attachment-thumbnail" file={file} />
      : <span aria-hidden="true" className="discussion-attachment-thumbnail task-file-thumbnail"><TaskFileGlyph node={glyphFile} /></span>}
    <span className="discussion-attachment-info"><span ref={labelRef} className="discussion-attachment-name">{name}</span>{!file && <small className="discussion-attachment-unavailable">{unavailableLabel}</small>}</span>
  </span>;
}
