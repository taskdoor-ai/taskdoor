import assert from "node:assert/strict";
import test from "node:test";
import type { TaskFileNode } from "../src/shared/model/task-model.ts";
import { hasTaskFileVisualCover, hasVideoFramePicture, taskFileThumbnailKey, taskVideoCoverTimes } from "../src/features/tasks/files/lib/task-file-cover.ts";
import { TaskFileThumbnailCache } from "../src/features/tasks/files/lib/task-file-thumbnail-cache.ts";
import { cacheTaskPresentationPreview, readCachedTaskPresentationPreview, subscribeTaskPresentationPreview } from "../src/features/tasks/files/lib/task-presentation-preview-cache.ts";
import { renderTaskFileCover } from "../src/features/tasks/files/lib/render-task-file-cover.ts";
import { formatTaskMediaDuration, probeTaskMediaDuration, TaskMediaDurationCache, taskMediaDurationCache } from "../src/features/tasks/files/lib/task-media-duration.ts";

const file: TaskFileNode = { id: "cover", kind: "file", name: "总览.mp4", parentId: null, updatedAt: "", version: 1, blobId: "blob-cover-original" };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test("cover cache follows original bytes and exact version, never filename or latest file id", () => {
  const key = taskFileThumbnailKey(file);
  assert.equal(taskFileThumbnailKey({ ...file, id: "another-reference", name: "改名.mp4" }), key);
  assert.notEqual(taskFileThumbnailKey({ ...file, version: 2 }), key);
  assert.notEqual(taskFileThumbnailKey({ ...file, blobId: "new-original" }), key);
  const image: TaskFileNode = { ...file, name: "image.png", blobId: undefined, previewData: { kind: "image", alt: "", src: "data:image/png;base64,b2xk" } };
  assert.notEqual(taskFileThumbnailKey(image), taskFileThumbnailKey({ ...image, previewData: { kind: "image", alt: "", src: "data:image/png;base64,bmV3" } }));
  const draft = { ...file, blobId: undefined };
  assert.notEqual(taskFileThumbnailKey(draft, new Blob(["first"])), taskFileThumbnailKey(draft, new Blob(["second"])));
  assert.equal(taskFileThumbnailKey(file, new Blob(["same stored original"])), key);
});

test("visual sources cover image/video/PDF/PPT or an existing real image preview; audio and plain sources keep glyphs", () => {
  for (const name of ["image.png", "video.mp4", "doc.pdf", "slides.pptx"]) assert.equal(hasTaskFileVisualCover({ ...file, name }), true);
  for (const name of ["audio.mp3", "config.json", "config.xml", "readme.md", "web.html", "notes.txt"]) assert.equal(hasTaskFileVisualCover({ ...file, name }), false);
  assert.equal(hasTaskFileVisualCover({ ...file, name: "readme.md", previewData: { kind: "image", alt: "", src: "data:image/png;base64,Y292ZXI=" } }), true);
});

test("video samples remain inside duration and distinguish a picture from a black/transparent frame", () => {
  for (const duration of [0.01, 0.2, 0.7, 2, 13.2]) {
    const times = taskVideoCoverTimes(duration);
    assert.ok(times.every(time => time >= 0 && time < duration));
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
  }
  assert.deepEqual(taskVideoCoverTimes(Infinity), [0]);
  assert.equal(hasVideoFramePicture(new Uint8ClampedArray(64)), false);
  const black = new Uint8ClampedArray(64); for (let index = 3; index < black.length; index += 4) black[index] = 255;
  assert.equal(hasVideoFramePicture(black), false);
  assert.equal(hasVideoFramePicture(new Uint8ClampedArray(64).fill(240)), false);
  const darkPicture = black.slice(); darkPicture[0] = darkPicture[1] = darkPicture[2] = 40;
  assert.equal(hasVideoFramePicture(darkPicture), true);
});

test("blank white, cream, solid color and near-solid noise are skipped; text and dark subjects survive", () => {
  const frame = (rgb: number[], variation = 0) => {
    const data = new Uint8ClampedArray(4 * 400);
    for (let i = 0; i < 400; i++) { data.set(rgb.map(v => v + (i % 3 - 1) * variation), i * 4); data[i * 4 + 3] = 255; }
    return data;
  };
  for (const color of [[0, 0, 0], [255, 255, 255], [245, 240, 230], [0, 120, 220]]) {
    assert.equal(hasVideoFramePicture(frame(color)), false);
    assert.equal(hasVideoFramePicture(frame(color, 2)), false);
  }
  const text = frame([250, 250, 245]);
  for (let i = 0; i < 20; i++) text.set([35, 35, 35, 255], i * 4);
  assert.equal(hasVideoFramePicture(text), true);
  const subject = frame([3, 3, 3]);
  for (let i = 0; i < 80; i++) subject.set([65, 45, 35, 255], i * 4);
  assert.equal(hasVideoFramePicture(subject), true);
  const colors = frame([180, 30, 30]);
  for (let i = 0; i < 200; i++) colors.set([30, 180, 30, 255], i * 4);
  assert.equal(hasVideoFramePicture(colors), true);
  assert.ok(taskVideoCoverTimes(20).some(time => time > 15), "try frames beyond a long blank intro");
  const oldKey = JSON.stringify([file.blobId, 1, "video", ""]);
  assert.notEqual(taskFileThumbnailKey(file), oldKey, "old blank covers must not be reused");
});

