const clamp = (value, min, max, fallback) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback;
};

const normalizeHex = (value, fallback) => {
  const normalized = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(normalized) ? normalized.toUpperCase() : fallback;
};

const normalizeLayout = (value) => ['grid', 'brick', 'herringbone'].includes(String(value).toLowerCase())
  ? String(value).toLowerCase()
  : 'grid';

const normalizeAlignment = (value) => ['center', 'corner', 'custom'].includes(String(value).toLowerCase())
  ? String(value).toLowerCase()
  : 'center';

export function normalizeFloorTileSettings(settings = {}) {
  const repeat = Array.isArray(settings.repeat) ? settings.repeat : [2, 2];
  const tileSize = settings.tileSizeMm && typeof settings.tileSizeMm === 'object' ? settings.tileSizeMm : {};
  const origin = settings.originMm && typeof settings.originMm === 'object' ? settings.originMm : {};
  const offset = clamp(settings.brickOffset, 0.25, 0.5, 0.5);
  const brickOffset = [0.25, 1 / 3, 0.5].reduce((best, candidate) =>
    Math.abs(candidate - offset) < Math.abs(best - offset) ? candidate : best, 0.5);
  return {
    version: 2,
    layout: normalizeLayout(settings.layout || settings.pattern),
    tileSizeMm: {
      width: clamp(tileSize.width, 50, 3000, 600),
      length: clamp(tileSize.length, 50, 5000, 600),
    },
    groutWidthMm: clamp(settings.groutWidthMm, 0, 30, 3),
    groutColor: normalizeHex(settings.groutColor, '#D8D5CE'),
    brickOffset,
    uvRotation: clamp(settings.uvRotation, -180, 180, 0),
    repeat: [clamp(repeat[0], 0.25, 64, 2), clamp(repeat[1], 0.25, 64, 2)],
    alignment: normalizeAlignment(settings.alignment),
    originMm: {
      x: clamp(origin.x, -100000, 100000, 0),
      z: clamp(origin.z, -100000, 100000, 0),
    },
    tilePatternTextureSrc: typeof settings.tilePatternTextureSrc === 'string' ? settings.tilePatternTextureSrc : null,
    tilePatternSourceTextureSrc: typeof settings.tilePatternSourceTextureSrc === 'string' ? settings.tilePatternSourceTextureSrc : null,
    tilePatternLayoutKey: typeof settings.tilePatternLayoutKey === 'string' ? settings.tilePatternLayoutKey : null,
  };
}

export function getFloorTileSettingsKey(settingsInput = {}) {
  const settings = normalizeFloorTileSettings({ ...settingsInput, tilePatternTextureSrc: null, tilePatternSourceTextureSrc: null, tilePatternLayoutKey: null });
  return JSON.stringify({
    layout: settings.layout,
    tileSizeMm: settings.tileSizeMm,
    groutWidthMm: settings.groutWidthMm,
    groutColor: settings.groutColor,
    brickOffset: settings.brickOffset,
    uvRotation: settings.uvRotation,
    alignment: settings.alignment,
    originMm: settings.originMm,
  });
}

export function isFloorTilePatternCurrent(settingsInput = {}, sourceTextureSrc = null) {
  const settings = normalizeFloorTileSettings(settingsInput);
  return Boolean(
    settings.tilePatternTextureSrc
    && sourceTextureSrc
    && settings.tilePatternSourceTextureSrc === sourceTextureSrc
    && settings.tilePatternLayoutKey === getFloorTileSettingsKey(settings),
  );
}

export function getFloorTilePatternPeriodMm(settings = {}) {
  const normalized = normalizeFloorTileSettings(settings);
  const width = normalized.tileSizeMm.width;
  const length = normalized.tileSizeMm.length;
  const grout = normalized.groutWidthMm;
  const stepX = width + grout;
  const stepZ = length + grout;

  if (normalized.layout === 'brick') {
    const rows = normalized.brickOffset === 0.25 ? 4 : normalized.brickOffset === 1 / 3 ? 3 : 2;
    return { width: stepX * rows, length: stepZ * rows, rows, columns: rows };
  }

  if (normalized.layout === 'herringbone') {
    const shortSide = Math.min(width, length);
    const block = (shortSide + grout) * 4;
    return { width: block, length: block, rows: 4, columns: 4 };
  }

  return { width: stepX, length: stepZ, rows: 1, columns: 1 };
}

