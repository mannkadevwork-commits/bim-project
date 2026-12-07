const MAX_ROOMS = 2000;
const MAX_WALLS = 10000;
const MAX_OPENINGS = 5000;
const MAX_RING_POINTS = 10000;
const MAX_COORDINATE_METRES = 1e7;

function isFiniteCoordinate(value) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE_METRES;
}

function validateRing(ring, label) {
  if (!Array.isArray(ring) || ring.length < 3 || ring.length > MAX_RING_POINTS) {
    return `${label} must contain between 3 and ${MAX_RING_POINTS} points.`;
  }
  for (let index = 0; index < ring.length; index += 1) {
    const point = ring[index];
    if (!point || !isFiniteCoordinate(point.x) || !isFiniteCoordinate(point.z)) {
      return `${label}[${index}] must contain finite metre coordinates x and z.`;
    }
  }
  return null;
}

/** Validate the persisted v1 sketch contract before writing a project snapshot. */
function validateSketchDocument(document) {
  if (document == null) return null;
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return 'sketchDocument must be a JSON object.';
  }
  if (document.schemaVersion !== 1) return 'Unsupported sketchDocument schemaVersion; expected version 1.';
  if (document.coordinateSystem !== 'hci-y-up-xz-horizontal') return 'Unsupported sketchDocument coordinateSystem.';
  if (document.units !== 'metre') return 'sketchDocument units must be metre.';

  const levels = document.levels ?? [];
  const rooms = document.rooms ?? [];
  const walls = document.walls ?? [];
  const openings = document.openings ?? [];
  if (![levels, rooms, walls, openings].every(Array.isArray)) {
    return 'sketchDocument levels, rooms, walls and openings must be arrays.';
  }
  if (levels.length > 100 || rooms.length > MAX_ROOMS || walls.length > MAX_WALLS || openings.length > MAX_OPENINGS) {
    return 'sketchDocument exceeds the supported geometry record limits.';
  }

  const levelIds = new Set();
  for (const level of levels) {
    if (!level || typeof level.id !== 'string' || !level.id.trim() || levelIds.has(level.id)) {
      return 'sketchDocument contains an invalid or duplicate level id.';
    }
    if (!isFiniteCoordinate(level.elevationY)) return `Level ${level.id} has an invalid elevationY.`;
    levelIds.add(level.id);
  }

  const roomIds = new Set();
  for (const room of rooms) {
    if (!room || typeof room.id !== 'string' || !room.id.trim() || roomIds.has(room.id)) {
      return 'sketchDocument contains an invalid or duplicate room id.';
    }
    const outerError = validateRing(room.boundary?.outer, `Room ${room.id} boundary.outer`);
    if (outerError) return outerError;
    const holes = room.boundary?.holes ?? [];
    if (!Array.isArray(holes) || holes.length > 100) return `Room ${room.id} has an invalid holes array.`;
    for (let index = 0; index < holes.length; index += 1) {
      const holeError = validateRing(holes[index], `Room ${room.id} boundary.holes[${index}]`);
      if (holeError) return holeError;
    }
    roomIds.add(room.id);
  }

  const wallIds = new Set();
  for (const wall of walls) {
    if (!wall || typeof wall.id !== 'string' || !wall.id.trim() || wallIds.has(wall.id)) {
      return 'sketchDocument contains an invalid or duplicate wall id.';
    }
    for (const endpoint of ['start', 'end']) {
      const point = wall[endpoint];
      if (!point || !isFiniteCoordinate(point.x) || !isFiniteCoordinate(point.z)) {
        return `Wall ${wall.id} has an invalid ${endpoint} point.`;
      }
    }
    if (typeof wall.thickness !== 'number' || !Number.isFinite(wall.thickness) || wall.thickness <= 0 ||
        typeof wall.height !== 'number' || !Number.isFinite(wall.height) || wall.height <= 0) {
      return `Wall ${wall.id} requires positive numeric thickness and height values.`;
    }
    if (wall.kind === 'arc' &&
        (typeof wall.radius !== 'number' || !Number.isFinite(wall.radius) || wall.radius <= 0 ||
         typeof wall.sweepRadians !== 'number' || !Number.isFinite(wall.sweepRadians) || Math.abs(wall.sweepRadians) < 1e-6)) {
      return `Arc wall ${wall.id} requires a positive radius and non-zero sweepRadians.`;
    }
    wallIds.add(wall.id);
  }

  const openingIds = new Set();
  for (const opening of openings) {
    if (!opening || typeof opening.id !== 'string' || !opening.id.trim() || openingIds.has(opening.id)) {
      return 'sketchDocument contains an invalid or duplicate opening id.';
    }
    if (typeof opening.hostWallId !== 'string' || !wallIds.has(opening.hostWallId)) {
      return `Opening ${opening.id} refers to a missing host wall.`;
    }
    if (![opening.offset, opening.width, opening.height].every((value) => typeof value === 'number' && Number.isFinite(value)) ||
        opening.offset < 0 || opening.width <= 0 || opening.height <= 0) {
      return `Opening ${opening.id} has invalid dimensions or offset.`;
    }
    openingIds.add(opening.id);
  }
  return null;
}

module.exports = { validateSketchDocument };
