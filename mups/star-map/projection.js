// ============================================================
// Star Map — projection.js — Spherical projection math
// ============================================================
// Depends on globals (defined in app.js, loaded after this file):
//   view, canvas, horizonLock, observer
// Sphere coordinates: x = cos(dec) cos(ra), y = sin(dec), z = cos(dec) sin(ra).
// The view looks at the sky from the inside: with north up, east (larger RA) is on the LEFT.

// ---- RA/Dec -> unit sphere ----
function raDecToSphere(ra_h, dec_deg) {
  const ra = ra_h * (2 * Math.PI / 24);
  const dec = dec_deg * (Math.PI / 180);
  return [Math.cos(dec) * Math.cos(ra), Math.sin(dec), Math.cos(dec) * Math.sin(ra)];
}

// ---- Projection scale from FOV ----
function getProjectionScale() {
  const fovRad = view.fov * Math.PI / 180;
  return Math.min(canvas.clientWidth, canvas.clientHeight) / (2 * Math.tan(fovRad / 2));
}

// ---- Celestial -> local horizon frame (used in horizon-lock mode) ----
// Local frame: x = East, y = Zenith (up), z = North.
function celestialToLocal(px, py, pz) {
  const lstRad = computeLST() * Math.PI / 180;
  const latRad = observer.lat * Math.PI / 180;
  const cosLat = Math.cos(latRad), sinLat = Math.sin(latRad);
  const cosLST = Math.cos(lstRad), sinLST = Math.sin(lstRad);
  return [
    -sinLST * px + cosLST * pz,
     cosLat * cosLST * px + sinLat * py + cosLat * sinLST * pz,
    -sinLat * cosLST * px + cosLat * py - sinLat * sinLST * pz
  ];
}
// View (lon, lat) in horizon-lock mode for a given altitude/azimuth (degrees)
function localViewFromAltAz(alt, az) { return { lon: Math.PI / 2 - az * Math.PI / 180, lat: alt * Math.PI / 180 }; }

// ---- Sphere coordinates -> screen pixel coordinates ----
function sphereToScreen(px, py, pz) {
  if (typeof horizonLock !== 'undefined' && horizonLock) [px, py, pz] = celestialToLocal(px, py, pz);
  const cosLon = Math.cos(view.lon), sinLon = Math.sin(view.lon);
  const cosLat = Math.cos(view.lat), sinLat = Math.sin(view.lat);
  // Look-at rotation: maps the view direction (lon, lat) to +Z; x grows to the RIGHT as lon grows (so RA grows to the left)
  const x2 =  sinLon * px - cosLon * pz;
  const y2 = -sinLat * cosLon * px + cosLat * py - sinLat * sinLon * pz;
  const z2 =  cosLat * cosLon * px + sinLat * py + cosLat * sinLon * pz;
  if (z2 <= 0.01) return null; // behind camera
  const scale = getProjectionScale();
  return [
    (x2 / (1 + z2)) * scale + canvas.clientWidth / 2,
    (-y2 / (1 + z2)) * scale + canvas.clientHeight / 2,
    z2
  ];
}

// ---- Sphere coordinates -> longitude/latitude ----
function sphereToLonLat(sx, sy, sz) {
  return { lon: Math.atan2(sz, sx), lat: Math.atan2(sy, Math.sqrt(sx * sx + sz * sz)) };
}
