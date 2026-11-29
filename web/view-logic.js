// Pure helpers for the Flows and Model views: scales, SVG geometry and display text. No DOM.

const DAY_MS = 86400000;
const R_MIN = 10;
const R_MAX = 28;
const W_MIN = 1.5;
const W_MAX = 6;
const BEND = 0.2; // control-point offset as a share of the arrow length
const LEAVING = [0xFF, 0x8A, 0x4C];
const ARRIVING = [0x4D, 0xAB, 0xF7]; // --full: gaining bikes is blue everywhere
const HEAT_BASE = [0x1B, 0x20, 0x28]; // zero, a raised dark cell on the dark panel

export const hourText = (h) => `${String(h).padStart(2, '0')}:00`;

export function signed(v) {
  const r = Math.round(Math.abs(v) * 10) / 10; // round the magnitude so +x and -x match
  if (r === 0) return '0';
  return (v > 0 ? '+' : '−') + r.toFixed(1);
}

const share = (v, max) => (max ? Math.min(1, Math.abs(v) / Math.abs(max)) : 0);

// Area-proportional: the radius grows with the square root of |net|.
export const zoneRadius = (v, max) => R_MIN + (R_MAX - R_MIN) * Math.sqrt(share(v, max));
export const arrowWidth = (amount, max) => W_MIN + (W_MAX - W_MIN) * share(amount, max);

export function heatColor(v, max) {
  const t = share(v, max);
  const end = v < 0 ? LEAVING : ARRIVING;
  return '#' + end.map((c, i) => Math.round(HEAT_BASE[i] + (c - HEAT_BASE[i]) * t).toString(16).padStart(2, '0')).join('');
}

// Quadratic curve from the edge of circle 1 (centre a, radius ra) to the edge of circle 2, bent to the left.
export function arrowPath(a, b, ra, rb) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
  if (d <= ra + rb) return null;
  const ux = dx / d, uy = dy / d, len = d - ra - rb;
  const r = (v) => +v.toFixed(1);
  const sx = a.x + ux * ra, sy = a.y + uy * ra, ex = b.x - ux * rb, ey = b.y - uy * rb;
  const cx = (sx + ex) / 2 - uy * BEND * len, cy = (sy + ey) / 2 + ux * BEND * len;
  return `M${r(sx)} ${r(sy)} Q${r(cx)} ${r(cy)} ${r(ex)} ${r(ey)}`;
}

// Which zone names fit: greedy in the given (priority) order, a label is kept unless its box overlaps a kept
// label or another zone's circle. items: [{x, y, r, w}] in px, label centred under its circle; returns booleans.
const LABEL_H = 13, LABEL_GAP = 3;
export function placeLabels(items) {
  const box = ({x, y, r, w}) => ({l: x - w / 2, r: x + w / 2, t: y + r + LABEL_GAP, b: y + r + LABEL_GAP + LABEL_H});
  const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const circles = items.map(({x, y, r}) => ({l: x - r, r: x + r, t: y - r, b: y + r}));
  const kept = [];
  return items.map((it, i) => {
    const b = box(it);
    if (kept.some((k) => hit(b, k)) || circles.some((c, j) => j !== i && hit(b, c))) return false;
    kept.push(b);
    return true;
  });
}

// Heatmap row order: the zones that lose most bikes over the morning peak first, those that gain most last, so the
// commute reads as a gradient instead of noise.
const PEAK = [7, 8, 9];
export function heatOrder(net) {
  const peak = (row) => PEAK.reduce((sum, h) => sum + (row?.[h] ?? 0), 0);
  return net.map((row, i) => [peak(row), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, i]) => i);
}

// The n zones losing and gaining most bikes in one hour (values aligned with zones); zero rows are left out.
export function movers(zones, values, n = 3) {
  const rows = zones.map((z, i) => ({name: z.name, v: values[i] ?? 0}));
  return {
    leaving: rows.filter((r) => r.v < 0).sort((a, b) => a.v - b.v).slice(0, n),
    arriving: rows.filter((r) => r.v > 0).sort((a, b) => b.v - a.v).slice(0, n),
  };
}

export function hasFlowData(f) {
  const days = ['weekday', 'weekend'];
  return days.some((d) => (f?.net?.[d] ?? []).some((row) => row.some((v) => v !== 0)))
    || days.some((d) => (f?.arrows?.[d] ?? []).some((hour) => hour.length > 0));
}

// [[x, y], ...] with x, y in 0..1 -> SVG points inside box, y pointing up.
export function polyPoints(points, box) {
  const r = (v) => +v.toFixed(1);
  return points.map(([x, y]) => `${r(box.x + x * box.w)},${r(box.y + box.h - y * box.h)}`).join(' ');
}

const delta = (v) => `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(4)}`;
// The neighbour-station ablation (train.py pr_auc_nb) next to the deployed model; null without both scores.
export function neighbourNote(model) {
  const part = (t, name) => {
    const m = targetMetrics(model, 'all', t);
    return Number.isFinite(m?.pr_auc) && Number.isFinite(m?.pr_auc_nb)
      ? `${m.pr_auc_nb.toFixed(3)} for ${name} (${delta(m.pr_auc_nb - m.pr_auc)})` : null;
  };
  const parts = [part('empty', 'runs empty'), part('full', 'fills up')].filter(Boolean);
  if (!parts.length) return null;
  return `With them the test PR-AUC is ${parts.join(' and ')}. No measurable gain, so the map does not use them.`;
}

export const fmtMetric = (v, digits = 2) => (Number.isFinite(v) ? v.toFixed(digits) : '—');
export const fmtCount = (n) => (Number.isFinite(n) ? n.toLocaleString('en-GB') : '—');

export const isTrained = (model) => Boolean(model?.targets?.empty || model?.targets?.full);

// Metrics of an untrained target are not shown, whatever the file holds for them.
export const targetMetrics = (model, scope, t) => (model?.targets?.[t] ? model.metrics?.[scope]?.[t] ?? null : null);

const dateFmt = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Budapest', day: 'numeric', month: 'short', year: 'numeric'});
const span = (w) => {
  const from = Date.parse(w?.from), to = Date.parse(w?.to);
  return Number.isFinite(from) && Number.isFinite(to) ? {from, to} : null;
};

export function testWindowText(w) {
  const s = span(w);
  return s && dateFmt.formatRange(s.from, s.to);
}

export function testWindowDays(w) {
  const s = span(w);
  return s && Math.max(1, Math.round((s.to - s.from) / DAY_MS));
}

const clockFmt = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Budapest', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
export const clockText = (ms) => clockFmt.format(ms);

// Index into newTimes of the snapshot shown at oldTimes[i]; when it is gone, the same index clamped to the new range.
export function keepFrame(oldTimes, i, newTimes) {
  const j = newTimes.indexOf(oldTimes[i]);
  return j >= 0 ? j : Math.max(0, Math.min(i, newTimes.length - 1));
}
