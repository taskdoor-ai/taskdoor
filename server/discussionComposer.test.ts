import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import { register } from "node:module";
import test from "node:test";
import postcss from "postcss";
import React, { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { $createParagraphNode, $createTextNode, $getRoot, createEditor, type EditorState } from "lexical";
import type { DiscussionComposerProps } from "../src/features/tasks/discussion/components/DiscussionComposer.tsx";
import { $createMentionNode, $isMentionNode, MentionNode } from "../src/features/tasks/discussion/components/mention-node.ts";
import { DISCUSSION_UPLOAD_MAX_BYTES, isDiscussionImage, prepareDiscussionUpload } from "../src/features/tasks/files/lib/discussion-uploads.ts";
import type { DiscussionDraft } from "../src/features/tasks/lib/task-collaboration.ts";
import type { TaskFileNode } from "../src/shared/model/task-model.ts";
import { I18nProvider } from "../src/shared/i18n/I18nProvider.tsx";

(globalThis as typeof globalThis & { React: typeof React }).React = React;
register(`data:text/javascript,${encodeURIComponent(`
  export async function load(url, context, nextLoad) {
    if (url.endsWith(".svg")) return { format: "module", source: "export default " + JSON.stringify(url), shortCircuit: true };
    if (url.endsWith(".css")) return { format: "module", source: "export default {}", shortCircuit: true };
    return nextLoad(url, context);
  }
`)}`, import.meta.url);
const { DiscussionComposer, isDiscussionSubmitShortcut } = await import("../src/features/tasks/discussion/components/DiscussionComposer.tsx");
type Element = ReactElement<Record<string, any>>;

function elements(tree: ReactNode, match: (element: Element) => boolean): Element[] {
  const result: Element[] = [];
  Children.forEach(tree, child => {
    if (!isValidElement<Record<string, any>>(child)) return;
    if (match(child)) result.push(child);
    result.push(...elements(child.props.children, match));
  });
  return result;
}

function editorState(body: string, mentions: Array<{ id: string; name: string }> = []): EditorState {
  const editor = createEditor({ namespace: "discussion-test", nodes: [MentionNode], onError: error => { throw error; } });
  editor.update(() => {
    const paragraph = $createParagraphNode().append($createTextNode(body));
    mentions.forEach(person => paragraph.append($createMentionNode(person.id, person.name), $createTextNode(" ")));
    $getRoot().append(paragraph);
  }, { discrete: true });
  return editor.getEditorState();
}

function capture(props: Partial<DiscussionComposerProps> = {}, initialEditorState?: EditorState) {
  let tree: ReactNode = null;
  let initialized = false;
  function Capture() {
    const wrapper = DiscussionComposer({ people: [], files: [], onSubmit: () => undefined, ...props });
    tree = (wrapper.type as (props: DiscussionComposerProps) => ReactNode)(wrapper.props);
    if (initialEditorState && !initialized) {
      initialized = true;
      elements(tree, element => element.type === OnChangePlugin)[0].props.onChange(initialEditorState);
    }
    return tree;
  }
  const html = renderToStaticMarkup(createElement(I18nProvider, { initialLocale: "zh-CN", children: createElement(Capture) }));
  return { html, tree, submit: () => elements(tree, element => element.props.className === "discussion-composer-submit")[0].props.onClick() };
}

test("Lexical 提及序列化保留稳定人员 ID，普通 @ 文本始终不是提及", () => {
  const state = editorState("普通 @周岚 ", [{ id: "person-1", name: "同名成员" }, { id: "person-2", name: "同名成员" }]);
  const serialized = state.toJSON();
  const restoredEditor = createEditor({ namespace: "discussion-restored", nodes: [MentionNode], onError: error => { throw error; } });
  const restored = restoredEditor.parseEditorState(JSON.stringify(serialized));
  restored.read(() => {
    const nodes = $getRoot().getAllTextNodes();
    assert.equal($getRoot().getTextContent(), "普通 @周岚 @同名成员 @同名成员 ");
    assert.deepEqual(nodes.filter($isMentionNode).map(node => node.getPersonId()), ["person-1", "person-2"]);
    assert.ok(nodes.filter($isMentionNode).every(node => node.isToken()));
    assert.equal($isMentionNode(nodes[0]), false);
  });
  assert.deepEqual(restored.toJSON(), serialized);
});

test("只有 ⌘/Ctrl+Enter 提交，Enter 换行且中文输入法不会触发提交", () => {
  const event = { key: "Enter", ctrlKey: false, metaKey: false, isComposing: false, keyCode: 13 };
  assert.equal(isDiscussionSubmitShortcut(event), false);
  assert.equal(isDiscussionSubmitShortcut({ ...event, ctrlKey: true }), true);
  assert.equal(isDiscussionSubmitShortcut({ ...event, metaKey: true }), true);
  assert.equal(isDiscussionSubmitShortcut({ ...event, ctrlKey: true, isComposing: true }), false);
  assert.equal(isDiscussionSubmitShortcut({ ...event, metaKey: true, keyCode: 229 }), false);
  assert.equal(isDiscussionSubmitShortcut({ ...event, metaKey: true }, true), false);
});

test("仅普通讨论空稿收起，恢复正文和附件时展开", () => {
  const props = { collapsedPlaceholder: "聊聊这项任务…" };
  assert.match(capture(props).html, /data-collapsed="true"/);
  assert.doesNotMatch(capture().html, /data-collapsed="true"/);
  assert.doesNotMatch(capture(props, editorState("草稿")).html, /data-collapsed="true"/);
  assert.doesNotMatch(capture({ ...props, initialValue: { body: "", mentions: [], attachments: [{ id: "a", name: "a.md", kind: "file", parentId: null, updatedAt: "" }] } }).html, /data-collapsed="true"/);
});

test("共享编辑器无需 window 即可 SSR，统一附件入口并在有输入时显示键盘说明", () => {
  assert.equal(typeof window, "undefined");
  const { html } = capture();
  assert.match(html, /contentEditable="true" role="textbox"/);
  assert.match(html, /aria-multiline="true"/);
  assert.doesNotMatch(html, /discussion-composer-hint|aria-describedby/);
  const filled = capture({}, editorState("讨论内容")).html;
  assert.match(filled, /Enter ↵ · ⌘\/Ctrl\+Enter 发布/);
  assert.match(filled, /aria-describedby/);
  assert.doesNotMatch(capture({}, editorState("   ")).html, /discussion-composer-hint|aria-describedby/);
  assert.doesNotMatch(capture({ showShortcutHint: false }, editorState("讨论内容")).html, /discussion-composer-hint|aria-describedby/);
  assert.doesNotMatch(html, /可拖入文件或粘贴图片|最多 10 个附件，单个不超过 20 MiB/);
  assert.match(html, /aria-label="添加附件"/);
  assert.doesNotMatch(html, /aria-label="本地上传"|aria-label="从文件列表选择"/);
  assert.ok(filled.indexOf("Enter ↵") < filled.indexOf('class="discussion-composer-submit"'));
});

test("人员菜单的迟到关闭回调不会覆盖已回到编辑器的光标", () => {
  const { tree } = capture();
  let updates = 0;
  let focuses = 0;
  const root = { isConnected: true, ownerDocument: { activeElement: null as unknown }, contains: (element: unknown) => element === root };
  root.ownerDocument.activeElement = root;
  const bridge = elements(tree, element => typeof element.props.onSelectionChange === "function")[0];
  bridge.props.onEditor({ getRootElement: () => root, update: () => { updates++; }, focus: () => { focuses++; } });
  const picker = elements(tree, element => typeof element.props.finalFocus === "function")[0];
  assert.equal(picker.props.finalFocus(), false);
  assert.equal(updates, 0);
  assert.equal(focuses, 0);
  root.ownerDocument.activeElement = {};
  picker.props.finalFocus();
  assert.equal(updates, 1, "离开编辑器时同步恢复选区");
  assert.equal(focuses, 1, "不通过晚到的动画帧重新移动光标");
});

test("讨论 @ 菜单选择全体成员时只插入一个提及，不立即发布", () => {
  const { tree } = capture({ onSubmit: () => assert.fail("选择提及不应发布") });
  const picker = elements(tree, element => element.props.triggerVariant === "mention")[0];
  assert.equal(picker.props.scopeOption?.label, "全体成员");
  assert.equal(picker.props.scopeOption.description, undefined);
  const editor = createEditor({ namespace: "discussion-group-mention", nodes: [MentionNode] });
  elements(tree, element => typeof element.props.onSelectionChange === "function")[0].props.onEditor(editor);
  picker.props.onChange(picker.props.scopeOption.id);
  editor.getEditorState().read(() => {
    assert.equal($getRoot().getTextContent(), "@全体成员 ");
    const mentions = $getRoot().getAllTextNodes().filter($isMentionNode);
    assert.deepEqual(mentions.map(node => node.getPersonId()), [picker.props.scopeOption.id]);
  });
});

test("讨论草稿恢复显式的其他语言全体成员提及", () => {
  const { tree } = capture({ initialValue: { body: "@All members 请确认", mentions: ["__agentdoor_all_task_members__"], attachments: [] } });
  const config = elements(tree, element => element.type === LexicalComposer)[0].props.initialConfig;
  const editor = createEditor({ namespace: "discussion-group-restore", nodes: [MentionNode] });
  editor.update(() => config.editorState(editor), { discrete: true });
  editor.getEditorState().read(() => {
    assert.equal($getRoot().getTextContent(), "@All members 请确认");
    assert.deepEqual($getRoot().getAllTextNodes().filter($isMentionNode).map(node => node.getPersonId()), ["__agentdoor_all_task_members__"]);
  });
});

test("发布 Promise 完成前拒绝重复提交，真实成功后清空会话草稿", async () => {
  let resolve!: () => void;
  const completion = new Promise<void>(done => { resolve = done; });
  const sent: DiscussionDraft[] = [];
  const draftKey = "discussion-submit-once";
  const composer = capture({ draftKey, onSubmit: draft => { sent.push(draft); return completion; } }, editorState("需要确认 ", [{ id: "visible-person-1", name: "周岚" }]));
  composer.submit();
  composer.submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body, "需要确认 @周岚");
  assert.deepEqual(sent[0].mentions, ["visible-person-1"]);
  resolve();
  await setImmediate();
  const reopened = capture({ draftKey });
  assert.equal(elements(reopened.tree, element => element.props.className === "discussion-composer-submit")[0].props.disabled, true);
});

