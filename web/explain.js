// Why a station's risk is what it is: per-feature logistic contributions, grouped and put into plain words. Pure.
import {predict, features} from './predict.js';
import {RISK_THRESHOLD} from './app-logic.js';

const MIN_SIZE = 0.1;

// Features that describe the same thing share a group (named after its main feature); the group sum is ranked.
const GROUP = {
  bikes: 'stock', fill: 'stock', stock: 'stock', slots: 'dock_stock', dock_stock: 'dock_stock',
  base: 'base', d10: 'd30', d30: 'd30', drift: 'drift',
  hour_sin: 'hour_sin', hour_cos: 'hour_sin', is_weekend: 'hour_sin', temp: 'temp', precip: 'temp', wind: 'temp',
};

const count = (n, word) => `${Math.round(n)} ${Math.round(n) === 1 ? word : `${word}s`}`;
// [raises risk, keeps it safe] per target and group; a group missing for a target is not explained for it.
const TIME = ['Time of day', 'Time of day'], WEATHER = ['Weather', 'Weather'];
const PHRASES = {
  empty: {
    stock: [(v) => `Only ${count(v.bikes, 'bike')} left for how busy it is`, 'Plenty of bikes for how busy it is'],
    base: ['Often runs empty at this hour', 'Rarely runs empty at this hour'],
    d30: ['Lost bikes in the last 30 minutes', 'Gained bikes in the last 30 minutes'],
    drift: ['Bikes usually leave at this hour', 'Bikes usually arrive at this hour'],
    hour_sin: TIME, temp: WEATHER,
  },
  full: {
    dock_stock: [(v) => `Only ${count(v.slots, 'free dock')} left for how busy it is`,
      'Plenty of free docks for how busy it is'],
    base: ['Often fills up at this hour', 'Rarely fills up at this hour'],
    d30: ['Gained bikes in the last 30 minutes', 'Lost bikes in the last 30 minutes'],
    drift: ['Bikes usually arrive at this hour', 'Bikes usually leave at this hour'],
    hour_sin: TIME, temp: WEATHER,
  },
};

export function contributions(target, x) {
  return x.map((v, i) => target.coef[i] * (v - target.mean[i]) / target.std[i]);
}

export function reasons(target, targetName, names, x, n = 3) {
  const p = predict(target, x);
  if (p === null) return [];
  const up = p >= (target.threshold ?? RISK_THRESHOLD) / 2; // no tuned threshold: the 0.5 fallback
  const sums = {};
  contributions(target, x).forEach((c, i) => {
    const g = GROUP[names[i]];
    if (g && PHRASES[targetName][g]) sums[g] = (sums[g] ?? 0) + c;
  });
  const value = (f) => x[names.indexOf(f)];
  const v = {bikes: value('bikes'), slots: value('slots')};
  return Object.entries(sums)
    .filter(([, s]) => (up ? s : -s) >= MIN_SIZE)
    .sort((a, b) => (up ? b[1] - a[1] : a[1] - b[1]))
    .slice(0, n)
    .map(([g]) => {
      const text = PHRASES[targetName][g][up ? 0 : 1];
      return {feature: g, text: typeof text === 'function' ? text(v) : text};
    });
}

// Reasons for the target that sets the marker state ("empty" unless the station is flagged as filling up);
// [] when there is no prediction. Feature vector built as stationRisk builds it.
export function explainStation(input, model, risk) {
  if (!input || risk.state === 'off' || risk.state === 'unknown') return [];
  const name = risk.state === 'full' ? 'full' : 'empty';
  const t = model?.targets?.[name];
  if (!t || (name === 'full' ? risk.pFull : risk.pEmpty) == null) return [];
  const weather = input.weather ?? {temp: t.mean[10], precip: t.mean[11], wind: t.mean[12]};
  return reasons(t, name, model.features, features({...input, targetName: name, weather}));
}
