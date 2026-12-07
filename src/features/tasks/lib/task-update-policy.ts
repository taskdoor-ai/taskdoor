import type { TaskFileNode, TaskNode, WorkspaceNode } from "@/shared/model/task-model";

/**
 * 任务更新规则（updatedAt）：
 *
 * 一、以下内容发生变更时，需更新任务更新时间：
 * 1. 任务自身属性与状态：标题、目标、图标/色系、状态、负责人、开始/截止时间、预估工时、完成标准及验收结果、执行提示、依赖关系、标签、手动增删参与人、从回收站恢复。
 * 2. 任务讨论：发布新讨论消息（含文本、附件、@提及、回复、AI 发言）、编辑讨论内容。
 * 3. 任务文件：上传/新建文件、新建文件夹、保存文件内容/上传新版本、重命名、移动、复制讨论附件到文件区（以及 PM Demo 预置的文件批注发布/回复/状态变更；正式项目暂未上线文件批注）。
 * 4. 直接子任务结构与状态（同步更新直接父任务，仅限 1 层，不跨级递归）：新增直接子任务、删除/移出直接子任务、从回收站恢复挂回直接子任务、直接子任务状态变更（进行中/阻塞/已完成/已取消）。
 *
 * 二、以下内容发生变更时，不需要更新任务更新时间：
 * 1. 个人态与视图态：收藏、置顶、已读回执、讨论翻译切换、筛选/排序/展开与折叠。
 * 2. 清理类删除：删除讨论消息、仅删除文件或文件夹（不顶起旧任务，亦不回退既有更新时间）。
 * 3. 只读与未落地辅助：浏览/预览/下载文件、查看燃起图/进度、未采纳的 AI 分析或建议。
 * 4. 子任务日常变更与跨级冒泡：子任务内部改字段/发讨论/操作文件不改写父任务更新时间；孙任务及更深层变更不跨级改写祖父及以上祖先任务（由树形列表分支排序按可见匹配节点 max 聚合上浮）。
 */
export const TASK_UPDATED_AT_TRIGGERS = {
  selfFields: [
    "title",
    "goal",
    "appearance",
    "status",
    "owner",
    "schedule",
    "effort",
    "completionCriteria",
    "criterionReview",
    "executionTips",
    "dependencies",
    "tags",
    "participants",
    "restoreFromRecycleBin",
  ],
  discussion: ["postMessage", "replyMessage", "editMessage"],
  files: [
    "uploadFile",
    "createFile",
    "createFolder",
    "saveContentOrVersion",
    "rename",
    "move",
    "copyDiscussionAttachment",
    "publishAnnotation",
    "updateAnnotationOrReply",
  ],
  directChildToParent: [
    "createDirectSubtask",
    "deleteOrDetachDirectSubtask",
    "restoreDirectSubtask",
    "changeDirectSubtaskStatus",
  ],
} as const;

export const TASK_UPDATED_AT_NON_TRIGGERS = [
  "favoriteOrPin",
  "readReceipt",
  "translationToggle",
  "previewOrDownloadFile",
  "deleteDiscussionMessage",
  "deleteFileOrFolderOnly",
  "unappliedAiSuggestionOrAnalysis",
  "subtaskDailyEditsDiscussionOrFilesToParent",
  "grandchildRecursiveBubbleToAncestor",
] as const;

/** 更新目标任务时间；仅在明确要求时同步更新直接父任务，绝不跨级向上递归。 */
export function touchTaskNodes(
  nodes: WorkspaceNode[],
  taskIds: readonly string[],
  updatedAt: string,
  options?: { includeDirectParents?: boolean },
): WorkspaceNode[] {
  const targetIds = new Set(taskIds.filter(Boolean));
  if (targetIds.size === 0) return nodes;
  if (options?.includeDirectParents) {
    for (const node of nodes) {
      if (node.kind === "task" && targetIds.has(node.id) && node.parentTaskId) {
        targetIds.add(node.parentTaskId);
      }
    }
  }
  let changed = false;
  const next = nodes.map((node) => {
    if (node.kind !== "task" || !targetIds.has(node.id) || node.updatedAt === updatedAt) return node;
    changed = true;
    return { ...node, updatedAt };
  });
  return changed ? next : nodes;
}

/**
 * 判定文件树变更是否应触发本任务 updatedAt 更新：
 * - 新增文件/文件夹、重命名、移动（parentId 变更）、版本/内容更新 → true
 * - 纯删除文件/文件夹或无实质变化 → false
 */
export function shouldTouchTaskForFileTreeChange(
  beforeFiles: readonly TaskFileNode[],
  afterFiles: readonly TaskFileNode[],
): boolean {
  const beforeById = new Map(beforeFiles.map((file) => [file.id, file]));
  for (const file of afterFiles) {
    const previous = beforeById.get(file.id);
    if (!previous) return true;
    if (
      previous.name !== file.name
      || previous.parentId !== file.parentId
      || (previous.version ?? 1) !== (file.version ?? 1)
      || previous.content !== file.content
      || previous.blobId !== file.blobId
    ) {
      return true;
    }
  }
  return false;
}

export function directParentIdOf(nodes: readonly WorkspaceNode[], taskId: string): string | undefined {
  const task = nodes.find((node): node is TaskNode => node.kind === "task" && node.id === taskId);
  return task?.parentTaskId;
}