for (const asyncFailure of [false, true]) test(`${asyncFailure ? "异步" : "同步"}发布失败保留正文和提及，重新打开后可以重试`, async () => {
  const draftKey = `discussion-submit-failure-${asyncFailure}`;
  const composer = capture({ draftKey, onSubmit: () => { if (asyncFailure) return Promise.reject(new Error("保存失败")); throw new Error("保存失败"); } }, editorState("请复核 ", [{ id: "person-keep", name: "林洁" }]));
  composer.submit();
  await setImmediate();
  const sent: DiscussionDraft[] = [];
  capture({ draftKey, onSubmit: draft => { sent.push(draft); } }).submit();
  await setImmediate();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body, "请复核 @林洁");
  assert.deepEqual(sent[0].mentions, ["person-keep"]);
});

test("纯附件评论可以发布；取消保留草稿且不发布", async () => {
  const file: TaskFileNode = { id: "file-existing", name: "验收记录.md", kind: "file", parentId: null, updatedAt: "今天", content: "验收结论" };
  const sent: DiscussionDraft[] = [];
  const attachmentOnly = capture({ initialValue: { body: "", mentions: [], attachments: [file] }, onSubmit: draft => { sent.push(draft); } });
  assert.equal(elements(attachmentOnly.tree, element => element.props.className === "discussion-composer-submit")[0].props.disabled, false);
  attachmentOnly.submit();
  await setImmediate();
  assert.deepEqual(sent, [{ body: "", mentions: [], attachments: [file] }]);
  let cancelled = false;
  const draftKey = "discussion-cancel-keeps-draft";
  const cancelledComposer = capture({ draftKey, onCancel: () => { cancelled = true; }, onSubmit: () => { throw new Error("取消不可发布"); } }, editorState("未发布的评论"));
  elements(cancelledComposer.tree, element => element.props.className === "discussion-composer-cancel")[0].props.onClick();
  assert.equal(cancelled, true);
  assert.equal(elements(capture({ draftKey }).tree, element => element.props.className === "discussion-composer-submit")[0].props.disabled, false);
});

