import { useGlobalUi } from "@/shared/i18n/global-ui";
import { detailEn, detailZh, useDetailCopy } from "@/shared/i18n/detail-messages";
import { AutoFocusPlugin } from "@lexical/react/LexicalAutoFocusPlugin";
import { LexicalComposer, type InitialConfigType } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import { $createLineBreakNode, $createParagraphNode, $createTextNode, $getNodeByKey, $getRoot, $getSelection, $isRangeSelection, $isTextNode, $parseSerializedNode, $setSelection, BEFORE_INPUT_COMMAND, CLEAR_HISTORY_COMMAND, COMMAND_PRIORITY_HIGH, INPUT_COMMAND, KEY_DOWN_COMMAND, PASTE_COMMAND, type EditorState, type LexicalEditor, type RangeSelection, type SerializedEditorState } from "lexical";
import { FolderOpen, LoaderCircle, Paperclip, RotateCcw, Send, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { useFocusVisible } from "react-aria/useFocusVisible";
import type { TaskFileNode } from "@/shared/model/task-model";
import { ALL_TASK_MEMBERS_MENTION_ID, getTaskFiles, type DiscussionDraft } from "@/features/tasks/lib/task-collaboration";
import { DISCUSSION_UPLOAD_MAX_FILES, isDiscussionImage, prepareDiscussionUpload } from "@/features/tasks/files/lib/discussion-uploads";
import { TASK_FILE_UPLOAD_ACCEPT, validateTaskFileUploads } from "@/features/tasks/files/lib/task-file-capabilities";
import { usePersonOptions } from "@/shared/ui/PersonDirectory";
import { PersonPicker, type PersonOption } from "@/features/members/components/PersonPicker";
import { Button } from "@/shared/ui/button";
import { FileCard, resolveFileCardFormat } from "@/shared/ui/file-card-collections";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { TaskFileThumbnail } from "@/features/tasks/files/components/TaskFileThumbnail";
import { DiscussionFileMenu } from "@/features/tasks/discussion/components/DiscussionFileMenu";
import { $createMentionNode, $isMentionNode, MentionNode } from "@/features/tasks/discussion/components/mention-node";
import { mergeDiscussionDraft, type DiscussionDraftInsertion } from "@/features/tasks/discussion/lib/discussion-draft-insertion";
import type { DiscussionReferenceTask } from "@/features/tasks/discussion/lib/discussion-task-reference";
import { DiscussionTaskReferenceMenu } from "@/features/tasks/discussion/components/DiscussionTaskReferenceMenu";
import { $restoreDiscussionTaskReferences, DiscussionTaskReferenceNode, DiscussionTaskReferenceTasks } from "@/features/tasks/discussion/components/DiscussionTaskReferenceNode";

export type DiscussionComposerProps = {
  /** Optional ultra-light header strip rendered inside the top of the composer frame. */
  header?: ReactNode;
  /** Extra controls at the end of the tool row, after @ and attachments. */
  toolsAddon?: ReactNode;
  actionLabel?: string;
  autoFocus?: boolean;
  compact?: boolean;
  allowQuote?: boolean;
  showShortcutHint?: boolean;
  onCancel?: () => void;
  onSubmit: (draft: DiscussionDraft) => void | Promise<void>;
  onPreviewAttachment?: (file: TaskFileNode, trigger: HTMLElement) => void;
  people: string[];
  referenceTasks?: DiscussionReferenceTask[];
  files: TaskFileNode[];
  placeholder?: string;
  draftKey?: string;
  initialValue?: DiscussionDraft;
  draftInsertion?: DiscussionDraftInsertion;
  disabled?: boolean;
};

type DraftAttachment = { id: string; name: string; status: "uploading" | "ready" | "failed"; node?: TaskFileNode; file?: File; error?: string };
type ComposerSession = { draft: DiscussionDraft; editorState?: SerializedEditorState; attachments: DraftAttachment[]; appliedInsertionIds: string[]; unrenderedMentions: string[] };
// Session memory preserves both Lexical mention identities and unsubmitted File objects.
const draftSessions = new Map<string, ComposerSession>();
const draftSessionListeners = new Map<string, Set<(session: ComposerSession) => void>>();
const emptyDraft = (): DiscussionDraft => ({ body: "", mentions: [], attachments: [] });

function createSession(initialValue?: DiscussionDraft): ComposerSession {
  const draft = initialValue ?? emptyDraft();
  return { draft, attachments: draft.attachments.map(node => ({ id: node.id, name: node.name, node, status: "ready" })), appliedInsertionIds: [], unrenderedMentions: [] };
}

const DRAFT_INSERTION_TAG = "taskdoor-discussion-draft-insertion";

function DraftInsertionPlugin({ insertion, blocked, onInsert }: { insertion?: DiscussionDraftInsertion; blocked: boolean; onInsert: (editor: LexicalEditor, insertion: DiscussionDraftInsertion) => void }) {
  const [editor] = useLexicalComposerContext();
  const insertRef = useRef(onInsert);
  insertRef.current = onInsert;
  useEffect(() => {
    if (insertion && !blocked) insertRef.current(editor, insertion);
  }, [editor, insertion?.id, blocked]);
  return null;
}

function $readEditorDraft(): Pick<DiscussionDraft, "body" | "mentions"> {
  return { body: $getRoot().getTextContent(), mentions: [...new Set($getRoot().getAllTextNodes().filter($isMentionNode).map(node => node.getPersonId()))] };
}

function $initializeDraft(draft: DiscussionDraft, members: PersonOption[]) {
  const paragraph = $createParagraphNode();
  const groupMentions = draft.mentions.includes(ALL_TASK_MEMBERS_MENTION_ID)
    ? [detailZh.mentionAllTaskMembers, detailEn.mentionAllTaskMembers].map(name => ({ id: ALL_TASK_MEMBERS_MENTION_ID, name }))
    : [];
  const mentionedPeople = [...groupMentions, ...members.filter(person => draft.mentions.includes(person.id))].sort((a, b) => b.name.length - a.name.length);
  // Rehydrate only explicit mention IDs supplied by an existing draft.
  for (const [lineIndex, line] of draft.body.split("\n").entries()) {
    if (lineIndex) paragraph.append($createLineBreakNode());
    let remaining = line;
    while (remaining) {
      const match = mentionedPeople.map(person => ({ person, index: remaining.indexOf(`@${person.name}`) })).filter(item => item.index >= 0).sort((a, b) => a.index - b.index)[0];
      if (!match) { paragraph.append($createTextNode(remaining)); break; }
      if (match.index) paragraph.append($createTextNode(remaining.slice(0, match.index)));
      paragraph.append($createMentionNode(match.person.id, match.person.name));
      remaining = remaining.slice(match.index + match.person.name.length + 1);
    }
  }
  $getRoot().clear().append(paragraph);
}

function $restoreSelection(selection: RangeSelection | null): RangeSelection {
  if (selection && $getNodeByKey(selection.anchor.key) && $getNodeByKey(selection.focus.key)) {
    const next = selection.clone();
    $setSelection(next);
    return next;
  }
  return $getRoot().selectEnd();
}

export function isDiscussionSubmitShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "isComposing" | "keyCode">, composing = false): boolean {
  return event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.isComposing && event.keyCode !== 229 && !composing;
}

