import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fitFilePreviewToViewport } from "../src/features/tasks/files/lib/useFilePreviewShell.ts";

test("分屏放大平移后预览跟随可见区域，复原及退出后解除尺寸和监听", () => {
  const viewport = Object.assign(new EventTarget(), { width: 650, height: 420, offsetLeft: 50, offsetTop: 20 });
  const view = Object.assign(new EventTarget(), { visualViewport: viewport, innerWidth: 1280, innerHeight: 800 });
  const style = { inset: "", width: "", height: "" };
  const dispose = fitFilePreviewToViewport({ ownerDocument: { defaultView: view }, style } as unknown as HTMLDivElement);
  assert.deepEqual(style, { inset: "20px auto auto 50px", width: "650px", height: "420px" });
  viewport.offsetLeft = 74;
  viewport.dispatchEvent(new Event("scroll"));
  assert.equal(style.inset, "20px auto auto 74px");
  viewport.width = 1280;
  viewport.height = 800;
  viewport.dispatchEvent(new Event("resize"));
  assert.deepEqual(style, { inset: "", width: "", height: "" });
  dispose?.();
  viewport.width = 400;
  view.dispatchEvent(new Event("resize"));
  viewport.dispatchEvent(new Event("scroll"));
  viewport.dispatchEvent(new Event("resize"));
  assert.equal(style.width, "");
});

test("窄屏任务属性独立分层，状态按钮不会越过吸顶标题", () => {
  const css = readFileSync(new URL("../src/features/tasks/styles/task-detail-properties.css", import.meta.url), "utf8");
  assert.match(css, /\.task-detail-property-sidebar\s*\{[^}]*isolation:\s*isolate/);
});
