// Shared basemap for the Live map and Flows: OpenFreeMap's dark vector style, recoloured to the page's slate palette
// and drawn by MapLibre inside Leaflet. Without WebGL, MapLibre or the style, the raster OSM tiles darkened in CSS
// (.raster) stand in.
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';
const RASTER_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

// layer id -> paint overrides; ids from the OpenFreeMap "dark" style
const BG = '#0D1117', WATER = '#0B1C29', LABEL_HALO = 'rgba(13, 17, 23, .85)';
const PAINT = {
  background: {'background-color': BG},
  water: {'fill-color': WATER},
  waterway: {'line-color': WATER},
  landuse_residential: {'fill-color': '#131A23', 'fill-opacity': 0.6},
  landcover_wood: {'fill-color': '#0F1D1A'},
  landuse_park: {'fill-color': '#0F1D1A'},
  building: {'fill-color': '#151C26', 'fill-outline-color': '#1B2330'},
  highway_path: {'line-color': '#18202A'},
  highway_minor: {'line-color': '#1B2430'},
  highway_major_casing: {'line-color': '#273242'},
  highway_major_inner: {'line-color': '#1C2532'},
  highway_major_subtle: {'line-color': '#273242'},
  highway_motorway_casing: {'line-color': '#2D394A'},
  highway_motorway_inner: {'line-color': '#212B39'},
  highway_motorway_subtle: {'line-color': '#212B39'},
  railway: {'line-color': '#212A36'}, railway_transit: {'line-color': '#212A36'}, railway_minor: {'line-color': '#212A36'},
  railway_dashline: {'line-color': BG}, railway_transit_dashline: {'line-color': BG}, railway_minor_dashline: {'line-color': BG},
  'aeroway-runway': {'line-color': '#1E2733'}, 'aeroway-taxiway': {'line-color': '#18202A'},
  'aeroway-runway-casing': {'line-color': '#1E2733'}, 'aeroway-area': {'fill-color': '#141B24'},
  water_name: {'text-color': '#3C6680', 'text-halo-color': WATER},
  highway_name_other: {'text-color': '#4E5B6B', 'text-halo-color': BG},
  highway_name_motorway: {'text-color': '#56637A'},
};
const PLACE = {'text-color': '#7B8796', 'text-halo-color': LABEL_HALO};

export function restyle(style) {
  for (const layer of style.layers) {
    const extra = layer.id.startsWith('place_') ? PLACE : PAINT[layer.id];
    if (extra) layer.paint = {...layer.paint, ...extra};
    if (layer.paint) delete layer.paint['fill-pattern']; // the style's sprite lacks "wood-pattern"
  }
  return style;
}

const webgl = () => {
  try { return Boolean(document.createElement('canvas').getContext('webgl2')); } catch { return false; }
};

let style = null; // fetched once, shared by both maps
const loadStyle = () => (style ??= fetch(STYLE_URL).then((r) => (r.ok ? r.json() : null)).then((s) => s && restyle(s))
  .catch(() => null));

function raster(map) {
  map.getContainer().classList.add('raster');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: RASTER_ATTR}).addTo(map);
}

// extra: data-source credits added to the map's attribution next to the basemap's own
export function addBasemap(map, extra) {
  map.attributionControl.addAttribution(extra);
  if (!L.maplibreGL || !webgl()) { raster(map); return; }
  // the vector layer's attribution comes from the style (OpenFreeMap, OpenMapTiles, OpenStreetMap)
  loadStyle().then((s) => (s ? L.maplibreGL({style: s, interactive: false}).addTo(map) : raster(map)));
}