type EditorBridgeProps = { disabled: boolean; onEditor: (editor: LexicalEditor | null) => void; onSelectionChange: (selection: RangeSelection) => void; onSubmit: () => void; onUpload: (files: File[]) => void; onTypedMention: () => void };
function EditorBridge(props: EditorBridgeProps) {
  const [editor] = useLexicalComposerContext();
  const callbacks = useRef(props);
  callbacks.current = props;
  useEffect(() => { editor.setEditable(!props.disabled); }, [editor, props.disabled]);
  useEffect(() => {
    callbacks.current.onEditor(editor);
    const typedMention = (event: InputEvent) => {
      if (!callbacks.current.disabled && !event.isComposing && event.inputType === "insertText" && event.data === "@") queueMicrotask(() => callbacks.current.onTypedMention());
      return false;
    };
    const unregister = [
      editor.registerUpdateListener(({ editorState }) => editorState.read(() => {
        const selection = $getSelection();
        if ($isRangeSelection(selection)) callbacks.current.onSelectionChange(selection.clone());
      })),
      editor.registerCommand(BEFORE_INPUT_COMMAND, typedMention, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(INPUT_COMMAND, typedMention, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(KEY_DOWN_COMMAND, event => {
        if (!isDiscussionSubmitShortcut(event, editor.isComposing())) return false;
        event.preventDefault();
        if (!callbacks.current.disabled) callbacks.current.onSubmit();
        return true;
      }, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(PASTE_COMMAND, event => {
        const clipboard = "clipboardData" in event ? event.clipboardData : null;
        const files = Array.from(clipboard?.files ?? []);
        if (!files.length) return false;
        event.preventDefault();
        if (!callbacks.current.disabled) callbacks.current.onUpload(files);
        return true;
      }, COMMAND_PRIORITY_HIGH),
    ];
    return () => { unregister.forEach(remove => remove()); callbacks.current.onEditor(null); };
  }, [editor]);
  return null;
}

function AttachmentThumbnail({ attachment, actions }: { attachment: DraftAttachment; actions: ReactNode }) {
  const node = attachment.node;
  const thumbnailFile: TaskFileNode = node ?? { id: attachment.id, kind: "file", name: attachment.name, mimeType: attachment.file?.type, parentId: null, updatedAt: "", version: 1 };
  const format = attachment.name.match(/\.([^.]+)$/)?.[1] || node?.format || "file";
  return <FileCard actions={actions} formatFile={resolveFileCardFormat(format, node?.mimeType ?? attachment.file?.type)} formatLabel={format} preview={<TaskFileThumbnail className="discussion-composer-attachment-preview" file={thumbnailFile} originalBlob={attachment.file} />} size="compact" />;
}

export function DiscussionComposer(props: DiscussionComposerProps) {
  return <ComposerSessionView key={props.draftKey ?? "unkeyed-discussion"} {...props} />;
}

function ComposerSessionView({ header, actionLabel = "发布", autoFocus = false, compact = false, allowQuote = true, showShortcutHint = true, onCancel, onSubmit, onPreviewAttachment, people, referenceTasks, files, placeholder = "写下评论，使用 @ 提及协作者…", draftKey, initialValue, draftInsertion, disabled = false, toolsAddon }: DiscussionComposerProps) {
  const { isFocusVisible: keyboardFocus } = useFocusVisible({ isTextInput: true });
  const ui = useGlobalUi();
  const d = useDetailCopy();
  const members = usePersonOptions(people);
  const allTaskMembersOption = { id: ALL_TASK_MEMBERS_MENTION_ID, label: d("mentionAllTaskMembers") };
  const [session, setSession] = useState<ComposerSession>(() => (draftKey && draftSessions.get(draftKey)) || createSession(initialValue));
  const sessionRef = useRef(session);
  const mountedRef = useRef(true);
  const editorRef = useRef<LexicalEditor | null>(null);
  const selectionRef = useRef<RangeSelection | null>(null);
  const pickerOpenRef = useRef(false);
  const returnFocusRef = useRef(true);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const filePickerTriggerRef = useRef<HTMLButtonElement>(null);
  const attachmentSelectedRef = useRef(false);
  const submittingRef = useRef(false);
  const composingRef = useRef(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const hintId = useId();
  const unavailable = disabled || submitting;

  const updateSession = (update: (current: ComposerSession) => ComposerSession) => {
    const next = update((draftKey && draftSessions.get(draftKey)) || sessionRef.current);
    next.draft = { ...next.draft, attachments: next.attachments.flatMap(item => item.status === "ready" && item.node ? [item.node] : []) };
    sessionRef.current = next;
    if (draftKey) {
      if (next.draft.body || next.draft.quote || next.attachments.length || next.appliedInsertionIds.length) draftSessions.set(draftKey, next);
      else draftSessions.delete(draftKey);
      draftSessionListeners.get(draftKey)?.forEach(listener => listener(next));
    }
    if (mountedRef.current) setSession(next);
  };

  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  useEffect(() => {
    if (!draftKey) return;
    const listener = (next: ComposerSession) => { sessionRef.current = next; setSession(next); };
    const listeners = draftSessionListeners.get(draftKey) ?? new Set();
    listeners.add(listener);
    draftSessionListeners.set(draftKey, listeners);
    return () => { listeners.delete(listener); if (!listeners.size) draftSessionListeners.delete(draftKey); };
  }, [draftKey]);
  const initialQuoteId = useRef(initialValue?.quote?.messageId);
  useEffect(() => {
    if (initialQuoteId.current === initialValue?.quote?.messageId) return;
    initialQuoteId.current = initialValue?.quote?.messageId;
    updateSession(current => ({ ...current, draft: { ...current.draft, quote: initialValue?.quote } }));
  }, [initialValue?.quote]);

  const rememberSelection = () => {
    if (pickerOpenRef.current) return;
    editorRef.current?.getEditorState().read(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) selectionRef.current = selection.clone();
    });
  };
  const restoreEditorFocus = () => {
    const editor = editorRef.current;
    const root = editor?.getRootElement();
    if (!returnFocusRef.current || !editor || !root?.isConnected) return false;
    // A late popup callback must never move a caret that the user has already moved.
    if (root.contains(root.ownerDocument.activeElement)) return false;
    editor.update(() => { $restoreSelection(selectionRef.current); }, { discrete: true });
    editor.focus(() => root.focus({ preventScroll: true }));
    return false;
  };
  const onTypedMention = () => {
    const editor = editorRef.current;
    if (!editor || pickerOpenRef.current || composingRef.current || unavailable) return;
    editor.update(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection) || !selection.isCollapsed() || selection.anchor.type !== "text") return;
      const node = selection.anchor.getNode();
      if (!$isTextNode(node) || $isMentionNode(node) || node.getTextContent()[selection.anchor.offset - 1] !== "@") return;
      const mentionRange = selection.clone();
      mentionRange.anchor.offset -= 1;
      selectionRef.current = mentionRange;
      pickerOpenRef.current = true;
      returnFocusRef.current = true;
      setPickerOpen(true);
    });
  };
  const choosePerson = (personId: string) => {
    if (unavailable) return;
    const name = personId === allTaskMembersOption.id ? allTaskMembersOption.label : members.find(member => member.id === personId)?.name;
    if (!name) return;
    editorRef.current?.update(() => {
      const selection = $restoreSelection(selectionRef.current);
      const spacer = $createTextNode(" ");
      selection.insertNodes([$createMentionNode(personId, name), spacer]);
      selectionRef.current = spacer.selectEnd().clone();
    }, { discrete: true });
  };
  const onEditorChange = (editorState: EditorState, _editor?: LexicalEditor, tags?: Set<string>) => {
    if (tags?.has(DRAFT_INSERTION_TAG)) return;
    const value = editorState.read($readEditorDraft);
    updateSession(current => ({ ...current, editorState: editorState.toJSON(), draft: { ...current.draft, ...value, mentions: [...new Set([...value.mentions, ...current.unrenderedMentions])] } }));
    if (error) setError("");
  };
  const insertDraft = (editor: LexicalEditor, insertion: DiscussionDraftInsertion) => {
    const current = (draftKey && draftSessions.get(draftKey)) || sessionRef.current;
    if (current.appliedInsertionIds.includes(insertion.id)) return;
    const value = editor.getEditorState().read($readEditorDraft);
    const merged = mergeDiscussionDraft({ ...current.draft, ...value, mentions: [...new Set([...current.draft.mentions, ...value.mentions, ...current.unrenderedMentions])] }, insertion.draft);
    let unrenderedMentions: string[] = [];
    editor.update(() => {
      $initializeDraft(merged, members);
      $restoreDiscussionTaskReferences();
      $getRoot().selectEnd();
      const represented = new Set($readEditorDraft().mentions);
      unrenderedMentions = merged.mentions.filter(id => !represented.has(id));
    }, { discrete: true, tag: DRAFT_INSERTION_TAG });
    const attachmentIds = new Set(current.attachments.map(item => item.node?.id ?? item.id));
    const additions: DraftAttachment[] = merged.attachments.filter(node => !attachmentIds.has(node.id)).map(node => ({ id: node.id, name: node.name, node, status: "ready" }));
    updateSession(latest => ({ ...latest, draft: merged, editorState: undefined, attachments: [...latest.attachments, ...additions], appliedInsertionIds: [...latest.appliedInsertionIds, insertion.id], unrenderedMentions }));
    selectionRef.current = null;
    pickerOpenRef.current = false;
    setPickerOpen(false);
    setError("");
    editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    editor.focus(() => editor.getRootElement()?.focus({ preventScroll: true }));
  };

  const uploadAttachment = async (entry: DraftAttachment) => {
    if (!entry.file) return;
    updateSession(current => ({ ...current, attachments: current.attachments.map(item => item.id === entry.id ? { ...item, status: "uploading", error: undefined } : item) }));
    try {
      const node = await prepareDiscussionUpload(entry.file);
      const latest = draftKey ? draftSessions.get(draftKey) : sessionRef.current;
      if (!latest?.attachments.some(item => item.id === entry.id)) return;
      updateSession(current => ({ ...current, attachments: current.attachments.map(item => item.id === entry.id ? { ...item, status: "ready", node, error: undefined } : item) }));
    } catch (caught) {
      const latest = draftKey ? draftSessions.get(draftKey) : sessionRef.current;
      if (!latest?.attachments.some(item => item.id === entry.id)) return;
      updateSession(current => ({ ...current, attachments: current.attachments.map(item => item.id === entry.id ? { ...item, status: "failed", error: caught instanceof Error ? caught.message : d('attachmentSaveFailed') } : item) }));
    }
  };
  const addUploads = (incoming: File[]) => {
    if (disabled || submittingRef.current || !incoming.length) return;
    const available = DISCUSSION_UPLOAD_MAX_FILES - sessionRef.current.attachments.length;
    if (incoming.length > available) { setError(ui("每条评论最多添加 {0} 个附件，请减少选择后重试。", {0: DISCUSSION_UPLOAD_MAX_FILES})); return; }
    try { validateTaskFileUploads(incoming); }
    catch (failure) { setError(failure instanceof Error ? failure.message : d('attachmentSaveFailed')); return; }
    const entries: DraftAttachment[] = incoming.map(file => ({ id: `draft-upload-${globalThis.crypto.randomUUID()}`, name: file.name, file, status: "uploading" }));
    setError("");
    updateSession(current => ({ ...current, attachments: [...current.attachments, ...entries] }));
    entries.forEach(entry => { void uploadAttachment(entry); });
  };
  const removeAttachment = (id: string) => updateSession(current => ({ ...current, attachments: current.attachments.filter(item => item.id !== id) }));
  const chooseExistingFile = (node: TaskFileNode) => {
    if (unavailable) return;
    const existing = sessionRef.current.attachments.find(item => item.node?.id === node.id);
    if (existing) return;
    if (sessionRef.current.attachments.length >= DISCUSSION_UPLOAD_MAX_FILES) { setError(ui("每条评论最多添加 {0} 个附件。", {0: DISCUSSION_UPLOAD_MAX_FILES})); return; }
    updateSession(current => ({ ...current, attachments: [...current.attachments, { id: node.id, name: node.name, node, status: "ready" }] }));
    attachmentSelectedRef.current = true;
    setError("");
  };
  const submit = async () => {
    const editor = editorRef.current;
    if (disabled || submittingRef.current || composingRef.current || editor?.isComposing()) return;
    const current = sessionRef.current;
    const value = editor?.getEditorState().read($readEditorDraft);
    const draft = { ...current.draft, ...value, mentions: [...new Set([...(value?.mentions ?? current.draft.mentions), ...current.unrenderedMentions])], attachments: [...current.draft.attachments] };
    if (!draft.body.trim() && !draft.attachments.length) return;
    if (current.attachments.some(item => item.status !== "ready")) { setError(d('waitAttachments')); return; }
    submittingRef.current = true;
    editor?.setEditable(false);
    setSubmitting(true);
    setError("");
    try {
      await onSubmit({ ...draft, body: draft.body.trim(), mentions: [...draft.mentions], ...(allowQuote ? {} : { quote: undefined }) });
      updateSession(latest => ({ ...createSession(), appliedInsertionIds: latest.appliedInsertionIds }));
      selectionRef.current = null;
      editor?.update(() => { $getRoot().clear().append($createParagraphNode()); });
      editor?.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    } catch (caught) {
      if (mountedRef.current) setError(caught instanceof Error ? caught.message : "评论发布失败，草稿已保留，请重试。");
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) { setSubmitting(false); editor?.setEditable(!disabled); }
    }
  };

  const [initialConfig] = useState<InitialConfigType>(() => ({
    namespace: "AgentDoorDiscussion",
    nodes: [MentionNode, DiscussionTaskReferenceNode],
    theme: { paragraph: "discussion-composer-paragraph", mention: "discussion-composer-mention" },
    editable: !disabled,
    editorState: () => {
      if (session.editorState) {
        const savedRoot = session.editorState.root;
        $getRoot().updateFromJSON(savedRoot).append(...savedRoot.children.map($parseSerializedNode));
      } else $initializeDraft(session.draft, members);
      $restoreDiscussionTaskReferences();
    },
    onError: error => { throw error; },
  }));
  const canSubmit = !unavailable && Boolean(session.draft.body.trim() || session.draft.attachments.length) && session.attachments.every(item => item.status === "ready");
  const shortcutHintVisible = showShortcutHint && Boolean(session.draft.body.trim());
  const hasFileDrag = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files");

  return <div aria-busy={submitting || undefined} data-keyboard-focus={keyboardFocus || undefined} className={`discussion-composer${compact ? " compact" : ""}${dragging ? " is-dragging" : ""}`} ref={composerRef} onPointerDownCapture={rememberSelection} onCompositionStart={() => { composingRef.current = true; }} onCompositionEnd={() => { composingRef.current = false; }} onDragEnter={event => { if (!hasFileDrag(event) || unavailable) return; event.preventDefault(); dragDepth.current++; setDragging(true); }} onDragOver={event => { if (hasFileDrag(event)) { event.preventDefault(); event.dataTransfer.dropEffect = unavailable ? "none" : "copy"; } }} onDragLeave={event => { if (!hasFileDrag(event)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }} onDrop={event => { if (!hasFileDrag(event)) return; event.preventDefault(); dragDepth.current = 0; setDragging(false); addUploads(Array.from(event.dataTransfer.files)); }}>
    {header}
    {allowQuote && session.draft.quote && <div className="discussion-composer-quote"><span><strong>{d('quote')}{session.draft.quote.author}</strong><span>{session.draft.quote.text}</span></span><button aria-label={ui("移除引用")} disabled={unavailable} onClick={() => updateSession(current => ({ ...current, draft: { ...current.draft, quote: undefined } }))} type="button"><X aria-hidden="true" size={14} /></button></div>}
    <LexicalComposer initialConfig={initialConfig}>
      <div className="discussion-composer-editor">
        <DiscussionTaskReferenceTasks value={referenceTasks}>
          <PlainTextPlugin contentEditable={<ContentEditable aria-describedby={shortcutHintVisible ? hintId : undefined} aria-label={placeholder} aria-multiline="true" className="discussion-composer-input" spellCheck />} ErrorBoundary={LexicalErrorBoundary} placeholder={<div className="discussion-composer-placeholder">{placeholder}</div>} />
        </DiscussionTaskReferenceTasks>
      </div>
      <HistoryPlugin />
      <OnChangePlugin ignoreSelectionChange onChange={onEditorChange} />
      {referenceTasks?.length ? <DiscussionTaskReferenceMenu anchor={composerRef} tasks={referenceTasks} /> : null}
      <DraftInsertionPlugin blocked={unavailable} insertion={draftInsertion} onInsert={insertDraft} />
      <EditorBridge disabled={unavailable} onEditor={editor => { editorRef.current = editor; }} onSelectionChange={selection => { if (!pickerOpenRef.current) selectionRef.current = selection; }} onSubmit={() => { void submit(); }} onTypedMention={onTypedMention} onUpload={addUploads} />
      {autoFocus && <AutoFocusPlugin />}
    </LexicalComposer>
    {/* File Card Collections by urmauur, shared by every discussion composer. */}
    {session.attachments.length > 0 && <ul aria-label={d('draftAttachments')} className="discussion-composer-attachments">{session.attachments.map(attachment => {
      const image = attachment.status === "ready" && isDiscussionImage(attachment.node ?? { name: attachment.name, mimeType: attachment.file?.type });
      return <li className="discussion-composer-attachment" data-kind={image ? "image" : "file"} data-status={attachment.status} key={attachment.id} title={attachment.name}>
        <AttachmentThumbnail attachment={attachment} actions={<>
          {attachment.status === "uploading" && <><LoaderCircle aria-hidden="true" className="discussion-composer-spinner" size={12} /><span className="sr-only" role="status">{d('addingAttachment')}</span></>}
          {attachment.status === "failed" && <Button aria-label={ui("重试添加 {0}", {0: attachment.name})} className="discussion-composer-attachment-retry" disabled={unavailable || !attachment.file} onClick={() => { void uploadAttachment(attachment); }} size="icon-xs" title={ui("重试")} type="button" variant="ghost"><RotateCcw aria-hidden="true" size={12} /></Button>}
          <Button aria-label={ui("移除附件 {0}", {0: attachment.name})} className="discussion-composer-attachment-remove" disabled={unavailable} onClick={() => removeAttachment(attachment.id)} size="icon-xs" title={d('removeAttachment')} type="button" variant="ghost"><X aria-hidden="true" size={12} /></Button>
        </>} />
        <span className="discussion-composer-attachment-copy">{attachment.status === "ready" && attachment.node ? <button aria-label={ui("查看附件 {0}", {0: attachment.name})} className="discussion-composer-attachment-name" disabled={!onPreviewAttachment} onClick={event => onPreviewAttachment?.(attachment.node!, event.currentTarget)} type="button">{attachment.name}</button> : <strong>{attachment.name}</strong>}{attachment.status === "failed" && <small role="alert">{ui(attachment.error ?? "")}</small>}</span>
      </li>;
    })}</ul>}
    <footer className="discussion-composer-footer">
      <div className="discussion-composer-tools">
        <PersonPicker ariaLabel={d('mention')} className="discussion-composer-person-trigger" disabled={unavailable} finalFocus={restoreEditorFocus} members={members} menuLabel={d('mention')} onChange={choosePerson} onOpenChange={(open, details) => { if (open) rememberSelection(); returnFocusRef.current = details?.reason !== "outside-press" && details?.reason !== "focus-out"; pickerOpenRef.current = open; setPickerOpen(open); }} open={pickerOpen} popupAnchor={composerRef} scopeOption={allTaskMembersOption} triggerVariant="mention" value="" />
        <DropdownMenu onOpenChange={open => { if (open) attachmentSelectedRef.current = false; }}>
          <DropdownMenuTrigger aria-label={d('addAttachment')} className="discussion-composer-attachment-source" disabled={unavailable} ref={filePickerTriggerRef} title={d('addAttachment')} type="button"><Paperclip aria-hidden="true" size={16} /><span>{d('attachments')}</span></DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="discussion-composer-attachment-menu" finalFocus={() => { if (attachmentSelectedRef.current) { attachmentSelectedRef.current = false; returnFocusRef.current = true; return restoreEditorFocus(); } return filePickerTriggerRef.current; }} side="top">
            <DropdownMenuGroup className="flex flex-col gap-1">
              <DropdownMenuItem onClick={() => uploadInputRef.current?.click()}><Paperclip aria-hidden="true" size={16} />{ui("上传本地文件")}</DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="px-3 py-2"><FolderOpen aria-hidden="true" size={16} />{ui("从文件列表选择")}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent aria-label={d('selectTaskFiles')} className="discussion-composer-file-menu"><DiscussionFileMenu files={getTaskFiles(files)} onSelect={chooseExistingFile} selectedIds={new Set(session.attachments.flatMap(item => item.node ? [item.node.id] : []))} /></DropdownMenuSubContent>
              </DropdownMenuSub>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {toolsAddon}
      </div>
      <span className="discussion-composer-actions">{shortcutHintVisible && <span className="discussion-composer-hint" id={hintId}>Enter ↵ · ⌘/Ctrl+Enter {actionLabel}</span>}{onCancel && <button className="discussion-composer-cancel" disabled={unavailable} onClick={onCancel} type="button">{d('cancel')}</button>}<button aria-label={actionLabel} className="discussion-composer-submit" disabled={!canSubmit} onClick={() => { void submit(); }} type="button"><span>{submitting ? d('posting') : actionLabel}</span>{submitting ? <LoaderCircle aria-hidden="true" className="discussion-composer-spinner" size={14} /> : <Send aria-hidden="true" size={14} />}</button></span>
    </footer>
    <input accept={TASK_FILE_UPLOAD_ACCEPT} aria-label={d('uploadSelection')} hidden multiple onChange={event => { addUploads(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} ref={uploadInputRef} type="file" />
    {error && <p className="discussion-composer-error" role="alert">{ui(error)}</p>}
  </div>;
}
