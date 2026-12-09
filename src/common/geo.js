// Geodesy on a nautical-mile-consistent sphere: 1 nm = 1 arc-minute of a great circle, so R = 1852 * 60 * 180 / pi.
// Spherical error against WGS-84 is up to about 0.3 % in distance, which is far inside the model's acoustic uncertainty.
// Conventions: latitude/longitude in degrees (north and east positive), bearings in degrees true clockwise from north, distances in metres.
export const EARTH_R = 1852 * 60 * 180 / Math.PI;
const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export const normBearing = b => ((b % 360) + 360) % 360;
export const normLon = l => ((l + 540) % 360) - 180;

export function distanceBearing(lat1, lon1, lat2, lon2) {            // great circle: { dist (m), bearing (deg true), backBearing }
  const p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lon2 - lon1) * D2R;
  const sd = Math.sin((p2 - p1) / 2), sl = Math.sin(dl / 2);
  const a = sd * sd + Math.cos(p1) * Math.cos(p2) * sl * sl;
  const dist = 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(a)));
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  const y2 = Math.sin(-dl) * Math.cos(p1), x2 = Math.cos(p2) * Math.sin(p1) - Math.sin(p2) * Math.cos(p1) * Math.cos(-dl);
  return { dist, bearing: normBearing(Math.atan2(y, x) * R2D), backBearing: normBearing(Math.atan2(y2, x2) * R2D) };
}
export function destination(lat, lon, bearingDeg, distM) {            // point reached by travelling distM on a bearing
  const p1 = lat * D2R, l1 = lon * D2R, th = bearingDeg * D2R, d = distM / EARTH_R;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(th));
  const l2 = l1 + Math.atan2(Math.sin(th) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 * R2D, lon: normLon(l2 * R2D) };
}
// Local tangent plane (azimuthal equidistant about an origin): x east, y north, metres. Distances and bearings from the origin are exact.
export function toLocal(lat0, lon0, lat, lon) {
  const { dist, bearing } = distanceBearing(lat0, lon0, lat, lon), b = bearing * D2R;
  return { x: dist * Math.sin(b), y: dist * Math.cos(b) };
}
export function fromLocal(lat0, lon0, x, y) {
  return destination(lat0, lon0, normBearing(Math.atan2(x, y) * R2D), Math.hypot(x, y));
}
