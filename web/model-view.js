// Model view: test-window metrics, precision-recall and calibration charts, per-city table. Every number is from state.model.
import {NETWORKS, DEMO_NOTE, trackText, baselineRatios} from './app-logic.js';
import {fmtMetric, fmtCount, isTrained, targetMetrics, polyPoints, testWindowText, testWindowDays, neighbourNote}
  from './view-logic.js';
import {el, svg} from './dom.js';

const CHART_W = 400;
const CHART_H = 250;
const PLOT = {x: 48, y: 12, w: 336, h: 182};
const TICKS = [0, 0.5, 1];
const DOT_R = 3.5;
const BRIER_DIGITS = 3;
const TARGETS = {empty: 'runs empty', full: 'fills up'};
const P_KEY = {empty: 'pEmpty', full: 'pFull'};
const NOT_TRAINED = 'The model has not been trained yet. Data collection started on 2026-11-12.';
const NO_CHARTS = 'Charts appear once this target has been trained.';
const NOTES = [
  ['What is predicted', 'For every station and snapshot: does it hit 0 bikes (empty) or 0 free docks (full) at any '
    + 'snapshot in the following 30 minutes?'],
  ['What the model sees', 'Fill level now, change over the last 10 and 30 minutes, capacity, hour and weekday, the '
    + 'station’s usual rate at this hour, temperature, rain and wind.'],
  ['How it is tested', 'Trained on the earlier days, tested on the latest days. No shuffling, so the model never peeks '
    + 'at the future. Logistic regression runs in the browser; gradient boosting is the offline comparison.'],
];

let target = 'empty';

const card = (label, value, sub) => el('div', {class: 'mcard'},
  el('span', {class: 'label'}, label), el('span', {class: 'num'}, value), el('span', {class: 'muted'}, sub));

const legend = (items) => el('ul', {class: 'mlegend'},
  ...items.map(([kind, text]) => el('li', {}, el('span', {class: `key ${kind}`, 'aria-hidden': 'true'}), text)));

// Axes, grid and 0/0.5/1 ticks shared by both charts; marks are drawn on top.
function chart(label, xTitle, yTitle, ...marks) {
  const sx = (v) => PLOT.x + v * PLOT.w, sy = (v) => PLOT.y + PLOT.h - v * PLOT.h;
  const bottom = PLOT.y + PLOT.h;
  return svg('svg', {class: 'mchart', viewBox: `0 0 ${CHART_W} ${CHART_H}`, role: 'img', 'aria-label': label},
    ...TICKS.flatMap((t) => [
      svg('line', {class: 'grid', x1: PLOT.x, x2: PLOT.x + PLOT.w, y1: sy(t), y2: sy(t)}),
      svg('text', {class: 'tick', x: PLOT.x - 8, y: sy(t), 'text-anchor': 'end', 'dominant-baseline': 'middle'}, String(t)),
      svg('text', {class: 'tick', x: sx(t), y: bottom + 16, 'text-anchor': 'middle'}, String(t)),
    ]),
    svg('line', {class: 'axis', x1: PLOT.x, x2: PLOT.x, y1: PLOT.y, y2: bottom}),
    svg('text', {class: 'axis-title', x: PLOT.x + PLOT.w / 2, y: CHART_H - 8, 'text-anchor': 'middle'}, xTitle),
    svg('text', {class: 'axis-title', transform: `translate(14 ${PLOT.y + PLOT.h / 2}) rotate(-90)`, 'text-anchor': 'middle'},
      yTitle),
    ...marks);
}

function charts(model, m) {
  const curves = model.curves?.[target];
  const name = TARGETS[target];
  const prBox = el('section', {class: 'mbox'}, el('h3', {}, `Precision vs recall · ${name}`));
  const calBox = el('section', {class: 'mbox'}, el('h3', {}, 'Calibration · predicted vs observed'));
  if (!model.targets?.[target] || !curves) {
    prBox.append(el('p', {class: 'muted'}, NO_CHARTS));
    calBox.append(el('p', {class: 'muted'}, NO_CHARTS));
    return [prBox, calBox];
  }
  const line = (points, cls) => svg('polyline', {class: cls, points: polyPoints(points, PLOT)});
  prBox.append(
    chart(`Precision–recall curve: model average precision ${fmtMetric(m?.pr_auc)}, `
      + `baseline ${fmtMetric(m?.pr_auc_baseline)}`, 'Recall', 'Precision',
    line(curves.pr_baseline ?? [], 'base'), line(curves.pr ?? [], 'model')),
    legend([['model', 'Model'], ['base', 'Baseline: station’s usual rate at this hour']]));
  const cal = curves.calibration ?? []; // [predicted, observed, n]; polyPoints reads the first two
  calBox.append(
    chart(`Calibration: ${cal.length} groups of predictions, predicted probability against observed rate; `
      + `Brier score ${fmtMetric(m?.brier, BRIER_DIGITS)}, baseline ${fmtMetric(m?.brier_baseline, BRIER_DIGITS)}`,
    'Predicted', 'Observed',
    line([[0, 0], [1, 1]], 'base'), line(cal, 'model'),
    ...cal.map((pt) => {
      const [cx, cy] = polyPoints([pt], PLOT).split(',');
      return svg('circle', {class: 'dot', cx, cy, r: DOT_R});
    })),
    legend([['model', 'Model'], ['base', 'Perfect']]));
  return [prBox, calBox];
}

