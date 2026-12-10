/**
 * Width of a thin classic scrollbar, published as the `--thin-scrollbar-width` custom property on
 * <html>. styles.css takes it off a dialog body's right padding, so the body's scrollbar gutter
 * sits inside the dialog's 1rem padding and the content keeps equal margins left and right.
 * CSS cannot read a scrollbar's width; it differs per browser and platform (Chrome on Windows:
 * 10 px; overlay scrollbars on touch screens and macOS: 0) and with page zoom, so it is
 * measured once at start-up and again on every resize (zooming fires one).
 */
export const THIN_SCROLLBAR_WIDTH_VAR = "--thin-scrollbar-width";

/** Width taken by a `scrollbar-width: thin` vertical scrollbar, in CSS px (0 for overlay ones). */
export function measureThinScrollbarWidth(doc: Document): number {
  const probe = doc.createElement("div");
  probe.style.cssText =
    "position:absolute;top:-9999px;left:0;width:100px;height:50px;" +
    "overflow-y:scroll;scrollbar-width:thin;visibility:hidden";
  doc.body.append(probe);
  const width = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return Math.max(0, width);
}

/** Publish the width now and keep it current. Returns a function that stops the updates. */
export function syncThinScrollbarWidth(win: Window): () => void {
  const update = () => {
    const width = measureThinScrollbarWidth(win.document);
    win.document.documentElement.style.setProperty(THIN_SCROLLBAR_WIDTH_VAR, `${width}px`);
  };
  update();
  win.addEventListener("resize", update);
  return () => win.removeEventListener("resize", update);
}
