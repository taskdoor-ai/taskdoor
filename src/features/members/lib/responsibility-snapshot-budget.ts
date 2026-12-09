export type ResponsibilityTaskStatus =
  | "IN_PROGRESS"
  | "DONE"
  | "ON_HOLD"
  | "CANCELLED"
  | "ARCHIVED";

export type ResponsibilityMembership = "OWNER" | "MEMBER";

export interface ResponsibilityDiscussionInput {
  commentId: string;
  taskId: string;
  updatedAt: string;
  authorMemberId?: string | null;
  mentionsCurrentMember?: boolean;
  body: string;
}

export interface ResponsibilityTaskInput {
  taskId: string;
  title: string;
  goal?: string;
  status: ResponsibilityTaskStatus;
  membership: ResponsibilityMembership;
  updatedAt: string;
  /** 仅记录任务下最新文件名列表，不拉取文件正文与历史版本。 */
  filePaths?: string[];
  discussions: ResponsibilityDiscussionInput[];
}

export interface ResponsibilityAnalysisLimits {
  maxTasks: number;
  recentWindowDays: number;
  goalMaxChars: number;
  maxDiscussionBytes: number;
}

export const RESPONSIBILITY_ANALYSIS_LIMITS: Readonly<ResponsibilityAnalysisLimits> = {
  maxTasks: 100,
  recentWindowDays: 90,
  goalMaxChars: 300,
  maxDiscussionBytes: 128 * 1024,
};

export interface ResponsibilityTaskSnapshotItem {
  taskId: string;
  title: string;
  goalSummary: string;
  status: ResponsibilityTaskStatus;
  membership: ResponsibilityMembership;
  updatedAt: string;
  isIncremental: boolean;
  filePaths: string[];
}

export interface ResponsibilityDiscussionSnapshotItem {
  commentId: string;
  taskId: string;
  updatedAt: string;
  authorMemberId?: string | null;
  isIncremental: boolean;
  body: string;
}

export interface ResponsibilityAnalysisSnapshot {
  tasks: ResponsibilityTaskSnapshotItem[];
  discussions: ResponsibilityDiscussionSnapshotItem[];
  stats: {
    totalTasksSeen: number;
    tasksIncluded: number;
    incrementalTasks: number;
    discussionsIncluded: number;
    usedDiscussionBytes: number;
    skippedCancelledOrArchived: number;
    skippedOlderThanWindow: number;
  };
}

export interface BuildResponsibilityAnalysisSnapshotInput {
  currentMemberId: string;
  tasks: ResponsibilityTaskInput[];
  now: string;
  lastAnalyzedAt?: string | null;
  limits?: Partial<ResponsibilityAnalysisLimits>;
}

const UTF8_ENCODER = new TextEncoder();
const DAY_MS = 24 * 60 * 60 * 1000;

export function utf8ByteLength(text: string): number {
  return UTF8_ENCODER.encode(text).length;
}

function parseTimestamp(iso?: string | null): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function summarizeGoal(goal: string | undefined, maxChars: number): string {
  const trimmed = (goal ?? "").trim();
  if (!trimmed) return "";
  const chars = Array.from(trimmed);
  if (chars.length <= maxChars) return trimmed;
  return `${chars.slice(0, maxChars).join("")}…`;
}

/**
 * 构建个人职责 AI 分析输入快照：
 * - 不读取文件正文、不遍历文件历史版本、不处理图片等二进制附件（仅保留文件名列表）；
 * - 过滤已取消与已归档任务，以及超出近期窗口（默认 90 天）的旧任务；
 * - 按最近更新时间倒序取任务，优先纳入上次分析后的增量与本人发言/@我的讨论。
 */
