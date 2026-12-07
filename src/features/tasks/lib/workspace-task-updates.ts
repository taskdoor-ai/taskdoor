import type { TaskNode, WorkspaceNode } from "@/shared/model/task-model";
import { touchTaskNodes } from "@/features/tasks/lib/task-update-policy";

export function updateWorkspaceTaskStatus(
  nodes: WorkspaceNode[],
  taskId: string,
  status: TaskNode["status"],
): WorkspaceNode[] {
  const target = nodes.find((node): node is TaskNode => node.kind === "task" && node.id === taskId);
  if (!target || target.status === status) return nodes;
  const now = new Date().toISOString();
  const updated = nodes.map((node) => node.kind === "task" && node.id === taskId
    ? {
        ...node, status, updatedAt: now,
        completedAt: status === "已完成" ? now : status === "已取消" ? node.completedAt : undefined,
        progressReopenedAt: status === "已完成" || status === "已取消" ? undefined : node.status === "已完成" || node.status === "已取消" ? now : node.progressReopenedAt,
      }
    : node);
  return target.parentTaskId ? touchTaskNodes(updated, [target.parentTaskId], now) : updated;
}
