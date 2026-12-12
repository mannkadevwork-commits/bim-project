/**
 * Stable fingerprint for an authored room outline.
 *
 * Ring start-index and winding direction do not affect the fingerprint, while
 * moving a vertex or changing a hole does. Coordinates are rounded to 1e-6 m
 * to ignore insignificant floating-point noise from IFC/2D transforms.
 */
const cleanCoordinate = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const rounded = Number(number.toFixed(6));
  return Object.is(rounded, -0) ? 0 : rounded;
};

function canonicalRing(points) {
  if (!Array.isArray(points) || points.length < 3) return null;
  const ring = points.map((point) => [cleanCoordinate(point?.x), cleanCoordinate(point?.z)]);
  if (ring.some(([x, z]) => x == null || z == null)) return null;

  const candidates = [];
  for (const ordered of [ring, [...ring].reverse()]) {
    for (let start = 0; start < ordered.length; start += 1) {
      const rotated = [...ordered.slice(start), ...ordered.slice(0, start)];
      candidates.push(JSON.stringify(rotated));
    }
  }
  candidates.sort();
  return candidates[0];
}

export function getRoomBoundaryFingerprint(boundary) {
  const outer = canonicalRing(boundary?.outer);
  if (!outer) return null;
  const holes = (Array.isArray(boundary?.holes) ? boundary.holes : [])
    .map(canonicalRing)
    .filter(Boolean)
    .sort();
  const source = JSON.stringify({ outer, holes });

  // FNV-1a 32-bit: deterministic compact change detection, not a security hash.
  let hash = 0x811c9dc5;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `room-boundary-v1-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