export function getFloorTileRepeatForBounds(bounds, settings = {}) {
  const period = getFloorTilePatternPeriodMm(settings);
  if (!bounds || bounds.length < 6) return [1, 1];
  const width = Math.max(0, Number(bounds[3]) - Number(bounds[0]));
  const depth = Math.max(0, Number(bounds[5]) - Number(bounds[2]));
  return [
    width / Math.max(period.width / 1000, 1e-6),
    depth / Math.max(period.length / 1000, 1e-6),
  ];
}

const HERRINGBONE_CELLS = [
  ['a', 'a', 'b', 'c'],
  ['d', 'e', 'b', 'c'],
  ['d', 'e', 'f', 'f'],
  ['g', 'g', 'h', 'h'],
];

const rotatePoint = (x, z, angle) => {
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  return { x: x * cosine - z * sine, z: x * sine + z * cosine };
};

const intersects = (a, b) => a.maxX > b.minX && a.minX < b.maxX && a.maxZ > b.minZ && a.minZ < b.maxZ;

function getPoint(point) {
  if (Array.isArray(point) && point.length >= 2) {
    const x = Number(point[0]);
    const z = Number(point[1]);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  }
  if (!point || typeof point !== 'object') return null;
  const x = Number(point.x);
  const z = Number(point.z ?? point.y);
  return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
}

function normalizeRing(ring) {
  if (!Array.isArray(ring)) return [];
  const points = ring.map(getPoint).filter(Boolean);
  if (points.length > 1) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.z - last.z) < 1e-9) points.pop();
  }
  const compact = [];
  points.forEach((point) => {
    const previous = compact[compact.length - 1];
    if (!previous || Math.hypot(point.x - previous.x, point.z - previous.z) > 1e-9) compact.push(point);
  });
  return compact.length >= 3 ? compact : [];
}

export function normalizeFloorBoundary(input) {
  if (!input) return null;
  const source = input.boundary && typeof input.boundary === 'object' ? input.boundary : input;
  const outer = normalizeRing(source.outer || source.points || source.polygon || source);
  if (outer.length < 3) return null;
  const holes = (Array.isArray(source.holes) ? source.holes : [])
    .map(normalizeRing)
    .filter((ring) => ring.length >= 3);
  return { outer, holes };
}

export function getFloorBoundaryBounds(input) {
  const boundary = normalizeFloorBoundary(input);
  if (!boundary) return null;
  const xs = boundary.outer.map((point) => point.x);
  const zs = boundary.outer.map((point) => point.z);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  if (!(maxX > minX && maxZ > minZ)) return null;
  return { minX, minZ, maxX, maxZ };
}

function getBounds(bounds) {
  if (Array.isArray(bounds) && bounds.length >= 6) {
    return { minX: Number(bounds[0]), minZ: Number(bounds[2]), maxX: Number(bounds[3]), maxZ: Number(bounds[5]) };
  }
  if (bounds && typeof bounds === 'object') {
    if (bounds.outer || bounds.points || bounds.polygon || bounds.boundary) return getFloorBoundaryBounds(bounds);
    return { minX: Number(bounds.minX), minZ: Number(bounds.minZ), maxX: Number(bounds.maxX), maxZ: Number(bounds.maxZ) };
  }
  return null;
}

function resolveOrigin(bounds, settings) {
  if (settings.alignment === 'corner') return { x: bounds.minX, z: bounds.minZ };
  if (settings.alignment === 'custom') return { x: bounds.minX + settings.originMm.x / 1000, z: bounds.minZ + settings.originMm.z / 1000 };
  return { x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2 };
}

function getLocalBounds(bounds, origin, angle) {
  const corners = [
    [bounds.minX, bounds.minZ],
    [bounds.minX, bounds.maxZ],
    [bounds.maxX, bounds.minZ],
    [bounds.maxX, bounds.maxZ],
  ].map(([x, z]) => rotatePoint(x - origin.x, z - origin.z, -angle));
  return {
    minX: Math.min(...corners.map((point) => point.x)),
    maxX: Math.max(...corners.map((point) => point.x)),
    minZ: Math.min(...corners.map((point) => point.z)),
    maxZ: Math.max(...corners.map((point) => point.z)),
  };
}