function table(model) {
  const cols = ['City', 'Stations', 'Model', 'Baseline', 'Boosting', '+ Neighbours'];
  const rows = NETWORKS.map((n) => {
    const m = targetMetrics(model, n.id, target);
    const best = Math.max(...[m?.pr_auc, m?.pr_auc_baseline, m?.pr_auc_hgb].filter(Number.isFinite));
    const score = (v) => el('td', {class: v === best ? 'best' : null}, fmtMetric(v));
    return el('tr', {}, el('th', {scope: 'row'}, n.name), el('td', {}, fmtCount(model.test_window?.stations?.[n.id])),
      score(m?.pr_auc), score(m?.pr_auc_baseline), score(m?.pr_auc_hgb),
      el('td', {class: 'ablation'}, fmtMetric(m?.pr_auc_nb)));
  });
  return el('section', {class: 'mbox'}, el('h3', {}, 'By city'),
    el('div', {class: 'table-wrap'}, el('table', {class: 'mtable'},
      el('caption', {}, `PR-AUC, ${TARGETS[target]}; the best deployed or baseline score per city is highlighted. Boosting: gradient boosting, offline. `
        + '"+ Neighbours": the model plus 4 features of the nearest stations, tested and not used.'),
      el('thead', {}, el('tr', {}, ...cols.map((c) => el('th', {scope: 'col'}, c)))),
      el('tbody', {}, ...rows))));
}

// Live track record: the model replayed over the last 3 hours of snapshots, next to its test-set precision/recall.
function trackCard(state) {
  const {model, track, replay} = state;
  // a target the replay never gave a probability for is not predicted in this city (Budapest has no docks): no row
  const predicted = (t) => !replay.frames.length
    || replay.frames.some((f) => [...f.values()].some(({risk}) => risk[P_KEY[t]] != null));
  const city = NETWORKS.find((n) => n.id === state.network).name;
  // the heading's city when its test set has the figures (none for Budapest and Bratislava "fills up"), else all
  const testLine = (t) => {
    const own = targetMetrics(model, state.network, t);
    const [m, scope] = Number.isFinite(own?.precision) ? [own, city] : [targetMetrics(model, 'all', t), 'all cities'];
    return `test set (${scope}): precision ${fmtMetric(m?.precision)}, recall ${fmtMetric(m?.recall)}`;
  };
  const DID = {empty: 'ran empty', full: 'filled up'};
  const meter = (label, n, of) => el('div', {class: 'meter'},
    el('div', {class: 'meter-head'}, el('span', {}, label), el('b', {}, `${n} of ${of}`)),
    el('div', {class: 'bar', role: 'img', 'aria-label': `${n} of ${of}`},
      el('span', {style: `width: ${of ? n / of * 100 : 0}%`})));
  const body = (t) => {
    const rec = track[t];
    if (!rec || (!rec.alerts && !rec.events)) return [el('p', {class: 'plain'}, trackText(rec, t))];
    return [
      rec.alerts ? meter('Alerts that came true', rec.hits, rec.alerts)
        : el('p', {class: 'plain'}, 'No alerts in the last 3 hours'),
      rec.events ? meter(`Times a station ${DID[t]} with an alert showing`, rec.caught, rec.events)
        : el('p', {class: 'plain'}, `No station ${DID[t]} in the last 3 hours`),
    ];
  };
  const rows = !track ? [el('p', {class: 'muted'}, state.failed ? 'Live data unavailable' : 'Loading live data…')]
    : [el('div', {class: 'trows'}, ...['empty', 'full'].filter((t) => model.targets?.[t] && predicted(t)).map((t) =>
      el('div', {class: `trow ${t}`},
        el('span', {class: 'trow-name'}, el('span', {class: `swatch ${t}`, 'aria-hidden': 'true'}),
          TARGETS[t][0].toUpperCase() + TARGETS[t].slice(1)),
        ...body(t),
        el('p', {class: 'test'}, testLine(t)))))];
  return el('section', {class: 'mbox mtrack'},
    el('h3', {}, `Did it come true? · ${city}, last 3 hours`),
    el('p', {class: 'muted'}, 'The model re-run on the last 3 hours of snapshots and checked against what happened. '
      + 'Each alert is one station at one 10-minute snapshot, counted like the test set. A small sample: it moves a lot.'),
    ...(state.demo ? [el('p', {class: 'demo-note', role: 'note'}, DEMO_NOTE)] : []),
    ...rows);
}

