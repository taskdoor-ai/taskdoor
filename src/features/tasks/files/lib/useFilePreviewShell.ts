// A zoomed split pane can show less than the fixed dialog's layout viewport.
// Bind to the popup itself so the listeners live only while its portal is mounted.
export function fitFilePreviewToViewport(popup: HTMLDivElement | null) {
  const view = popup?.ownerDocument.defaultView;
  const viewport = view?.visualViewport;
  if (!popup || !view || !viewport) return;

  const fit = () => {
    const { width, height, offsetLeft, offsetTop } = viewport;
    if (width <= 0 || height <= 0) return;
    const clipped = width < view.innerWidth - 1 || height < view.innerHeight - 1;
    popup.style.inset = clipped ? `${offsetTop}px auto auto ${offsetLeft}px` : "";
    popup.style.width = clipped ? `${width}px` : "";
    popup.style.height = clipped ? `${height}px` : "";
  };
  fit();
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
  view.addEventListener("resize", fit);
  return () => {
    viewport.removeEventListener("resize", fit);
    viewport.removeEventListener("scroll", fit);
    view.removeEventListener("resize", fit);
  };
}
