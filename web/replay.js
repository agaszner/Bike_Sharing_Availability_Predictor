// Time machine on the Live map: steps the markers through state.replay's frames. The panel keeps showing live data.
import {clockText, keepFrame} from './view-logic.js';
import {PLAY_ICON, PAUSE_ICON} from './flows.js';

const STEP_MS = 700;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

// paint(frame) recolours the map from a frame, paint(null) from live data; onOpen runs when the bar opens.
export function mountReplay(root, {getState, paint, onOpen}) {
  const btn = root.querySelector('#replay-open'), bar = root.querySelector('#replay');
  const play = bar.querySelector('.play'), icon = play.querySelector('path');
  const range = bar.querySelector('#replay-range'), time = bar.querySelector('.replay-time');
  let times = [], i = 0, timer = null;
  const onKey = (e) => { if (e.key === 'Escape') close(); }; // while open, wherever focus is (e.g. after a marker click)
  const count = () => getState().replay?.frames.length ?? 0;

  function show() {
    const {replay} = getState();
    times = replay.times;
    const t = clockText(times[i]);
    range.max = times.length - 1;
    range.value = i;
    range.setAttribute('aria-valuetext', t);
    time.textContent = t;
    play.setAttribute('aria-label', timer ? 'Pause' : 'Play');
    icon.setAttribute('d', timer ? PAUSE_ICON : PLAY_ICON);
    paint(replay.frames[i]);
  }
  function stop() {
    clearInterval(timer);
    timer = null;
  }
  function start() {
    if (i >= times.length - 1) i = 0;
    timer = setInterval(() => {
      i = Math.min(i + 1, times.length - 1);
      if (i === times.length - 1) stop();
      show();
    }, STEP_MS);
    show();
  }
  function open() {
    btn.hidden = true;
    bar.hidden = false;
    root.classList.add('replaying');
    onOpen?.();
    document.addEventListener('keydown', onKey);
    i = 0;
    times = getState().replay.times;
    if (REDUCED) show(); else start(); // no motion until asked for
    range.focus();
  }
  function close() {
    if (bar.hidden) return;
    const hadFocus = bar.contains(document.activeElement);
    stop();
    document.removeEventListener('keydown', onKey);
    bar.hidden = true;
    root.classList.remove('replaying');
    btn.hidden = count() < 2;
    paint(null);
    if (hadFocus && !btn.hidden) btn.focus();
  }
  // after each live load: keep the shown snapshot (or a valid index) while open, else just update the button
  function refresh() {
    if (bar.hidden) { btn.hidden = count() < 2; return; }
    if (count() < 2) { close(); return; }
    i = keepFrame(times, i, getState().replay.times);
    show();
  }

  btn.addEventListener('click', open);
  bar.querySelector('.replay-close').addEventListener('click', close);
  play.addEventListener('click', () => { if (timer) { stop(); show(); } else start(); });
  range.addEventListener('input', () => {
    stop();
    i = Number(range.value);
    show();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && timer) { stop(); show(); } });
  return {close, refresh};
}
