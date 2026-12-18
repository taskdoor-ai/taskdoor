import type { TaskFileNode } from "@/shared/model/task-model";
import { stageLocalFileUpload } from "@/features/tasks/files/lib/discussion-uploads";
import { getPreviewKind } from "@/features/tasks/files/lib/task-file-tree";

/** Matches the formal task-file upload contract; discussions keep their own limit. */
export const TASK_FILE_UPLOAD_MAX_BYTES = 1024 ** 3;
export const TASK_FILE_UPLOAD_MAX_LABEL = "1GB";
// Keep 1 MB and larger originals in IndexedDB, out of the synchronous task snapshot.
// HTML can still render directly from its blob up to 20 MiB.
const blobTextMinBytes = 1_000_000;
const fullPreviewMaxBytes = 20 * 1024 ** 2;

/** With no inline content, page stored text and retain the HTML sandbox up to 20 MiB. */
export function isTaskFileTextPreviewDeferred(file: Pick<TaskFileNode, "name" | "mimeType" | "sizeBytes" | "blobId">): boolean {
  if (file.sizeBytes === undefined) return false;
  const kind = getPreviewKind(file.name, file.mimeType);
  if (!["markdown", "text", "html", "json", "xml"].includes(kind)) return false;
  return file.sizeBytes > fullPreviewMaxBytes
    || (kind !== "html" && Boolean(file.blobId) && file.sizeBytes >= blobTextMinBytes);
}

/** Check the entire batch before reading or staging any original. */
export function validateTaskFileUploadSizes(files: readonly Pick<File, "name" | "size">[]): void {
  for (const file of files) {
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error(`「${file.name}」的文件大小无效。`);
    if (file.size > TASK_FILE_UPLOAD_MAX_BYTES) throw new Error(`「${file.name}」超过单个文件 ${TASK_FILE_UPLOAD_MAX_LABEL} 的限制。`);
  }
}

export async function prepareTaskFileUpload(file: File, createdById?: string): Promise<TaskFileNode> {
  validateTaskFileUploadSizes([file]);
  const node = await stageLocalFileUpload(file, { maxBytes: TASK_FILE_UPLOAD_MAX_BYTES, limitLabel: TASK_FILE_UPLOAD_MAX_LABEL, inlineTextMaxBytes: blobTextMinBytes - 1 });
  return createdById ? { ...node, createdById } : node;
}

export function placeTaskFileUploads(files: TaskFileNode[], uploads: TaskFileNode[], parentId: string | null): TaskFileNode[] {
  if (parentId && !files.some(node => node.id === parentId && node.kind === "folder" && !node.archived)) {
    throw new Error("上传位置已不可用，请重新选择文件夹。");
  }
  const next = [...files];
  for (const node of uploads) {
    const match = node.name.match(/^(.*?)(\.[^.]*)?$/)!;
    let name = node.name;
    let suffix = 2;
    while (next.some(item => item.parentId === parentId && !item.archived && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      name = `${match[1]} (${suffix++})${match[2] ?? ""}`;
    }
    next.push({ ...node, name, parentId });
  }
  return next;
}