test("simultaneous references share one cover job and release only after the final subscriber leaves", async () => {
  const cache = new TaskFileThumbnailCache();
  let jobs = 0;
  let aborted = false;
  const load = (signal: AbortSignal) => new Promise<Blob | null>((_resolve, reject) => {
    jobs++;
    signal.addEventListener("abort", () => { aborted = true; reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });
  const first = cache.acquire("shared", load), second = cache.acquire("shared", load);
  const failure = assert.rejects(first.promise, error => error instanceof DOMException && error.name === "AbortError");
  await tick();
  assert.equal(jobs, 1);
  assert.equal(first.promise, second.promise);
  first.release(); assert.equal(aborted, false);
  second.release(); assert.equal(aborted, true);
  await failure;
});

test("offscreen work is queued with at most two decoders and finished covers are reused", async () => {
  const cache = new TaskFileThumbnailCache();
  const finishes: Array<() => void> = [];
  let jobs = 0, active = 0, maximum = 0;
  const load = async () => { jobs++; active++; maximum = Math.max(maximum, active); await new Promise<void>(resolve => finishes.push(resolve)); active--; return new Blob(["cover"]); };
  const first = cache.acquire("a", load), second = cache.acquire("b", load), third = cache.acquire("c", load);
  await tick(); assert.equal(jobs, 2);
  finishes.shift()!(); await first.promise; await tick(); assert.equal(jobs, 3);
  finishes.splice(0).forEach(finish => finish());
  await Promise.all([second.promise, third.promise]);
  first.release(); second.release(); third.release();
  const cached = cache.acquire("a", load); await cached.promise; cached.release();
  assert.equal(jobs, 3);
  assert.equal(maximum, 2);
});

test("cover cache evicts unobserved bytes and can retry a failed job without poisoning later views", async () => {
  const cache = new TaskFileThumbnailCache(1, 8);
  let jobs = 0;
  const load = async () => { jobs++; return new Blob(["12345678"]); };
  const first = cache.acquire("a", load); await first.promise; first.release();
  const second = cache.acquire("b", load); await second.promise; second.release();
  const again = cache.acquire("a", load); await again.promise; again.release();
  assert.equal(jobs, 3);
  const failed = cache.acquire("bad", async () => { throw new Error("decode"); });
  await assert.rejects(failed.promise, /decode/); failed.release();
  const retried = cache.acquire("bad", load); assert.ok(await retried.promise); retried.release();
});

test("a viewer-produced presentation PDF notifies only matching source/version subscribers", () => {
  const slides = { ...file, id: "slides-cache-test", name: "汇报.pptx", blobId: "slides-cache-test-original" };
  const pdf = new Blob(["%PDF-real-derived-preview"], { type: "application/pdf" });
  let notifications = 0;
  const unsubscribe = subscribeTaskPresentationPreview(slides, () => notifications++);
  cacheTaskPresentationPreview(slides, pdf);
  assert.equal(readCachedTaskPresentationPreview({ ...slides, id: "same-source-another-card" }), pdf);
  assert.equal(readCachedTaskPresentationPreview({ ...slides, version: 2 }), undefined);
  assert.equal(readCachedTaskPresentationPreview({ ...slides, blobId: "different-source" }), undefined);
  assert.equal(notifications, 1);
  unsubscribe(); cacheTaskPresentationPreview(slides, pdf); assert.equal(notifications, 1);
});

test("video cover seeks past black frames without play and releases its media URL/canvas", async () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalCreateUrl = URL.createObjectURL, originalRevokeUrl = URL.revokeObjectURL;
  const seeks: number[] = [], released: string[] = [];
  let played = 0, paused = 0, source = "", currentTime = 0, loads = 0, contentAt = 10;
  const events = new EventTarget();
  const video = Object.assign(events, {
    duration: 13.2, videoWidth: 1920, videoHeight: 1080, muted: false, preload: "", playsInline: false,
    get src() { return source; }, set src(value: string) { source = value; },
    get currentTime() { return currentTime; }, set currentTime(value: number) { currentTime = value; seeks.push(value); queueMicrotask(() => events.dispatchEvent(new Event("seeked"))); },
    play: () => { played++; }, pause: () => { paused++; }, removeAttribute: (name: string) => { if (name === "src") source = ""; },
    load: () => { loads++; if (source) queueMicrotask(() => events.dispatchEvent(new Event("loadeddata"))); },
  });
  // Object.assign copies accessors as values, so keep the browser-like properties live.
  Object.defineProperties(video, { src: { get: () => source, set: (value: string) => { source = value; } }, currentTime: { get: () => currentTime, set: (value: number) => { currentTime = value; seeks.push(value); queueMicrotask(() => events.dispatchEvent(new Event("seeked"))); } } });
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: () => {}, getImageData: () => { const data = new Uint8ClampedArray(64).fill(currentTime < 0.1 ? 0 : 240); if (currentTime >= contentAt) data.set([30, 30, 30, 255]); return { data }; } }), toBlob: (callback: BlobCallback) => callback(new Blob(["real decoded frame"], { type: "image/jpeg" })) };
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (tag: string) => tag === "video" ? video : canvas } });
  URL.createObjectURL = () => "blob:cover-only"; URL.revokeObjectURL = url => { released.push(url); };
  try {
    const firstBlob = new Blob(["video bytes"]);
    const firstFile = { ...file, blobId: undefined };
    const cover = await renderTaskFileCover(firstFile, new AbortController().signal, firstBlob);
    assert.equal(await cover?.text(), "real decoded frame");
    assert.equal(taskMediaDurationCache.peek(taskFileThumbnailKey(firstFile, firstBlob)), 13.2, "video cover records duration for the same version");
    assert.ok(seeks.includes(0.35) && seeks.includes(1), "white frames after the black intro are skipped");
    assert.ok(seeks.at(-1)! >= 10, "later real content supplies the cover");
    assert.equal(played, 0);
    assert.equal(video.muted, true);
    assert.equal(paused, 1);
    assert.equal(loads, 2);
    assert.equal(source, "");
    assert.deepEqual(released, ["blob:cover-only"]);
    assert.equal(canvas.width, 0); assert.equal(canvas.height, 0);
    contentAt = Infinity;
    const blankBlob = new Blob(["all blank video bytes"]);
    assert.equal(await renderTaskFileCover(firstFile, new AbortController().signal, blankBlob), null, "all candidate frames blank: retain the video glyph");
    assert.equal(taskMediaDurationCache.peek(taskFileThumbnailKey(firstFile, blankBlob)), 13.2, "blank-frame fallback still retains video duration");
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument); else Reflect.deleteProperty(globalThis, "document");
    URL.createObjectURL = originalCreateUrl; URL.revokeObjectURL = originalRevokeUrl;
  }
});

