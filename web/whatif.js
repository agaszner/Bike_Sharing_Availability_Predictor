// What-if bar on the Live map: re-runs the model at another hour or under other weather and recolours the markers
// through paint(frame), as the replay does. Logic lives in whatif-logic.js.
import {scenario, alertDelta, offsetLabel} from './whatif-logic.js';
import {RISK_THRESHOLD} from './app-logic.js';
import {isTrained} from './view-logic.js';

const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
// the model's training means of temperature, rain and wind (features 10-12) when there is no live weather
const meanWeather = (model) => {
  const m = (model.targets.empty ?? model.targets.full).mean;
  return {temp: m[10], precip: m[11], wind: m[12]};
};

// paint(frame) recolours the map from a frame, paint(null) from live data; onOpen runs when the bar opens.
export function mountWhatIf(root, {getState, paint, onOpen}) {
  const btn = root.querySelector('#whatif-open'), bar = root.querySelector('#whatif');
  const $ = (sel) => bar.querySelector(sel);
  const time = $('#wi-time'), rain = $('#wi-rain'), temp = $('#wi-temp');
  let wx = null; // scenario weather: the live (or mean) values until a slider moves
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const live = () => getState().weather ?? meanWeather(getState().model);
  const usable = () => {
    const s = getState();
    return s.stations.length > 0 && isTrained(s.model) && Boolean(s.profiles?.[s.network]);
  };

  function reset() {
    wx = {...live()};
    time.value = 0;
    rain.value = Math.min(5, Math.round(wx.precip * 2) / 2);
    temp.value = Math.round(wx.temp);
  }

  function render() {
    const s = getState();
    const now = s.risksAt ?? new Date();
    const offsetH = Number(time.value);
    $('#wi-time-out').textContent = offsetLabel(offsetH, now);
    $('#wi-rain-out').textContent = `${wx.precip.toFixed(1)} mm/h`;
    $('#wi-temp-out').textContent = `${Math.round(wx.temp)} °C`;
    time.setAttribute('aria-valuetext', offsetLabel(offsetH, now));
    const risks = scenario(s.stations, s.profiles[s.network], s.latest, s.model, {offsetH, weather: wx}, now,
      RISK_THRESHOLD);
    paint(new Map(s.stations.map((st) => [st.id, {risk: risks.get(st.id).risk, bikes: st.bikes}])));
    const d = alertDelta(s.stations, s.risks, risks);
    $('#wi-delta').textContent = `Alerts ${d.before} → ${d.after} · may run empty ${signed(d.empty)}`
      + ` · may fill up ${signed(d.full)}`;
  }

  function open() {
    if (!usable()) return;
    onOpen?.();
    btn.hidden = true;
    bar.hidden = false;
    root.classList.add('replaying');
    document.addEventListener('keydown', onKey);
    reset();
    render();
    time.focus();
  }
  function close() {
    if (bar.hidden) return;
    const hadFocus = bar.contains(document.activeElement);
    document.removeEventListener('keydown', onKey);
    bar.hidden = true;
    root.classList.remove('replaying');
    btn.hidden = !usable();
    paint(null);
    if (hadFocus) btn.focus();
  }
  // after each live load: keep the chosen scenario on the new counts while open, else just update the button
  function refresh() {
    if (bar.hidden) { btn.hidden = !usable(); return; }
    if (!usable()) { close(); return; }
    render();
  }

  btn.addEventListener('click', open);
  $('.wi-close').addEventListener('click', close);
  $('.wi-reset').addEventListener('click', () => { reset(); render(); });
  time.addEventListener('input', render);
  rain.addEventListener('input', () => { wx.precip = Number(rain.value); render(); });
  temp.addEventListener('input', () => { wx.temp = Number(temp.value); render(); });
  return {close, refresh};
}