function rotateTile(tile, origin, angle) {
  const localCenter = { x: tile.x + tile.width / 2, z: tile.z + tile.depth / 2 };
  const rotatedCenter = rotatePoint(localCenter.x, localCenter.z, angle);
  const center = { x: origin.x + rotatedCenter.x, z: origin.z + rotatedCenter.z };
  const tileAngle = (Number(tile.rotation) || 0) * Math.PI / 180 + angle;
  const corners = [
    [-tile.width / 2, -tile.depth / 2],
    [tile.width / 2, -tile.depth / 2],
    [tile.width / 2, tile.depth / 2],
    [-tile.width / 2, tile.depth / 2],
  ].map(([x, z]) => {
    const point = rotatePoint(x, z, tileAngle);
    return { x: center.x + point.x, z: center.z + point.z };
  });
  const xs = corners.map((point) => point.x);
  const zs = corners.map((point) => point.z);
  return {
    ...tile,
    x: Math.min(...xs),
    z: Math.min(...zs),
    center,
    bounds: { minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) },
    corners,
    rotation: tileAngle * 180 / Math.PI,
  };
}

function createTile(column, row, x, z, width, depth, rotation) {
  return { id: `tile-${column}-${row}`, column, row, x, z, width, depth, rotation };
}

function buildGridTiles(localBounds, tileWidth, tileLength, grout, origin, angle, cap) {
  const stepX = tileWidth + grout;
  const stepZ = tileLength + grout;
  const startColumn = Math.floor(localBounds.minX / stepX) - 1;
  const endColumn = Math.ceil(localBounds.maxX / stepX) + 1;
  const startRow = Math.floor(localBounds.minZ / stepZ) - 1;
  const endRow = Math.ceil(localBounds.maxZ / stepZ) + 1;
  const tiles = [];
  for (let row = startRow; row <= endRow && tiles.length < cap; row += 1) {
    for (let column = startColumn; column <= endColumn && tiles.length < cap; column += 1) {
      const tile = createTile(column, row, column * stepX, row * stepZ, tileWidth, tileLength, 0);
      if (intersects({ minX: tile.x, minZ: tile.z, maxX: tile.x + tile.width, maxZ: tile.z + tile.depth }, localBounds)) {
        tiles.push(rotateTile(tile, origin, angle));
      }
    }
  }
  return { tiles, periodX: stepX, periodZ: stepZ, warnings: [] };
}

function buildBrickTiles(localBounds, tileWidth, tileLength, grout, offset, origin, angle, cap) {
  const stepX = tileWidth + grout;
  const stepZ = tileLength + grout;
  const rowsPerCycle = offset === 0.25 ? 4 : offset === 1 / 3 ? 3 : 2;
  const startRow = Math.floor(localBounds.minZ / stepZ) - 1;
  const endRow = Math.ceil(localBounds.maxZ / stepZ) + 1;
  const tiles = [];
  for (let row = startRow; row <= endRow && tiles.length < cap; row += 1) {
    const phase = ((row % rowsPerCycle) + rowsPerCycle) % rowsPerCycle;
    const rowOffset = phase * offset * stepX;
    const startColumn = Math.floor((localBounds.minX - rowOffset) / stepX) - 1;
    const endColumn = Math.ceil((localBounds.maxX - rowOffset) / stepX) + 1;
    for (let column = startColumn; column <= endColumn && tiles.length < cap; column += 1) {
      const x = column * stepX + rowOffset;
      const z = row * stepZ;
      const tile = createTile(column, row, x, z, tileWidth, tileLength, 0);
      if (intersects({ minX: x, minZ: z, maxX: x + tileWidth, maxZ: z + tileLength }, localBounds)) {
        tiles.push(rotateTile(tile, origin, angle));
      }
    }
  }
  return { tiles, periodX: stepX * rowsPerCycle, periodZ: stepZ * rowsPerCycle, warnings: [] };
}

