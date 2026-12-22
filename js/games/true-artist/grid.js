// ============================================================
// 真畫家 — the shared picture as a grid of cells (PURE: no DOM, no randomness).
//
// Every painter draws at the same time, but a session keeps ONE drawing per round (DESIGN §15.10:
// `session.drawing`, one ink epoch). So each painter's strokes are put in their own cell of that one
// square picture: the painter draws on a full-size Canvas, and the UI maps every point into the cell
// (`createCellEncoder`) before `api.ink` sends it; to show a painter's drawing, the cell is mapped back to a
// full square (`painterInk`). The round's picture is then a tidy grid of everybody's drawing, which is also
// what the results screen keeps as the keepsake (app.state.pictures) — never a jumble of overlaid strokes.
//
// Cell order = the round's `painters` list (public, seat order). 1–4 painters: a 2 × 2 grid; 5–9: 3 × 3.
// Points are thinned on the way out (a 0–1000 cell has fewer distinct integer points than the full square),
// so nine painters fit the session's 12,000-point picture.
// ============================================================

export const SIZE = 1000;
/** The session refuses a picture past this many points (js/core/session.js MAX_PTS_TOTAL), with a margin. */
export const PICTURE_PTS = 11400;

/** Cells per side: 1 painter → 1, 2–4 → 2, 5–9 → 3. */
export function gridSide(count) {
  const c = Number.isInteger(count) ? count : 0;
  return c <= 1 ? 1 : c <= 4 ? 2 : 3;
}

/** The box of painter `index` (0-based) among `count` painters: top-left corner, side and scale to the full square. */
export function cellBox(index, count) {
  const n = gridSide(count);
  const cell = SIZE / n;
  const pad = n === 1 ? 0 : Math.round(cell * 0.05);
  const i = Number.isInteger(index) && index >= 0 ? index % (n * n) : 0;
  const size = cell - 2 * pad;
  return { x: (i % n) * cell + pad, y: Math.floor(i / n) * cell + pad, size, scale: size / SIZE };
}

const clamp = (v) => Math.max(0, Math.min(SIZE, Math.round(v)));

/** A full-square point → the same point in the cell. */
export function toCell(pt, box) {
  return [clamp(box.x + pt[0] * box.scale), clamp(box.y + pt[1] * box.scale)];
}

/** A point in the cell → the full square (outside the cell clamps to the edge). */
export function fromCell(pt, box) {
  return [clamp((pt[0] - box.x) / box.scale), clamp((pt[1] - box.y) / box.scale)];
}

/** The smallest step (cell units) between two points sent for one stroke: thinner on the 3 × 3 grid. */
export const minStep = (count) => (gridSide(count) === 3 ? 3 : 2);

/** A fair share of the picture's points for one painter (the UI warns when a painter nears it). */
export const inkShare = (count) => Math.floor(PICTURE_PTS / Math.max(1, Number.isInteger(count) ? count : 1));

const STYLE_KEYS = ['color', 'width', 'eraser'];

/**
 * Canvas payload (full square) → wire payload in the cell, or null when there is nothing to send yet.
 * Stateful per stroke: a point closer than `step` to the last one sent is held back (and sent if it is the
 * stroke's last); style keys ride on the first batch that actually leaves. `{ op: 'undo' }` passes through;
 * `{ op: 'clear' }` is NOT sent as is (it would wipe every painter's cell) — the UI turns it into undos.
 */
export function createCellEncoder(box, { step = 2, limit = null } = {}) {
  const live = new Map();   // stroke id → { last, pending, style, sent }
  return function encode(p) {
    if (!p || typeof p !== 'object') return null;
    if (p.op === 'undo') return { op: 'undo' };
    if (p.op) return null;
    const id = p.stroke;
    if (typeof id !== 'string' && typeof id !== 'number') return null;
    let st = live.get(id);
    if (!st) {
      st = { last: null, pending: null, style: null, sent: false, closed: false };
      live.set(id, st);
      if (live.size > 64) live.delete(live.keys().next().value);   // strokes that never ended (a dropped pointer)
    }
    const out = [];
    for (const pt of Array.isArray(p.pts) ? p.pts : []) {
      if (!Array.isArray(pt) || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
      const q = toCell(pt, box);
      if (!st.last || Math.hypot(q[0] - st.last[0], q[1] - st.last[1]) >= step) {
        out.push(q);
        st.last = q;
        st.pending = null;
      } else st.pending = q;
    }
    if (p.end && st.pending) { out.push(st.pending); st.last = st.pending; st.pending = null; }
    for (const k of STYLE_KEYS) {
      if (p[k] === undefined) continue;
      st.style ??= {};
      st.style[k] = k === 'width' && Number.isFinite(p.width) ? Math.max(1, Math.round(p.width * box.scale)) : p[k];
    }
    // per-painter cap (`limit()` = points I may still add): past it the stroke is closed for everyone, the rest stays local
    const room = typeof limit === 'function' ? limit() : Infinity;
    let capped = false;
    if (Number.isFinite(room) && out.length > Math.max(0, room)) { out.length = Math.max(0, room); capped = true; }
    if (st.closed) { if (p.end) live.delete(id); return null; }
    if (capped || (Number.isFinite(room) && room <= 0)) {
      if (!st.sent && !out.length) { if (p.end) live.delete(id); return null; }
      st.closed = true;
      p = { ...p, end: true };
    } else if (p.end) live.delete(id);
    if (!out.length && (!p.end || !st.sent)) return null;
    const payload = { stroke: id, pts: out };
    if (p.end) payload.end = true;
    if (!st.sent && st.style) Object.assign(payload, st.style);
    st.sent = true;
    return payload;
  };
}

/** One painter's strokes of the round's picture, mapped back to a full square (what their own tile shows). */
export function painterStrokes(ink, pid, box) {
  const strokes = Array.isArray(ink?.strokes) ? ink.strokes : [];
  const out = [];
  for (const s of strokes) {
    if (!s || s.pid !== pid || !Array.isArray(s.pts)) continue;
    const t = { ...s, pts: s.pts.map((pt) => fromCell(pt, box)) };
    if (Number.isFinite(s.width)) t.width = Math.max(1, Math.min(200, Math.round(s.width / box.scale)));
    out.push(t);
  }
  return out;
}

/** `{ epoch, strokes }` for a view-only (or the painter's own) Canvas showing one painter's cell. */
export function painterInk(ink, pid, box) {
  return { epoch: ink?.epoch ?? 0, strokes: painterStrokes(ink, pid, box) };
}

/** How many points this painter has in the picture now. */
export function pointsOf(ink, pid) {
  let n = 0;
  for (const s of Array.isArray(ink?.strokes) ? ink.strokes : []) if (s && s.pid === pid && Array.isArray(s.pts)) n += s.pts.length;
  return n;
}

/** How many strokes this painter has in the picture (清除 = that many undos). */
export function strokesOf(ink, pid) {
  return (Array.isArray(ink?.strokes) ? ink.strokes : []).filter((s) => s && s.pid === pid).length;
}
