import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import React, { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readTaskDiscussionNotifications } from "../src/app/workspace/lib/discussion-notifications.ts";
import { createCollaborationSnapshot, deleteCollaborationMessage, postCollaborationMessage, saveCollaboration, type CollaborationMessage } from "../src/features/tasks/lib/task-collaboration.ts";
import { publishTaskDiscussion } from "../src/features/tasks/lib/task-mention-publishing.ts";
import type { TaskNode } from "../src/shared/model/task-model.ts";

(globalThis as typeof globalThis & { React: typeof React }).React = React;
register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    if (url.endsWith(".svg")) return { format: "module", source: "export default " + JSON.stringify(url), shortCircuit: true };
    return nextLoad(url, context);
  }
`)}`, import.meta.url);
const { GlobalNotifications, NotificationItem } = await import("../src/features/notifications/components/GlobalNotifications.tsx");
const { I18nProvider } = await import("../src/shared/i18n/I18nProvider.tsx");
type Element = ReactElement<Record<string, any>>;
function elements(tree: ReactNode): Element[] {
  return Children.toArray(tree).flatMap(child => isValidElement<Record<string, any>>(child) ? [child, ...elements(child.props.children)] : []);
}
function capture(props: Parameters<typeof NotificationItem>[0]) {
  let tree: ReactNode;
  function Capture() { tree = NotificationItem(props); return tree; }
  renderToStaticMarkup(createElement(I18nProvider, { initialLocale: "zh-CN", children: createElement(Capture) }));
  return elements(tree!);
}

test("已发布的全体成员提及进入收件人的站内通知并指向原消息", () => {
  const records = new Map<string, string>();
  const storage = { getItem: (key: string) => records.get(key) ?? null, setItem: (key: string, value: string) => { records.set(key, value); }, removeItem: (key: string) => { records.delete(key); } };
  const now = "2026-10-16T01:00:00Z";
  const task: TaskNode = { id: "task-a", kind: "task", name: "任务甲", parentId: "root", teamId: "team-a", ownerId: "author", participantIds: ["recipient"], status: "进行中", updatedAt: now };
  const members = [{ id: "author", name: "作者" }, { id: "recipient", name: "参与者" }, { id: "other", name: "其他成员" }];
  const current = createCollaborationSnapshot([]);
  const message: CollaborationMessage = { id: "post-a", author: "author", type: "member-post", message: "@全体成员 请看", time: "", createdAt: now, mentionsAllTaskMembers: true };
  publishTaskDiscussion({
    storage, scopeKey: JSON.stringify([task.teamId, task.id]), teamId: task.teamId!, taskId: task.id, actorId: "author", actorName: "作者", members, nodes: [task],
    seeds: [], seedParticipants: [], legacySnapshots: {}, latestLegacySnapshot: null, current, next: postCollaborationMessage(current, { message, visiblePeople: members }), message,
  });
  const readNotifications = (userId: string, teamId = "team-a", nodes = [task]) => readTaskDiscussionNotifications(storage, teamId, userId, nodes, members, "zh-CN");
  const discussionNotifications = readNotifications("recipient");
  assert.equal(discussionNotifications.length, 1);
  assert.deepEqual(discussionNotifications[0].target, { area: "discussion", activityId: "post-a" });
  assert.deepEqual(readNotifications("author"), []);
  assert.deepEqual(readNotifications("other"), []);
  assert.deepEqual(readNotifications("recipient", "team-b", [{ ...task, teamId: "team-b" }]), []);
  assert.deepEqual(readNotifications("recipient", "team-a", []), [], "任务不可访问时隐藏通知与正文摘要");
  const markup = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: "zh-CN", children: createElement(GlobalNotifications, {
    discussionNotifications, showDemoNotifications: false, teamId: "team-a", userId: "recipient",
  }) }));
  assert.match(markup, /aria-label="通知 \(1\)"/);
});

test("站内通知显示已保存的点名提及和直接回复", () => {
  const records = new Map<string, string>();
  const storage = { getItem: (key: string) => records.get(key) ?? null, setItem: (key: string, value: string) => { records.set(key, value); } };
  const createdAt = "2026-10-16T01:00:00Z";
  const teamId = "team-a";
  const task: TaskNode = { id: "task-a", kind: "task", name: "任务甲", parentId: "root", teamId, ownerId: "author", participantIds: ["recipient"], status: "进行中", updatedAt: createdAt };
  const members = [{ id: "author", name: "作者" }, { id: "recipient", name: "收件人" }];
  const scope = JSON.stringify([teamId, task.id]);
  let snapshot = createCollaborationSnapshot([]);
  const publish = (message: CollaborationMessage) => {
    snapshot = saveCollaboration(storage, scope, snapshot.revision, postCollaborationMessage(snapshot, { message, visiblePeople: members }));
  };
  const post: CollaborationMessage = { id: "parent", author: "recipient", type: "member-post", message: "请确认", time: "", createdAt };
  const reply: CollaborationMessage = { ...post, id: "reply", author: "author", type: "member-reply", replyToActivityId: post.id, message: "已确认" };
  const mention: CollaborationMessage = { ...post, id: "mention", author: "author", message: "@收件人 请核对", mentionedPrincipalIds: ["recipient"] };
  publish(post);
  publish(reply);
  publish(mention);

  const read = () => readTaskDiscussionNotifications(storage, teamId, "recipient", [task], members, "zh-CN");
  assert.deepEqual(read().map(({ kind, content, target }) => [kind, content, target]), [
    ["reply", "@作者在讨论中回复了你。", { area: "discussion", activityId: "reply" }],
    ["mention", "@作者在讨论中提及了你。", { area: "discussion", activityId: "mention" }],
  ]);
  saveCollaboration(storage, scope, snapshot.revision, deleteCollaborationMessage(snapshot, mention, "author"));
  assert.deepEqual(read().map(item => item.kind), ["reply"], "已删除的消息和摘要不再显示");
});