export function buildResponsibilityAnalysisSnapshot(
  input: BuildResponsibilityAnalysisSnapshotInput,
): ResponsibilityAnalysisSnapshot {
  const limits: ResponsibilityAnalysisLimits = {
    ...RESPONSIBILITY_ANALYSIS_LIMITS,
    ...input.limits,
  };
  const nowMs = parseTimestamp(input.now);
  const recentSinceMs = nowMs - limits.recentWindowDays * DAY_MS;
  const incrementalSinceMs = input.lastAnalyzedAt
    ? parseTimestamp(input.lastAnalyzedAt)
    : recentSinceMs;

  let skippedCancelledOrArchived = 0;
  let skippedOlderThanWindow = 0;

  const eligibleTasks: ResponsibilityTaskInput[] = [];
  for (const task of input.tasks) {
    if (task.status === "CANCELLED" || task.status === "ARCHIVED") {
      skippedCancelledOrArchived += 1;
      continue;
    }
    const updatedMs = parseTimestamp(task.updatedAt);
    if (updatedMs < recentSinceMs) {
      skippedOlderThanWindow += 1;
      continue;
    }
    eligibleTasks.push(task);
  }

  eligibleTasks.sort((a, b) => {
    const diff = parseTimestamp(b.updatedAt) - parseTimestamp(a.updatedAt);
    return diff !== 0 ? diff : a.taskId.localeCompare(b.taskId);
  });

  const keptTasks = eligibleTasks.slice(0, limits.maxTasks);
  const taskSnapshots: ResponsibilityTaskSnapshotItem[] = keptTasks.map((task) => ({
    taskId: task.taskId,
    title: task.title,
    goalSummary: summarizeGoal(task.goal, limits.goalMaxChars),
    status: task.status,
    membership: task.membership,
    updatedAt: task.updatedAt,
    isIncremental: parseTimestamp(task.updatedAt) >= incrementalSinceMs,
    filePaths: Array.from(new Set((task.filePaths ?? []).filter(Boolean))),
  }));

  interface CandidateDiscussion {
    entry: ResponsibilityDiscussionInput;
    isIncremental: boolean;
    roleRank: number;
    signalRank: number;
    updatedMs: number;
  }

  const candidates: CandidateDiscussion[] = [];
  for (const task of keptTasks) {
    const roleRank = task.membership === "OWNER" ? 0 : 1;
    for (const entry of task.discussions) {
      const body = entry.body.trim();
      if (!body) continue;
      const updatedMs = parseTimestamp(entry.updatedAt) || parseTimestamp(task.updatedAt);
      if (updatedMs < recentSinceMs) continue;
      const isAuthor = Boolean(entry.authorMemberId && entry.authorMemberId === input.currentMemberId);
      const signalRank = isAuthor ? 0 : entry.mentionsCurrentMember ? 1 : 2;
      candidates.push({
        entry: { ...entry, body },
        isIncremental: updatedMs >= incrementalSinceMs,
        roleRank,
        signalRank,
        updatedMs,
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.isIncremental !== b.isIncremental) return a.isIncremental ? -1 : 1;
    if (a.roleRank !== b.roleRank) return a.roleRank - b.roleRank;
    if (a.signalRank !== b.signalRank) return a.signalRank - b.signalRank;
    if (a.updatedMs !== b.updatedMs) return b.updatedMs - a.updatedMs;
    return a.entry.commentId.localeCompare(b.entry.commentId);
  });

  const discussions: ResponsibilityDiscussionSnapshotItem[] = [];
  let usedDiscussionBytes = 0;
  for (const candidate of candidates) {
    const bytes = utf8ByteLength(candidate.entry.body);
    if (usedDiscussionBytes + bytes > limits.maxDiscussionBytes) {
      continue;
    }
    usedDiscussionBytes += bytes;
    discussions.push({
      commentId: candidate.entry.commentId,
      taskId: candidate.entry.taskId,
      updatedAt: candidate.entry.updatedAt,
      authorMemberId: candidate.entry.authorMemberId,
      isIncremental: candidate.isIncremental,
      body: candidate.entry.body,
    });
  }

  return {
    tasks: taskSnapshots,
    discussions,
    stats: {
      totalTasksSeen: input.tasks.length,
      tasksIncluded: taskSnapshots.length,
      incrementalTasks: taskSnapshots.filter((t) => t.isIncremental).length,
      discussionsIncluded: discussions.length,
      usedDiscussionBytes,
      skippedCancelledOrArchived,
      skippedOlderThanWindow,
    },
  };
}