test("超大文件在读取与存储前失败，图片预览仅识别受支持的格式", async () => {
  let read = false;
  const oversized = { name: "超大.pdf", size: DISCUSSION_UPLOAD_MAX_BYTES + 1, text: () => { read = true; throw new Error("不应读取"); } } as unknown as File;
  await assert.rejects(prepareDiscussionUpload(oversized), /20\.97 MB/);
  assert.equal(read, false);
  for (const name of ["照片.PNG", "照片.jpeg", "截图.webp", "动画.gif"]) assert.equal(isDiscussionImage({ name }), true);
  assert.equal(isDiscussionImage({ name: "可执行图像.svg", mimeType: "image/svg+xml" }), false);
  assert.equal(isDiscussionImage({ name: "合同.pdf", mimeType: "application/pdf" }), false);
});

test("已挂载编辑器带入标注草稿时同步 Lexical，重复 ID 不追加且发布失败保留合并内容", async () => {
  const draftKey = "discussion-insertion-preserves-main-draft";
  const attachment: TaskFileNode = { id: "insertion-file", name: "标注来源.md", kind: "file", parentId: null, updatedAt: "今天" };
  const state = editorState("原草稿 ", [{ id: "person-existing", name: "林洁" }]);
  capture({ draftKey }, state);
  const insertion = { id: "annotation-insertion-1", draft: { body: "文件标注内容", mentions: ["person-added"], attachments: [attachment] } };
  const sent: DiscussionDraft[] = [];
  const composer = capture({ draftKey, draftInsertion: insertion, onSubmit: draft => { sent.push(draft); throw new Error("保存失败"); } });
  const plugin = elements(composer.tree, element => typeof element.props.onInsert === "function")[0];
  const editor = createEditor({ namespace: "discussion-insertion", nodes: [MentionNode], onError: error => { throw error; } });
  editor.setEditorState(editor.parseEditorState(JSON.stringify(state.toJSON())));
  let focused = 0;
  editor.focus = callback => { focused++; callback?.(); };
  plugin.props.onInsert(editor, insertion);
  plugin.props.onInsert(editor, insertion);
  assert.equal(sent.length, 0, "带入不等于发布");
  assert.equal(focused, 1, "同一个请求只聚焦、带入一次");
  assert.equal(editor.getEditorState().read(() => $getRoot().getTextContent()), "原草稿 @林洁 \n\n文件标注内容");
  const reopened = capture({ draftKey, draftInsertion: insertion, onSubmit: draft => { sent.push(draft); throw new Error("保存失败"); } });
  const config = elements(reopened.tree, element => element.type === LexicalComposer)[0].props.initialConfig;
  assert.equal(typeof config.editorState, "function", "清理带入前的旧序列化状态");
  elements(reopened.tree, element => typeof element.props.onInsert === "function")[0].props.onInsert(editor, insertion);
  assert.equal(focused, 1, "重新挂载主草稿也不重复带入");
  reopened.submit();
  await setImmediate();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], { body: "原草稿 @林洁 \n\n文件标注内容", mentions: ["person-existing", "person-added"], attachments: [attachment] });
  const retry: DiscussionDraft[] = [];
  capture({ draftKey, onSubmit: draft => { retry.push(draft); } }).submit();
  await setImmediate();
  assert.deepEqual(retry, sent, "失败后正文、提及与附件全部保留");
});

