// Rebalance tab of the map panel: one van run planned from the model's alerts, drawn on the map, and the model re-run
// on the moved counts for alerts before and after. Planning lives in rebalance-logic.js.
import {el} from './dom.js';
import {computeRiskMap, cityCounts, RISK_THRESHOLD} from './app-logic.js';
import {planRun, applyPlan, shiftHistory} from './rebalance-logic.js';
import {isTrained} from './view-logic.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const CAPACITIES = [10, 20, 30];
const REASON = {
  'no-alerts': 'No station has a "may run empty" alert right now, so there is nothing to fix.',
  'no-donors': 'No station has spare bikes to take: the van needs a station that may fill up, or one fuller than '
    + '70 % with a low risk of running empty.',
};
const ll = (s) => [s.lat, s.lon];

// onSelect(stationId) runs when a stop is clicked.
export function mountRebalance(root, {map, getState, onSelect}) {
  let capacity = 20, active = false, fit = false, plan = null;
  const layer = L.layerGroup();
  const route = L.svg({pane: 'trip'}); // the trip planner's pane: over the station canvas, clicks pass through

  const seg = el('div', {class: 'seg', role: 'group', 'aria-label': 'Van capacity'}, ...CAPACITIES.map((c) => {
    const b = el('button', {type: 'button', 'data-cap': c}, `${c} bikes`);
    b.addEventListener('click', () => { capacity = c; fit = true; render(); });
    return b;
  }));
  const out = el('div', {class: 'rb-out'});
  root.append(
    el('p', {class: 'muted rb-intro'}, 'One van run planned from the model: bikes go from stations with spare bikes to '
      + 'stations that may run empty, nearest first. Then the model is re-run on the moved counts.'),
    el('div', {class: 'rb-cap'}, el('span', {class: 'muted'}, 'Van holds'), seg), out);

  function render() {
    const s = getState();
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.cap) === capacity));
    const net = s.profiles?.[s.network];
    if (!s.stations.length || !isTrained(s.model) || !net) {
      plan = null;
      out.replaceChildren(el('p', {class: 'muted'}, s.failed ? 'Live data unavailable' : 'Waiting for the model and live data…'));
      draw();
      return;
    }
    plan = planRun(s.stations, s.risks, net, s.model, {capacity});
    if (!plan.stops.length) {
      out.replaceChildren(el('p', {class: 'trip-empty'}, REASON[plan.reason]));
      draw();
      return;
    }
    const after = computeRiskMap(applyPlan(s.stations, plan.stops, net), net, shiftHistory(s.latest, plan.stops, net),
      s.weather, s.model, s.risksAt ?? new Date(), RISK_THRESHOLD);
    const alerts = (risks, stations) => { const c = cityCounts(stations, risks); return c.empty + c.full; };
    const before = alerts(s.risks, s.stations), afterN = alerts(after, s.stations);
    const moved = plan.stops.filter((x) => x.action === 'pick').reduce((n, x) => n + x.n, 0);
    const focusedId = out.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    out.replaceChildren(
      el('div', {class: 'rb-result'},
        el('span', {class: 'label'}, 'Alerts in the city'),
        el('span', {class: 'big'}, `${before}`, el('span', {class: 'arrow', 'aria-hidden': 'true'}, ' → '), `${afterN}`),
        el('span', {class: 'muted'}, `${plan.stops.length} stops · ${moved} bikes moved · ${plan.km.toFixed(1)} km in straight lines`)),
      el('ol', {class: 'rb-stops'}, ...plan.stops.map((x, i) => {
        const b = el('button', {type: 'button', class: `rb-stop ${x.action}`, 'data-id': `${i}`},
          el('span', {class: 'rb-num'}, String(i + 1)),
          el('span', {class: 'rb-what'}, el('b', {}, `${x.action === 'pick' ? 'Pick up' : 'Drop'} ${x.n}`),
            el('span', {class: 'rb-name'}, x.station.name)));
        b.addEventListener('click', () => onSelect(x.station.id));
        return el('li', {}, b);
      })),
      el('p', {class: 'trip-note'}, 'The model re-run on the moved counts, with the last 30 minutes\' changes as '
        + 'observed. It is the model\'s opinion of the new counts, not a promise; riders keep moving bikes meanwhile.'));
    if (focusedId) out.querySelector(`[data-id="${focusedId}"]`)?.focus();
    draw();
  }

  function draw() {
    layer.clearLayers();
    if (!active || !plan?.stops.length) { layer.remove(); return; }
    const coords = plan.stops.map((x) => ll(x.station));
    L.polyline(coords, {renderer: route, className: REDUCED ? 'rb-route' : 'rb-route moving', interactive: false})
      .addTo(layer);
    plan.stops.forEach((x, i) => L.marker(ll(x.station), {interactive: false, keyboard: false,
      icon: L.divIcon({className: `rb-pin ${x.action}`, html: `<span>${i + 1}</span>`, iconSize: [24, 24],
        iconAnchor: [12, 12]})}).addTo(layer));
    layer.addTo(map);
    if (fit) {
      fit = false;
      map.fitBounds(coords, {...padding(), maxZoom: 15, animate: !REDUCED});
    }
  }

  // keep the run clear of the floating panel (desktop) or the open bottom sheet (phone), as the trip planner does
  function padding() {
    const panel = root.closest('.panel');
    const pos = getComputedStyle(panel).position;
    const box = map.getContainer().getBoundingClientRect(), p = panel.getBoundingClientRect();
    const right = pos === 'absolute' ? Math.max(0, box.right - p.left) : 0;
    const below = pos === 'fixed' && panel.classList.contains('open') ? Math.max(0, box.bottom - p.top) : 0;
    return {paddingTopLeft: [32, 32], paddingBottomRight: [32 + right, 32 + Math.max(below, right ? 72 : 0)]};
  }

  return {
    show(on) {
      if (on && !active) fit = true;
      active = on;
      render();
    },
    refresh: () => { if (active) render(); },
    reset: () => { plan = null; fit = true; layer.clearLayers(); layer.remove(); },
    summary: () => (plan?.stops.length ? `Van run: ${plan.stops.length} stops` : 'Rebalance'),
  };
}
