import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import type { TaskFileNode } from "@/shared/model/task-model";
import { TaskFileGlyph } from "@/features/tasks/files/components/TaskFileGlyph";
import { getPreviewKind } from "@/features/tasks/files/lib/task-file-tree";
import { hasTaskFileVisualCover, taskFileThumbnailKey } from "@/features/tasks/files/lib/task-file-cover";
import { taskFileThumbnailCache } from "@/features/tasks/files/lib/task-file-thumbnail-cache";
import { formatTaskMediaDuration, taskMediaDurationCache } from "@/features/tasks/files/lib/task-media-duration";
import { subscribeTaskPresentationPreview } from "@/features/tasks/files/lib/task-presentation-preview-cache";
import "@/features/tasks/styles/task-file-thumbnail.css";

/** Decorative preview only; the enclosing file card owns its name and interaction. */
export function TaskFileThumbnail({ file, className, originalBlob }: { file: TaskFileNode; className?: string; originalBlob?: Blob }) {
  const kind = getPreviewKind(file.name, file.mimeType);
  // Legacy video posters were accepted before blank-frame detection. Derive them again from the original.
  const previewSource = kind !== "video" && file.previewData?.kind === "image" ? file.previewData.src : "";
  const [previewRevision, setPreviewRevision] = useState(0);
  const sourceKey = taskFileThumbnailKey(file, originalBlob);
  const pendingCover = useRef(false);
  const hostRef = useRef<HTMLSpanElement>(null);
  const [nearby, setNearby] = useState(false);
  const [loaded, setLoaded] = useState<{ key: string; url: string } | null>(null);
  const [failedSource, setFailedSource] = useState("");
  const [probedDuration, setProbedDuration] = useState<{ key: string; seconds: number | null } | null>(null);
  const source = loaded?.key === sourceKey ? loaded.url : previewSource;
  const isMedia = kind === "video" || kind === "audio";
  const cachedDuration = isMedia ? taskMediaDurationCache.peek(sourceKey) : undefined;
  const durationSeconds = isMedia
    ? (typeof file.durationSeconds === "number" && Number.isFinite(file.durationSeconds) && file.durationSeconds > 0
      ? file.durationSeconds
      : cachedDuration ?? (probedDuration?.key === sourceKey ? probedDuration.seconds : null))
    : null;
  const durationLabel = formatTaskMediaDuration(durationSeconds);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === "undefined") { setNearby(true); return; }
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), { rootMargin: "180px" });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  useEffect(() => kind === "presentation" ? subscribeTaskPresentationPreview(file, () => {
    // A cover's own conversion publishes its PDF before rendering the first
    // page. Do not cancel that cover in response to its own cache event.
    if (pendingCover.current || loaded?.key === sourceKey) return;
    taskFileThumbnailCache.invalidate(sourceKey);
    setPreviewRevision(value => value + 1);
  }) : undefined, [kind, file.blobId, file.id, file.version, file.name, file.mimeType, sourceKey, loaded?.key]);
  useEffect(() => {
    if (!nearby || previewSource || !hasTaskFileVisualCover(file) || (!file.blobId && !originalBlob)) return;
    let active = true;
    pendingCover.current = true;
    let objectUrl: string | undefined;
    const request = taskFileThumbnailCache.acquire(sourceKey, async signal => {
      const { renderTaskFileCover } = await import("@/features/tasks/files/lib/render-task-file-cover");
      return renderTaskFileCover(file, signal, originalBlob);
    });
    void request.promise.then(blob => {
      if (!active || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setLoaded({ key: sourceKey, url: objectUrl });
    }).catch(() => { /* Keep an available preview, or the readable file-type fallback. */ }).finally(() => { if (active) pendingCover.current = false; });
    return () => {
      active = false;
      pendingCover.current = false;
      request.release();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [nearby, file.blobId, originalBlob, previewSource, sourceKey, previewRevision]);
  useEffect(() => {
    if (!isMedia) return;
    if (typeof file.durationSeconds === "number" && Number.isFinite(file.durationSeconds) && file.durationSeconds > 0) return;
    const syncCached = () => {
      const value = taskMediaDurationCache.peek(sourceKey);
      if (value !== undefined) setProbedDuration({ key: sourceKey, seconds: value });
    };
    syncCached();
    const unsubscribe = taskMediaDurationCache.subscribe(sourceKey, syncCached);
    if (!nearby || (!file.blobId && !originalBlob) || taskMediaDurationCache.peek(sourceKey) !== undefined) return unsubscribe;
    // Video covers already load the media element; wait for cover extraction unless no cover job runs.
    if (kind === "video" && !previewSource && hasTaskFileVisualCover(file)) return unsubscribe;
    let active = true;
    const request = taskMediaDurationCache.acquire(sourceKey, async signal => {
      const { probeTaskMediaDuration } = await import("@/features/tasks/files/lib/task-media-duration");
      return probeTaskMediaDuration(file, signal, originalBlob);
    });
    void request.promise.then(seconds => {
      if (active) setProbedDuration({ key: sourceKey, seconds });
    }).catch(() => { /* Duration badge is optional when metadata cannot be decoded. */ });
    return () => {
      active = false;
      unsubscribe();
      request.release();
    };
  }, [isMedia, kind, nearby, file.blobId, file.durationSeconds, originalBlob, previewSource, sourceKey]);

  const ready = Boolean(source && failedSource !== source);
  return <span aria-hidden="true" className={`task-file-thumbnail${className ? ` ${className}` : ""}`} data-cover-kind={kind} data-cover-ready={ready || undefined} ref={hostRef}>
    {source && failedSource !== source
      ? <img alt="" className="task-file-thumbnail-image" decoding="async" draggable={false} loading="lazy" onError={() => setFailedSource(source)} src={source} />
      : <TaskFileGlyph node={file} />}
    {ready && kind === "video" && <span className="task-file-thumbnail-play"><Play fill="currentColor" size={11} /></span>}
    {durationLabel && <span className="task-file-thumbnail-duration">{durationLabel}</span>}
  </span>;
}