function buildHerringboneTiles(localBounds, tileWidth, tileLength, grout, origin, angle, cap) {
  const shortSide = Math.min(tileWidth, tileLength);
  const longSide = Math.max(tileWidth, tileLength);
  const warnings = [];
  if (Math.abs(longSide / shortSide - 2) > 0.02) {
    warnings.push('Herringbone requires a 2:1 tile aspect ratio. Set tile length to twice tile width, or use Grid or Brick.');
    return { tiles: [], warnings, periodX: 0, periodZ: 0 };
  }

  const cell = shortSide + grout;
  const block = cell * 4;
  const startBlockX = Math.floor(localBounds.minX / block) - 1;
  const endBlockX = Math.ceil(localBounds.maxX / block) + 1;
  const startBlockZ = Math.floor(localBounds.minZ / block) - 1;
  const endBlockZ = Math.ceil(localBounds.maxZ / block) + 1;
  const tileOrigins = new Map();
  HERRINGBONE_CELLS.forEach((line, row) => line.forEach((id, column) => {
    if (!tileOrigins.has(id)) tileOrigins.set(id, []);
    tileOrigins.get(id).push({ column, row });
  }));

  const tiles = [];
  for (let blockZ = startBlockZ; blockZ <= endBlockZ && tiles.length < cap; blockZ += 1) {
    for (let blockX = startBlockX; blockX <= endBlockX && tiles.length < cap; blockX += 1) {
      for (const [tileId, cells] of tileOrigins) {
        if (cells.length !== 2) continue;
        const first = cells[0];
        const second = cells[1];
        const horizontal = first.row === second.row;
        const centerX = (blockX * 4 + (first.column + second.column) / 2 + 0.5) * cell;
        const centerZ = (blockZ * 4 + (first.row + second.row) / 2 + 0.5) * cell;
        const halfWidth = (horizontal ? longSide : shortSide) / 2;
        const halfDepth = (horizontal ? shortSide : longSide) / 2;
        const localTileBounds = {
          minX: centerX - halfWidth,
          minZ: centerZ - halfDepth,
          maxX: centerX + halfWidth,
          maxZ: centerZ + halfDepth,
        };
        if (!intersects(localTileBounds, localBounds)) continue;
        const tile = createTile(
          blockX * 100 + first.column,
          blockZ * 100 + first.row,
          centerX - longSide / 2,
          centerZ - shortSide / 2,
          longSide,
          shortSide,
          horizontal ? 0 : 90,
        );
        tiles.push(rotateTile(tile, origin, angle));
        if (tiles.length >= cap) break;
      }
    }
  }
  return { tiles, warnings, periodX: block, periodZ: block };
}

function pointOnSegment(point, a, b, epsilon = 1e-9) {
  const cross = (point.z - a.z) * (b.x - a.x) - (point.x - a.x) * (b.z - a.z);
  if (Math.abs(cross) > epsilon) return false;
  const dot = (point.x - a.x) * (b.x - a.x) + (point.z - a.z) * (b.z - a.z);
  if (dot < -epsilon) return false;
  const lengthSquared = (b.x - a.x) ** 2 + (b.z - a.z) ** 2;
  return dot <= lengthSquared + epsilon;
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[j];
    const b = ring[i];
    if (pointOnSegment(point, a, b)) return true;
    const crosses = ((a.z > point.z) !== (b.z > point.z))
      && (point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x);
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInTile(point, tile) {
  return pointInRing(point, tile.corners || []);
}

function orientation(a, b, c) {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (((o1 > 1e-9 && o2 < -1e-9) || (o1 < -1e-9 && o2 > 1e-9))
    && ((o3 > 1e-9 && o4 < -1e-9) || (o3 < -1e-9 && o4 > 1e-9))) return true;
  return pointOnSegment(c, a, b) || pointOnSegment(d, a, b) || pointOnSegment(a, c, d) || pointOnSegment(b, c, d);
}

function segmentsProperlyIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return ((o1 > 1e-9 && o2 < -1e-9) || (o1 < -1e-9 && o2 > 1e-9))
    && ((o3 > 1e-9 && o4 < -1e-9) || (o3 < -1e-9 && o4 > 1e-9));
}