test("讨论通知链接只导航到讨论来源，成功呈现前不提前已读", () => {
  let reads = 0;
  const opens: unknown[][] = [];
  const target = { area: "discussion" as const, activityId: "post-a" };
  const nodes = capture({
    item: { id: "regional", kind: "mention", task: { id: "task-a", title: "任务甲" }, target, content: "任务甲中有人提及你", createdAt: "2026-10-16T01:00:00Z", time: "", read: false },
    onRead: () => { reads++; }, onOpenTask: (...args) => { opens.push(args); },
  });
  const link = nodes.find(node => node.props.className === "notification-task-link")!;
  assert.equal(link.props.tabIndex, 0);
  link.props.onClick();
  for (const key of ["Enter", " "]) {
    let prevented = false;
    link.props.onKeyDown({ key, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
  }
  assert.equal(reads, 0, "失败或无权访问不能被导航点击误记为已读");
  assert.deepEqual(opens, [["task-a", target], ["task-a", target], ["task-a", target]]);
  nodes.find(node => node.props.className === "notification-item-read")!.props.onClick();
  assert.equal(reads, 1, "独立手动标已读仍可用");
});

test("普通事件保持原单条操作，文件区域不被当成讨论读取", () => {
  for (const target of [undefined, { area: "files" as const, fileId: "file-a" }]) {
    let reads = 0;
    const opens: unknown[][] = [];
    const nodes = capture({
      item: { id: "other", kind: "invitation", task: { id: "task-a", title: "任务甲" }, target, content: "邀请你参与任务甲", createdAt: "2026-10-16T01:00:00Z", time: "", read: false },
      onRead: () => { reads++; }, onOpenTask: (...args) => { opens.push(args); },
    });
    nodes.find(node => node.props.className === "notification-task-link")!.props.onClick();
    assert.equal(reads, target ? 0 : 1);
    assert.deepEqual(opens, [["task-a", target]]);
  }
});

test("点击或键盘激活讨论消息摘录区域可定位到对应讨论，且不拦截内部附件链接", () => {
  let reads = 0;
  const opens: unknown[][] = [];
  const target = { area: "discussion" as const, activityId: "post-a" };
  const attachment = { fileId: "file-a", version: 1, name: "方案.pdf" };
  const nodes = capture({
    item: {
      id: "discussion-excerpt-jump",
      kind: "mention",
      task: { id: "task-a", title: "任务甲" },
      target,
      content: "@作者 在",
      contentAfterTask: " 的讨论中提及了你。",
      excerpt: "请确认最新讨论内容",
      attachments: [attachment],
      createdAt: "2026-10-16T01:00:00Z",
      time: "",
      read: false,
    },
    onRead: () => { reads++; },
    onOpenTask: (...args) => { opens.push(args); },
  });
  const excerptBox = nodes.find(node => node.props.className === "notification-item-discussion-content")!;
  assert.equal(excerptBox.props.role, "link");
  assert.equal(excerptBox.props.tabIndex, 0);
  let stopped = false;
  excerptBox.props.onClick({ stopPropagation() { stopped = true; } });
  assert.equal(stopped, true);
  for (const key of ["Enter", " "]) {
    let prevented = false;
    let keyStopped = false;
    excerptBox.props.onKeyDown({ key, target: excerptBox, currentTarget: excerptBox, preventDefault() { prevented = true; }, stopPropagation() { keyStopped = true; } });
    assert.equal(prevented, true);
    assert.equal(keyStopped, true);
  }
  excerptBox.props.onKeyDown({ key: "Enter", repeat: true, target: excerptBox, currentTarget: excerptBox, preventDefault() {} });
  excerptBox.props.onKeyDown({ key: "Enter", target: "child", currentTarget: excerptBox, preventDefault() { assert.fail("子元素键盘事件不应在外层重复触发"); } });
  assert.equal(reads, 0, "讨论导航在成功呈现前不提前标已读");
  assert.deepEqual(opens, [["task-a", target], ["task-a", target], ["task-a", target]]);

  const attachmentLink = nodes.find(node => node.props.className === "notification-attachment-link")!;
  let attachmentStopped = false;
  attachmentLink.props.onClick({ stopPropagation() { attachmentStopped = true; } });
  assert.equal(attachmentStopped, true);
  assert.deepEqual(opens.at(-1), ["task-a", { area: "discussion", activityId: "post-a", attachment: { fileId: "file-a", version: 1 } }]);

  const fileTargetNodes = capture({
    item: {
      id: "file-target-excerpt",
      kind: "mention",
      task: { id: "task-a", title: "任务甲" },
      target: { area: "files", fileId: "file-a" },
      content: "@作者 提及了你",
      excerpt: "非讨论目标",
      createdAt: "2026-10-16T01:00:00Z",
      time: "",
      read: false,
    },
    onRead() {},
    onOpenTask() {},
  });
  const nonDiscussionBox = fileTargetNodes.find(node => typeof node.props.className === "string" && node.props.className.includes("notification-item-discussion-content"))!;
  assert.equal(nonDiscussionBox.props.role, undefined);
  assert.equal(nonDiscussionBox.props.onClick, undefined);
});