// One headline card per target: how many times the baseline's PR-AUC, with both scores as bars scaled to the model.
function heroCard(model, t) {
  const m = targetMetrics(model, 'all', t);
  const ratio = baselineRatios(model)[t];
  const share = (v) => (Number.isFinite(v) && m?.pr_auc ? Math.min(100, v / m.pr_auc * 100) : 0);
  const bar = (cls, name, v) => el('div', {class: cls}, el('span', {}, name),
    el('span', {class: 'bar', 'aria-hidden': 'true'}, el('span', {style: `width: ${share(v)}%`})), el('b', {}, fmtMetric(v)));
  return el('div', {class: `hcard ${t}`},
    el('span', {class: 'label'}, `Spotting stations that ${t === 'empty' ? 'run empty' : 'fill up'}`),
    el('span', {class: 'big'}, ratio == null ? '—' : `${ratio}×`, ' ', el('small', {}, 'the baseline')),
    el('div', {class: 'compare', role: 'img', 'aria-label': `PR-AUC: model ${fmtMetric(m?.pr_auc)}, baseline `
      + `${fmtMetric(m?.pr_auc_baseline)}`},
    bar('model', 'Model', m?.pr_auc), bar('base', 'Baseline', m?.pr_auc_baseline)),
    el('span', {class: 'muted'}, 'PR-AUC on the test days. Baseline: the station’s usual rate at this hour.'));
}

function render(root, state) {
  const {model, demo} = state;
  const m = targetMetrics(model, 'all', target);
  const win = model.test_window;
  const days = testWindowDays(win);
  const toggle = el('div', {class: 'seg', role: 'group', 'aria-label': 'Prediction target'},
    ...Object.entries(TARGETS).map(([t, name]) => {
      const b = el('button', {type: 'button', 'data-target': t, 'aria-pressed': String(t === target)},
        name[0].toUpperCase() + name.slice(1));
      b.addEventListener('click', () => {
        target = t;
        render(root, state);
        root.querySelector(`[data-target="${t}"]`).focus();
      });
      return b;
    }));
  const nb = neighbourNote(model);
  const tried = nb ? [['Tried and left out: neighbour stations', 'The fill, emptiness, fullness and 10-minute change of '
    + `the 3 nearest stations within 500 m. ${nb}`]] : [];
  const notes = [...NOTES, ...tried].map(([h, p], i) => el('section', {class: 'mbox'},
    el('h3', {}, el('span', {}, String(i + 1)), h), el('p', {class: 'muted'}, p)));

  root.replaceChildren(el('div', {class: 'model-page'},
    ...(demo ? [el('p', {class: 'demo-note', role: 'note'}, DEMO_NOTE)] : []),
    el('div', {class: 'model-head'},
      el('div', {}, el('p', {class: 'eyebrow'}, 'Model report'), el('h2', {}, 'How good are the predictions?'),
        el('p', {class: 'muted'}, `Will a station be empty or full within 30 minutes? Tested on ${testWindowText(win) ?? '—'}, `
          + 'days the model never saw. A logistic regression that runs in your browser.'))),
    el('div', {class: 'hero'},
      ...['empty', 'full'].filter((t) => model.targets?.[t]).map((t) => heroCard(model, t)),
      el('div', {class: 'hcard window'}, el('span', {class: 'label'}, 'Test window'),
        el('span', {class: 'big'}, days ? `${days} ${days === 1 ? 'day' : 'days'}` : '—'),
        el('span', {class: 'muted'}, `${fmtCount(win?.rows)} station snapshots in 4 cities, never used in training`))),
    trackCard(state),
    el('div', {class: 'section-title'}, el('h3', {}, `Curves and cities · ${TARGETS[target]}`), toggle),
    el('div', {class: 'mgrid charts'}, ...charts(model, m), table(model)),
    el('div', {class: 'section-title'}, el('h3', {}, `Alert threshold and calibration · ${TARGETS[target]}`)),
    el('div', {class: 'mcards'},
      card('Map alert at', Number.isFinite(model.targets[target]?.threshold)
        ? `p ≥ ${fmtMetric(model.targets[target].threshold)}` : '—',
        'the probability cut with the best F1 on the training days'),
      card('Precision on test', fmtMetric(m?.precision), 'share of alerts that came true'),
      card('Recall on test', fmtMetric(m?.recall), 'share of events that had an alert'),
      card('Brier score (lower is better)', fmtMetric(m?.brier, BRIER_DIGITS),
        `baseline ${fmtMetric(m?.brier_baseline, BRIER_DIGITS)}`)),
    el('div', {class: 'section-title'}, el('h3', {}, 'How it works')),
    el('div', {class: 'mgrid notes'}, ...notes)));
}

// Called on every view or network change and after static data loads; renders only while visible.
export function mountModel(root, state) {
  if (state.view !== 'model') return;
  if (!state.loaded || !isTrained(state.model)) {
    root.replaceChildren(el('p', {class: 'coming'}, state.loaded ? NOT_TRAINED : 'Loading…'));
    return;
  }
  render(root, state);
}

// After each live load: swap only the track card, so focus elsewhere in the view survives the refresh.
export function mountTrack(root, state) {
  if (state.view !== 'model' || !state.loaded || !isTrained(state.model)) return;
  root.querySelector('.mtrack')?.replaceWith(trackCard(state));
}
