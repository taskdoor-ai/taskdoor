import { useEffect, useRef } from "react";
import { cn } from "@/shared/lib/utils";
import { createHoverScrollController } from "@/features/tasks/files/lib/hover-name-scroll";

const HOVER_HOST_SELECTOR = "button, [role='row'], [role='option'], .task-file-folder-item, .discussion-attachment-card";

export function TaskFileName({ name, className }: { name: string; className?: string }) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const stemRef = useRef<HTMLSpanElement>(null);
  const dot = name.lastIndexOf(".");
  const hasExtension = dot > 0 && dot < name.length - 1;
  const stem = hasExtension ? name.slice(0, dot) : name;
  const extension = hasExtension ? name.slice(dot) : "";

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const controller = createHoverScrollController();
    const host = root.closest<HTMLElement>(HOVER_HOST_SELECTOR) ?? root;
    const isTruncated = () => {
      const stemEl = stemRef.current;
      return Boolean(
        (stemEl && stemEl.scrollWidth > stemEl.clientWidth + 1)
        || root.scrollWidth > root.clientWidth + 1,
      );
    };
    const clearHoverScroll = () => {
      root.removeAttribute("data-hover-scroll");
    };
    const onPointerEnter = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || !isTruncated()) return;
      controller.start(root, {
        onBegin: () => {
          root.setAttribute("data-hover-scroll", "true");
        },
      });
    };
    const onPointerLeave = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      controller.reset(root, clearHoverScroll);
    };
    const onInterrupt = () => controller.stop();

    host.addEventListener("pointerenter", onPointerEnter);
    host.addEventListener("pointerleave", onPointerLeave);
    root.addEventListener("wheel", onInterrupt, { passive: true });
    root.addEventListener("pointerdown", onInterrupt);
    return () => {
      controller.reset(root, clearHoverScroll);
      host.removeEventListener("pointerenter", onPointerEnter);
      host.removeEventListener("pointerleave", onPointerLeave);
      root.removeEventListener("wheel", onInterrupt);
      root.removeEventListener("pointerdown", onInterrupt);
    };
  }, [name]);

  return <span className={cn("task-file-name", className)} ref={rootRef} title={name}>
    <span className="task-file-name-stem" ref={stemRef}>{stem}</span>
    {extension && <span className="task-file-name-extension">{extension}</span>}
  </span>;
}