function pointInRingInterior(point, ring) {
  if (ring.some((a, index) => pointOnSegment(point, a, ring[(index + 1) % ring.length]))) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[j];
    const b = ring[i];
    const crosses = ((a.z > point.z) !== (b.z > point.z))
      && (point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x);
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInTileInterior(point, tile) {
  return pointInRingInterior(point, tile.corners || []);
}

function ringEdgesProperlyIntersectTile(ring, tile) {
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    for (let j = 0; j < tile.corners.length; j += 1) {
      const c = tile.corners[j];
      const d = tile.corners[(j + 1) % tile.corners.length];
      if (segmentsProperlyIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function ringEdgesIntersectTile(ring, tile) {
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    for (let j = 0; j < tile.corners.length; j += 1) {
      const c = tile.corners[j];
      const d = tile.corners[(j + 1) % tile.corners.length];
      if (segmentsIntersect(a, b, c, d)) return true;
    }
  }
  return false;
}

function pointInFloorBoundary(point, boundary) {
  return pointInRing(point, boundary.outer) && !boundary.holes.some((hole) => pointInRingInterior(point, hole));
}

function tileIntersectsBoundary(tile, boundary) {
  const entirelyInsideHole = boundary.holes.some((hole) => (
    tile.corners.every((point) => pointInRing(point, hole))
    && pointInRing(tile.center, hole)
    && !ringEdgesProperlyIntersectTile(hole, tile)
  ));
  if (entirelyInsideHole) return false;
  if (tile.corners.some((point) => pointInFloorBoundary(point, boundary))) return true;
  if (boundary.outer.some((point) => pointInTileInterior(point, tile))) return true;
  if (ringEdgesProperlyIntersectTile(boundary.outer, tile)) return true;
  if (pointInFloorBoundary(tile.center, boundary)) return true;
  return false;
}

function tileFullyInsideBoundary(tile, boundary) {
  if (!tile.corners.every((point) => pointInFloorBoundary(point, boundary))) return false;
  if (ringEdgesProperlyIntersectTile(boundary.outer, tile)) return false;
  for (const hole of boundary.holes) {
    if (pointInRingInterior(tile.center, hole) && !ringEdgesProperlyIntersectTile(hole, tile)) return false;
    if (hole.some((point) => pointInTileInterior(point, tile)) || ringEdgesProperlyIntersectTile(hole, tile)) return false;
  }
  return true;
}

function ringArea(ring) {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    area += a.x * b.z - b.x * a.z;
  }
  return Math.abs(area) / 2;
}

function getBoundaryArea(boundary) {
  if (!boundary) return null;
  return Math.max(0, ringArea(boundary.outer) - boundary.holes.reduce((sum, hole) => sum + ringArea(hole), 0));
}

export function buildFloorTileLayout(boundsInput, settingsInput = {}, options = {}) {
  const boundary = normalizeFloorBoundary(options.boundary || null);
  const bounds = getBounds(boundsInput) || (boundary ? getFloorBoundaryBounds(boundary) : null);
  if (!bounds || ![bounds.minX, bounds.minZ, bounds.maxX, bounds.maxZ].every(Number.isFinite) || bounds.maxX <= bounds.minX || bounds.maxZ <= bounds.minZ) {
    throw new TypeError('Valid floor bounds with positive width and depth are required.');
  }

  const settings = normalizeFloorTileSettings(settingsInput);
  const tileWidth = settings.tileSizeMm.width / 1000;
  const tileLength = settings.tileSizeMm.length / 1000;
  const grout = settings.groutWidthMm / 1000;
  const angle = settings.uvRotation * Math.PI / 180;
  const origin = resolveOrigin(bounds, settings);
  const localBounds = getLocalBounds(bounds, origin, angle);
  const cap = Math.max(1, Math.min(50000, Math.trunc(Number(options.maxTiles) || 12000)));

  let result;
  if (settings.layout === 'brick') {
    result = buildBrickTiles(localBounds, tileWidth, tileLength, grout, settings.brickOffset, origin, angle, cap);
  } else if (settings.layout === 'herringbone') {
    result = buildHerringboneTiles(localBounds, tileWidth, tileLength, grout, origin, angle, cap);
  } else {
    result = buildGridTiles(localBounds, tileWidth, tileLength, grout, origin, angle, cap);
  }

  const candidateTiles = result.tiles;
  const tiles = boundary
    ? candidateTiles.filter((tile) => tileIntersectsBoundary(tile, boundary))
    : candidateTiles;
  const decoratedTiles = tiles.map((tile) => ({
    ...tile,
    isPartial: boundary ? !tileFullyInsideBoundary(tile, boundary) : (
      tile.bounds.minX < bounds.minX - 1e-8
      || tile.bounds.minZ < bounds.minZ - 1e-8
      || tile.bounds.maxX > bounds.maxX + 1e-8
      || tile.bounds.maxZ > bounds.maxZ + 1e-8
    ),
  }));
  const fullTileCount = decoratedTiles.filter((tile) => !tile.isPartial).length;
  const edgeTileCount = decoratedTiles.length - fullTileCount;
  const rectangularArea = (bounds.maxX - bounds.minX) * (bounds.maxZ - bounds.minZ);
  const floorArea = boundary ? getBoundaryArea(boundary) : rectangularArea;
  const tileArea = decoratedTiles.reduce((sum, tile) => sum + tile.width * tile.depth, 0);

  return {
    version: 3,
    layout: settings.layout,
    bounds,
    boundary,
    origin,
    settings,
    periodMeters: { width: result.periodX, length: result.periodZ },
    tileCount: decoratedTiles.length,
    fullTileCount,
    edgeTileCount,
    floorAreaM2: floorArea,
    truncated: candidateTiles.length >= cap,
    warnings: result.warnings,
    estimatedCoverage: floorArea > 0 ? Math.min(1, tileArea / floorArea) : 0,
    tiles: decoratedTiles,
  };
}

export function mapFloorTileWorldUv(x, z, boundsInput, settingsInput = {}) {
  const bounds = getBounds(boundsInput);
  if (!bounds) return [0, 0];
  const settings = normalizeFloorTileSettings(settingsInput);
  const origin = resolveOrigin(bounds, settings);
  const angle = -settings.uvRotation * Math.PI / 180;
  const local = rotatePoint(Number(x) - origin.x, Number(z) - origin.z, angle);
  const period = getFloorTilePatternPeriodMm(settings);
  const u = local.x / Math.max(period.width / 1000, 1e-6);
  const v = 1 - local.z / Math.max(period.length / 1000, 1e-6);
  return [u, v];
}

function esc(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function svgSize(periodWidth, periodLength, maxDimension = 1024) {
  const longest = Math.max(periodWidth, periodLength, 1);
  return {
    width: Math.max(256, Math.round(maxDimension * periodWidth / longest)),
    height: Math.max(256, Math.round(maxDimension * periodLength / longest)),
  };
}

export function buildFloorTilePatternSvg(textureDataUri, settingsInput = {}, maxDimension = 1024) {
  if (!/^data:image\//i.test(String(textureDataUri || ''))) throw new TypeError('A data URL for the tile texture is required.');
  const settings = normalizeFloorTileSettings(settingsInput);
  const width = settings.tileSizeMm.width;
  const length = settings.tileSizeMm.length;
  const grout = settings.groutWidthMm;
  const stepX = width + grout;
  const stepZ = length + grout;
  const period = getFloorTilePatternPeriodMm(settings);
  const size = svgSize(period.width, period.length, maxDimension);
  const image = esc(textureDataUri);
  const background = `<rect x="0" y="0" width="${period.width}" height="${period.length}" fill="${settings.groutColor}"/>`;
  const clip = `<defs><clipPath id="floorClip"><rect x="0" y="0" width="${period.width}" height="${period.length}"/></clipPath></defs>`;
  const tileImage = (x, z, tileWidth, tileLength, rotation = 0) => {
    const cx = x + tileWidth / 2;
    const cz = z + tileLength / 2;
    return `<image href="${image}" x="${x}" y="${z}" width="${tileWidth}" height="${tileLength}" preserveAspectRatio="none" transform="rotate(${rotation} ${cx} ${cz})"/>`;
  };
  let tiles = '';

  if (settings.layout === 'grid') {
    tiles = tileImage(grout / 2, grout / 2, width, length);
  } else if (settings.layout === 'brick') {
    const rows = period.rows;
    for (let row = -1; row <= rows; row += 1) {
      const offset = (((row % rows) + rows) % rows) * settings.brickOffset * stepX;
      for (let column = -rows - 1; column <= rows * 2 + 1; column += 1) {
        tiles += tileImage(column * stepX + offset + grout / 2, row * stepZ + grout / 2, width, length);
      }
    }
  } else {
    const shortSide = Math.min(width, length);
    const block = (shortSide + grout) * 4;
    const layout = buildFloorTileLayout([0, 0, 0, block / 1000, 0, block / 1000], {
      ...settings,
      alignment: 'corner',
      originMm: { x: 0, z: 0 },
      uvRotation: 0,
    }, { maxTiles: 1200 });
    for (const tile of layout.tiles) {
      tiles += tileImage((tile.center.x - tile.width / 2) * 1000, (tile.center.z - tile.depth / 2) * 1000, tile.width * 1000, tile.depth * 1000, tile.rotation);
    }
  }

  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size.width}" height="${size.height}" viewBox="0 0 ${period.width} ${period.length}">${clip}${background}<g clip-path="url(#floorClip)">${tiles}</g></svg>`,
    width: size.width,
    height: size.height,
    periodMm: period,
    settings,
  };
}
