// Screen geometry for the host: which capture output shows a given Electron
// display, and where a viewer's 0..1 point lands on the Windows desktop.
//
// Why this exists (field report 2026-12-05, a laptop with two extra screens):
// the viewer saw screen 1 while the mouse moved on screen 2. Two bugs:
//  1. Capture picked a DXGI output by the display's position in Electron's
//     list. Electron and DXGI order screens differently, and DXGI numbered
//     only the default GPU's screens, so the captured screen and the screen
//     the mouse was mapped to were often different ones.
//  2. Mouse mapping used Electron's DIP bounds, but SendInput's absolute
//     virtual-desktop range is in physical pixels. With per-screen scaling
//     (laptop at 125-150 %, monitors at 100 %) the DIP layout is not a scaled
//     copy of the physical one, so points drifted, worse further from the
//     primary screen.
// Everything here is pure (inputs passed in) so it can be unit tested.

export interface Rect { x: number; y: number; width: number; height: number }

export interface DisplayLike { id: number; bounds: Rect; scaleFactor: number }

export interface CaptureOutput {
  index: number;
  left: number; top: number; right: number; bottom: number;
  adapter?: number; adapterName?: string; deviceName?: string;
}

/** DIP rect -> physical rect converter (Electron's screen.dipToScreenRect on Windows). */
export type DipToPhysical = (display: DisplayLike) => Rect;

export function fallbackPhysicalRect(display: DisplayLike): Rect {
  const s = display.scaleFactor || 1;
  return {
    x: Math.round(display.bounds.x * s),
    y: Math.round(display.bounds.y * s),
    width: Math.round(display.bounds.width * s),
    height: Math.round(display.bounds.height * s),
  };
}

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

export function outputRect(o: CaptureOutput): Rect {
  return { x: o.left, y: o.top, width: o.right - o.left, height: o.bottom - o.top };
}

/**
 * The capture output that shows `physical` (a display's physical rect): the
 * exact match if there is one, else the one it overlaps most, else the one of
 * the same size whose top-left is nearest. null when nothing fits.
 */
export function matchCaptureOutput(physical: Rect, outputs: CaptureOutput[]): CaptureOutput | null {
  if (!outputs.length) return null;
  let best: CaptureOutput | null = null;
  let bestScore = 0;
  for (const o of outputs) {
    const r = outputRect(o);
    if (r.x === physical.x && r.y === physical.y && r.width === physical.width && r.height === physical.height) return o;
    const score = overlapArea(r, physical);
    if (score > bestScore) { bestScore = score; best = o; }
  }
  if (best) return best;
  let nearest: CaptureOutput | null = null;
  let nearestDist = Infinity;
  for (const o of outputs) {
    const r = outputRect(o);
    if (r.width !== physical.width || r.height !== physical.height) continue;
    const d = Math.hypot(r.x - physical.x, r.y - physical.y);
    if (d < nearestDist) { nearestDist = d; nearest = o; }
  }
  return nearest;
}

export interface CaptureTarget {
  /** Index to pass to captureFrame / the stream worker. */
  outputIndex: number;
  /** Physical pixel rect of the screen being captured. */
  physical: Rect;
  /** How the index was chosen, for the log. */
  how: 'matched' | 'electron-order';
  output?: CaptureOutput;
}

/**
 * Which capture output to grab for `display`. Uses the addon's output list
 * when it has one (new binaries); otherwise keeps the old Electron-order index.
 */
export function resolveCaptureTarget(
  display: DisplayLike,
  displays: DisplayLike[],
  outputs: CaptureOutput[] | null,
  toPhysical: DipToPhysical,
): CaptureTarget {
  const physical = toPhysical(display);
  const matched = outputs ? matchCaptureOutput(physical, outputs) : null;
  if (matched) {
    // Trust the output's own rect: that is exactly the frame DXGI returns.
    return { outputIndex: matched.index, physical: outputRect(matched), how: 'matched', output: matched };
  }
  return {
    outputIndex: Math.max(0, displays.findIndex((d) => d.id === display.id)),
    physical,
    how: 'electron-order',
  };
}

/**
 * Map a viewer point (0..1 over the captured screen) to the 0..1 range that
 * SendInput's MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK spreads over the
 * whole virtual desktop, all in physical pixels. Windows maps 0..65535 onto
 * pixels 0..(width-1), so pixel centres are used at both ends.
 */
export function mapPointToVirtualDesktop(
  x: number, y: number, target: Rect, allPhysical: Rect[],
): { x: number; y: number } {
  const rects = allPhysical.length ? allPhysical : [target];
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  const cx = Math.max(0, Math.min(1, x));
  const cy = Math.max(0, Math.min(1, y));
  const px = Math.min(target.x + target.width - 1, target.x + Math.floor(cx * target.width));
  const py = Math.min(target.y + target.height - 1, target.y + Math.floor(cy * target.height));
  const spanX = Math.max(1, right - left - 1);
  const spanY = Math.max(1, bottom - top - 1);
  return { x: (px - left) / spanX, y: (py - top) / spanY };
}
