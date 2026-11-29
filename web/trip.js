// Trip tab of the map panel: From/To points, nearby pick-up and drop-off stations, the cycling route on the map.
// Ranking and copy live in trip-logic.js, place search and routing in geo.js; this file is DOM and Leaflet glue.
import {el} from './dom.js';
import {NETWORKS, RISK_THRESHOLD} from './app-logic.js';
import {pickups, planDrops, estimateRide, fullValidated, chipText, pickFacts, dropFacts, rideText, basisNote,
  dropSubtitle, isDocked, shortName} from './trip-logic.js';
import {searchPlace, bikeRoute} from './geo.js';

const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const GEO_TIMEOUT_MS = 10000;
const LABEL = {a: 'From', b: 'To'};
const ll = (p) => [p.lat, p.lon];

// onChange: the summary or pick mode changed; onPicking(active): pick mode started or ended.
export function mountTrip(root, {map, getState, onSelect, onChange = () => {}, onPicking = () => {}}) {
  const pts = {a: null, b: null}; // {lat, lon, name}
  let picking = null; // 'a' or 'b' while the next map click sets that point
  let epoch = 0; // bumped by reset(); async results from an older epoch are dropped
  let fit = false; // fit the map to the plan once per new A or B
  const routes = new Map(); // "pickId>dropId" -> route, null while pending, false when routing failed

  // over the station canvas (overlay pane, 400) so the route stays visible; clicks pass through to the stations
  map.createPane('trip').style.zIndex = 450;
  map.getPane('trip').style.pointerEvents = 'none';
  const svg = L.svg({pane: 'trip'}); // own SVG renderer: a second canvas would catch the station clicks
  const lines = L.layerGroup().addTo(map);
  const pins = L.layerGroup().addTo(map);

  const hintText = el('span');
  const cancel = el('button', {type: 'button'}, 'Cancel');
  const hint = el('div', {class: 'trip-hint glass', role: 'status'}, hintText, cancel);
  hint.hidden = true;
  map.getContainer().parentElement.append(hint);
  cancel.addEventListener('click', () => setPicking(null));
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !picking) return;
    const f = fields[picking];
    setPicking(null);
    f.pin.focus();
  });

  // ---- From / To fields ----
  const fields = {};
  function field(end) {
    const input = el('input', {type: 'search', id: `trip-${end}`, placeholder: 'Search a place', autocomplete: 'off',
      enterkeyhint: 'search'});
    const form = el('form', {class: 'trip-search', role: 'search'}, input, el('button', {type: 'submit'}, 'Search'));
    const pin = el('button', {type: 'button', 'aria-pressed': 'false'}, 'Pick on map');
    const actions = el('div', {class: 'trip-actions'}, pin);
    const f = {input, pin, hits: el('ul', {class: 'trip-hits'}), msg: el('p', {class: 'trip-msg', role: 'status'}), ask: 0};
    fields[end] = f;
    form.addEventListener('submit', (e) => { e.preventDefault(); search(end); });
    pin.addEventListener('click', () => setPicking(picking === end ? null : end));
    input.addEventListener('input', () => { if (!input.value && pts[end]) { pts[end] = null; render(); } });
    if (end === 'a') {
      const locate = el('button', {type: 'button'}, 'Use my location');
      locate.addEventListener('click', useLocation);
      actions.append(locate);
    }
    return el('div', {class: 'trip-field'},
      el('div', {class: 'trip-label'}, el('span', {class: 'trip-badge', 'aria-hidden': 'true'}, end.toUpperCase()),
        el('label', {for: input.id}, LABEL[end])),
      form, actions, f.hits, f.msg);
  }

  function setPoint(end, p) {
    pts[end] = p;
    const f = fields[end];
    f.input.value = p.name;
    f.hits.replaceChildren();
    f.msg.textContent = '';
    fit = true;
    render();
  }

  async function search(end) {
    const f = fields[end];
    if (!f.input.value.trim()) return;
    const [e0, my] = [epoch, ++f.ask];
    f.hits.replaceChildren();
    f.msg.textContent = 'Searching…';
    const found = await searchPlace(f.input.value, NETWORKS.find((n) => n.id === getState().network));
    if (e0 !== epoch || my !== f.ask) return;
    f.msg.textContent = found.length ? '' : 'No place found';
    f.hits.replaceChildren(...found.map((p) => {
      const b = el('button', {type: 'button'}, el('span', {class: 'name'}, shortName(p.name)),
        el('span', {class: 'full'}, p.name));
      b.addEventListener('click', () => setPoint(end, {lat: p.lat, lon: p.lon, name: shortName(p.name)}));
      return el('li', {}, b);
    }));
  }

  function useLocation() {
    const f = fields.a;
    const e0 = epoch;
    const fail = () => { if (e0 === epoch) f.msg.textContent = 'Location not available'; };
    if (!navigator.geolocation) { fail(); return; }
    f.msg.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition((pos) => {
      if (e0 === epoch) setPoint('a', {lat: pos.coords.latitude, lon: pos.coords.longitude, name: 'My location'});
    }, fail, {timeout: GEO_TIMEOUT_MS, maximumAge: 60000});
  }

  // ---- Pick on map (a station marker click bubbles to the map with the station's position) ----
  function setPicking(end) {
    const changed = Boolean(end) !== Boolean(picking);
    picking = end;
    for (const k of ['a', 'b']) fields[k].pin.setAttribute('aria-pressed', k === end);
    map.getContainer().classList.toggle('picking', Boolean(end));
    hintText.textContent = end ? `Click the map to set ${LABEL[end]}` : '';
    hint.hidden = !end;
    map.off('click', onMapClick);
    if (end) map.on('click', onMapClick);
    if (changed) onPicking(Boolean(end));
    onChange();
  }
  function onMapClick(e) {
    const end = picking;
    if (!end) return;
    setPicking(null);
    setPoint(end, {lat: e.latlng.lat, lon: e.latlng.lng, name: 'Point on map'});
  }

  const swap = el('button', {type: 'button', class: 'trip-swap'}, '⇅ Swap');
  swap.addEventListener('click', () => {
    [pts.a, pts.b] = [pts.b, pts.a];
    for (const k of ['a', 'b']) {
      fields[k].input.value = pts[k]?.name ?? '';
      fields[k].hits.replaceChildren();
      fields[k].msg.textContent = '';
    }
    fit = true;
    render();
  });

  const out = el('div', {class: 'trip-out'});
  root.append(field('a'), swap, field('b'), out);

  // ---- Plan ----
  const key = (a, b) => `${a.id}>${b.id}`;
  function plan(st) {
    const th = (t) => st.model?.targets?.[t]?.threshold ?? RISK_THRESHOLD;
    const picks = pickups(pts.a, st.stations, st.risks, th('empty'));
    if (!pts.b) return {picks};
    const net = st.profiles?.[st.network];
    const validated = fullValidated(st.model, st.network);
    const docked = (s) => isDocked(s, net); // the same rule dropoffs() ranks by
    const drops = (pick, rideTo) => planDrops(pts.b, pick, st.stations, st.risks, net, th('full'), validated, new Date(), rideTo);
    if (!picks.length) {
      // no bike near A: still list the drop-offs near B, timed by a straight ride from A; no route, no ride block
      const d = drops({station: pts.a, walkMin: 0}, (s) => estimateRide(pts.a, s));
      return {picks, validated, docked, drops: d.drops, minutesAhead: d.minutesAhead, ride: null, end: null};
    }
    const pick = picks[0];
    const d = drops(pick, (s) => routes.get(key(pick.station, s)) || estimateRide(pick.station, s));
    if (d.end && !routes.has(key(pick.station, d.end))) requestRoute(pick.station, d.end);
    return {picks, pick: pick.station, validated, docked, ...d};
  }

  function requestRoute(a, b) {
    const k = key(a, b);
    const e0 = epoch;
    routes.set(k, null);
    bikeRoute(a, b).then((r) => {
      if (e0 !== epoch) return;
      routes.set(k, r ?? false);
      render();
    });
  }

  function candidate(c, facts, kind, best) {
    const chip = chipText(c.label);
    const b = el('button', {type: 'button', class: best ? 'trip-cand best' : 'trip-cand', 'data-id': `${kind}:${c.station.id}`},
      el('span', {class: 'name'}, c.station.name),
      el('span', {class: `chip ${kind} ${chip.replace(' ', '-')}`}, chip),
      el('span', {class: 'facts'}, facts, best ? el('span', {class: 'tag'}, 'best') : ''));
    b.addEventListener('click', () => onSelect(c.station.id));
    return el('li', {}, b);
  }

  function leg(title, items, facts, kind, emptyText, note) {
    const sub = kind === 'empty' ? 'Chance of running out of bikes in the next 30 minutes' : dropSubtitle(items);
    return el('section', {class: 'trip-leg'},
      el('h3', {}, title),
      ...(sub ? [el('p', {class: 'muted'}, sub)] : []),
      items.length ? el('ol', {class: 'trip-list'}, ...items.map((c, i) => candidate(c, facts(c), kind, i === 0)))
        : el('p', {class: 'trip-empty'}, emptyText),
      ...(note ? [el('p', {class: 'trip-note'}, note)] : []));
  }

  function sections(p) {
    const nodes = [leg('Pick up', p.picks, pickFacts, 'empty', 'No station with a bike within 800 m')];
    if (!('drops' in p)) return nodes;
    if (p.ride) {
      nodes.push(el('div', {class: 'trip-ride'},
        el('div', {}, el('strong', {}, rideText(p.ride)), p.ride.estimate ? el('span', {class: 'tag'}, 'estimate') : ''),
        el('p', {class: 'muted'}, `About ${p.minutesAhead} min to the drop-off, walk included`)));
    }
    nodes.push(leg('Drop off', p.drops, (c) => dropFacts(c, p.docked(c.station)), 'full',
      'No station with a free dock within 800 m', basisNote(p.drops, p.validated)));
    return nodes;
  }

  function render() {
    const st = getState();
    const p = pts.a && st.stations.length ? plan(st) : null;
    // the rebuild (every live refresh, every route) would otherwise drop keyboard focus to <body>
    const focusedId = out.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    out.replaceChildren(...(p ? sections(p)
      : [el('p', {class: 'muted trip-intro'}, pts.a ? 'Waiting for live station data…'
        : 'Set From to find a bike nearby. Add To for the ride and a station to leave the bike.')]));
    if (focusedId) [...out.querySelectorAll('.trip-cand')].find((b) => b.dataset.id === focusedId)?.focus();
    draw(p);
    onChange();
  }

  function draw(p) {
    pins.clearLayers();
    lines.clearLayers();
    for (const end of ['a', 'b']) {
      if (!pts[end]) continue;
      L.marker(ll(pts[end]), {interactive: false, keyboard: false, icon: L.divIcon({className: 'trip-pin',
        html: `<span>${end.toUpperCase()}</span>`, iconSize: [28, 28], iconAnchor: [14, 14]})}).addTo(pins);
    }
    const walk = (a, b) => L.polyline([ll(a), ll(b)], {renderer: svg, className: 'trip-walk', interactive: false})
      .addTo(lines);
    const bounds = [pts.a, pts.b, ...(p?.picks ?? []).map((c) => c.station)].filter(Boolean).map(ll);
    if (p?.picks.length) walk(pts.a, p.picks[0].station);
    let pending = false;
    if (p?.end) {
      pending = routes.get(key(p.pick, p.end)) === null;
      walk(p.end, pts.b);
      const coords = p.ride.estimate ? [ll(p.pick), ll(p.end)] : p.ride.coords;
      L.polyline(coords, {renderer: svg, className: 'trip-glow', interactive: false}).addTo(lines);
      L.polyline(coords, {renderer: svg, className: p.ride.estimate ? 'trip-route estimate' : 'trip-route',
        interactive: false}).addTo(lines);
      bounds.push(...coords);
    }
    if (fit && bounds.length && !pending) {
      fit = false;
      map.fitBounds(bounds, {...padding(), maxZoom: 16, animate: !REDUCED});
    }
  }

  // keep the plan clear of the panel: the floating card on the right (desktop) or the open bottom sheet (phone)
  function padding() {
    const panel = root.closest('.panel');
    const pos = getComputedStyle(panel).position;
    const box = map.getContainer().getBoundingClientRect(), p = panel.getBoundingClientRect();
    const right = pos === 'absolute' ? Math.max(0, box.right - p.left) : 0;
    const below = pos === 'fixed' && panel.classList.contains('open') ? Math.max(0, box.bottom - p.top) : 0;
    return {paddingTopLeft: [24, 24], paddingBottomRight: [24 + right, 24 + Math.max(below, right ? 72 : 0)]}; // 72: legend
  }

  render();
  return {
    reset() {
      epoch++;
      pts.a = pts.b = null;
      routes.clear();
      fit = false;
      for (const f of Object.values(fields)) {
        f.input.value = '';
        f.hits.replaceChildren();
        f.msg.textContent = '';
      }
      setPicking(null);
      render();
    },
    refresh: render,
    isPicking: () => picking != null,
    summary() {
      if (picking) return hintText.textContent;
      if (pts.a && pts.b) return `${pts.a.name} → ${pts.b.name}`;
      return pts.a ? `Near ${pts.a.name}` : 'Plan a trip';
    },
  };
}
