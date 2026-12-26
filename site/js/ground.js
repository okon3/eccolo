// Every coordinate is in metres east and north of Piazza Maggiore: a flat map is good enough for two provinces.
const ORIGIN = { lat: 44.49381, lon: 11.34302 };
const NORTH = 111_130, EAST = 111_320 * Math.cos((44.6 * Math.PI) / 180);
export const toMetres = (lat, lon) => ({ x: (lon - ORIGIN.lon) * EAST, y: (lat - ORIGIN.lat) * NORTH });