test("bottom and inline discussion composers keep editor, attachment names and errors unclipped", () => {
  const readRule = (relativePath: string, selector: string) => {
    const root = postcss.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8"));
    const decls = new Map<string, string>();
    root.walkRules(rule => {
      if (rule.selector.split(",").map(item => item.trim()).includes(selector)) {
        rule.walkDecls(decl => decls.set(decl.prop, decl.value));
      }
    });
    return decls;
  };

  const bottomComposer = readRule("../src/features/tasks/styles/task-discussion-feed.css", ".task-discussion-compose-content > .discussion-composer");
  assert.equal(bottomComposer.get("max-height"), undefined, "底部输入卡片不硬限总高，避免附件和报错挤压编辑区");

  const bottomEditor = readRule("../src/features/tasks/styles/task-discussion-feed.css", ".task-discussion-compose-content > .discussion-composer .discussion-composer-editor");
  assert.equal(bottomEditor.get("min-height"), "56px", "展开态编辑区保底 56px，防止提示语顶部被裁切");
  assert.equal(bottomEditor.get("max-height"), "154px", "纯正文场景仍增高至约 200px 后由编辑区内部滚动");

  const collapsedEditor = readRule("../src/features/tasks/styles/task-discussion-feed.css", ".task-discussion-compose-content > .discussion-composer[data-collapsed] .discussion-composer-editor");
  assert.equal(collapsedEditor.get("min-height"), "0", "收起态编辑区释放最小高度，保持 46px 单行");

  const bottomAttachments = readRule("../src/features/tasks/styles/task-discussion-feed.css", ".task-discussion-compose-content > .discussion-composer .discussion-composer-attachments");
  assert.equal(bottomAttachments.get("overflow-x"), "auto", "底部附件区改为单行横向滚动，避免第二行被截断");
  assert.equal(bottomAttachments.get("overflow-y"), "hidden");

  const inlineComposer = readRule("../src/features/tasks/styles/task-discussion-feed.css", ".task-discussion-inline-reply > .discussion-composer");
  assert.equal(inlineComposer.get("max-height"), undefined, "行内回复框不硬限总高");

  const inlineEditor = readRule("../src/features/tasks/styles/task-discussion-feed.css", ".task-discussion-inline-reply .discussion-composer-editor");
  assert.equal(inlineEditor.get("min-height"), "64px", "行内回复编辑区保底 64px");

  const inlineAttachments = readRule("../src/features/tasks/styles/task-discussion-feed.css", ".task-discussion-inline-reply .discussion-composer-attachments");
  assert.equal(inlineAttachments.get("overflow-x"), "auto", "行内回复附件区单行横向滚动");

  const composerAttachments = readRule("../src/features/tasks/styles/discussion-composer.css", ".discussion-composer-attachments");
  assert.equal(composerAttachments.get("flex-wrap"), "nowrap", "草稿附件保持单行排布");

  const composerCss = readFileSync(new URL("../src/features/tasks/styles/discussion-composer.css", import.meta.url), "utf8");
  assert.match(composerCss, /\.discussion-composer-attachment:not\(:hover,\s*:focus-within,\s*\[data-status="failed"\]\)\s*\.discussion-composer-attachment-remove/, "桌面端移除按钮默认隐藏、悬停或聚焦及失败态展示");
  assert.match(composerCss, /\.discussion-composer-attachment::after\s*\{[^}]*box-shadow:\s*inset 0 0 0 1px/, "内描边覆盖在封面裁切边缘之上，防止暗色白边");
  assert.match(composerCss, /\.discussion-composer-attachment\[data-status="uploading"\]\s*\.discussion-composer-attachment-preview\s*\{[^}]*filter:\s*blur\(2px\)[^}]*scale\(1\.08\)/, "上传中对封面直接模糊并微放大裁切，避免 backdrop-filter 边缘泛白");
  assert.match(composerCss, /\.discussion-composer-attachment-label\s*\{[^}]*overflow-x:\s*auto/, "草稿附件文件名支持原生横滚与悬停自动滚动");
  assert.match(composerCss, /\.discussion-composer-attachments-nav/, "多文件溢出时提供左右滚动导航按钮");

  const errorRule = readRule("../src/features/tasks/styles/discussion-composer.css", ".discussion-composer-error");
  assert.equal(errorRule.get("flex-shrink"), "0", "报错行不被 flex 压缩");

  const splitCss = readFileSync(new URL("../src/features/tasks/styles/task-detail-split.css", import.meta.url), "utf8");
  assert.doesNotMatch(splitCss, /\.task-discussion-compose\s*>\s*\.discussion-composer/, "清理已失效的旧版直属子选择器规则");
});