test("media duration formats compactly, shares probes, and reads audio metadata without playback", async () => {
  assert.equal(formatTaskMediaDuration(undefined), "");
  assert.equal(formatTaskMediaDuration(NaN), "");
  assert.equal(formatTaskMediaDuration(0), "");
  assert.equal(formatTaskMediaDuration(-2), "");
  assert.equal(formatTaskMediaDuration(0.2), "00:01");
  assert.equal(formatTaskMediaDuration(7.8), "00:08");
  assert.equal(formatTaskMediaDuration(65), "01:05");
  assert.equal(formatTaskMediaDuration(3661), "1:01:01");

  const cache = new TaskMediaDurationCache();
  let notifications = 0;
  const off = cache.subscribe("k1", () => notifications++);
  cache.remember("k1", 8.4);
  assert.equal(cache.peek("k1"), 8.4);
  assert.equal(notifications, 1);
  off();

  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const originalCreateUrl = URL.createObjectURL, originalRevokeUrl = URL.revokeObjectURL;
  const released: string[] = [];
  let played = 0, paused = 0, source = "", preload = "";
  const events = new EventTarget();
  const audio = Object.assign(events, {
    duration: 8.2,
    get preload() { return preload; }, set preload(value: string) { preload = value; },
    get src() { return source; }, set src(value: string) { source = value; },
    play: () => { played++; }, pause: () => { paused++; },
    removeAttribute: (name: string) => { if (name === "src") source = ""; },
    load: () => { if (source) queueMicrotask(() => events.dispatchEvent(new Event("loadedmetadata"))); },
  });
  Object.defineProperties(audio, {
    preload: { get: () => preload, set: (value: string) => { preload = value; } },
    src: { get: () => source, set: (value: string) => { source = value; } },
  });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (tag: string) => tag === "audio" ? audio : null } });
  URL.createObjectURL = () => "blob:audio-meta"; URL.revokeObjectURL = url => { released.push(url); };
  try {
    const audioFile: TaskFileNode = { id: "voice", kind: "file", name: "海外预告口播.mp3", parentId: null, updatedAt: "", version: 1 };
    const duration = await probeTaskMediaDuration(audioFile, new AbortController().signal, new Blob(["audio bytes"]));
    assert.equal(duration, 8.2);
    assert.equal(preload, "metadata");
    assert.equal(played, 0);
    assert.equal(paused, 1);
    assert.equal(source, "");
    assert.deepEqual(released, ["blob:audio-meta"]);
    assert.equal(await probeTaskMediaDuration({ ...audioFile, durationSeconds: 12 }, new AbortController().signal), 12);
  } finally {
    if (originalDocument) Object.defineProperty(globalThis, "document", originalDocument); else Reflect.deleteProperty(globalThis, "document");
    URL.createObjectURL = originalCreateUrl; URL.revokeObjectURL = originalRevokeUrl;
  }
});
