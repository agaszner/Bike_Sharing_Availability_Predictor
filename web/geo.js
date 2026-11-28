// Place search (Nominatim) and cycling routes (OSRM bike profile). Failures resolve to [] / null, never throw.
const TIMEOUT_MS = 6000;
const BOX_DEG = 0.15; // search box half-size around the city centre

export function parsePlaces(json) {
  if (!Array.isArray(json)) return [];
  return json.map((p) => ({name: p.display_name, lat: Number(p.lat), lon: Number(p.lon)}));
}

export function parseOsrm(json) {
  const r = json?.code === 'Ok' && json.routes?.[0];
  if (!r) return null;
  return {
    coords: (r.geometry?.coordinates ?? []).map(([lon, lat]) => [lat, lon]),
    minutes: Math.round(r.duration / 60),
    km: Math.round(r.distance / 100) / 10,
    estimate: false,
  };
}

// No custom headers: they would force a CORS preflight; the browser's Referer identifies us to Nominatim.
async function getJson(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {signal: ctl.signal});
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Call on submit only, never per keystroke (Nominatim usage policy).
export async function searchPlace(query, city) {
  const q = query.trim();
  if (!q) return [];
  const params = new URLSearchParams({
    format: 'jsonv2', limit: '5', q, 'accept-language': 'en', bounded: '1',
    viewbox: [city.lon - BOX_DEG, city.lat + BOX_DEG, city.lon + BOX_DEG, city.lat - BOX_DEG].map((d) => d.toFixed(4)).join(','),
  });
  return parsePlaces(await getJson(`https://nominatim.openstreetmap.org/search?${params}`));
}

export async function bikeRoute(a, b) {
  return parseOsrm(await getJson('https://routing.openstreetmap.de/routed-bike/route/v1/driving/'
    + `${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson`));
}
