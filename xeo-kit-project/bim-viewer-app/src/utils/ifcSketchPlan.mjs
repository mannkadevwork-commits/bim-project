import { sectionIfcMeshesAtY, toIfcSectionPath, formatIfcPathNumber } from './ifcMeshSection.mjs';

const finite = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));

function boundsFromPoints(points, fallbackBounds = null) {
  const valid = (Array.isArray(points) ? points : []).filter((point) => finite(point?.x) && finite(point?.z));
  if (valid.length < 2) return fallbackBounds;
  const minX = Math.min(...valid.map((point) => Number(point.x)));
  const maxX = Math.max(...valid.map((point) => Number(point.x)));
  const minZ = Math.min(...valid.map((point) => Number(point.z)));
  const maxZ = Math.max(...valid.map((point) => Number(point.z)));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxZ - minZ);
  const padding = Math.max(width, height) * 0.08 + 0.35;
  return {
    minX: minX - padding,
    maxX: maxX + padding,
    minZ: minZ - padding,
    maxZ: maxZ + padding,
    width: width + padding * 2,
    height: height + padding * 2,
  };
}

function footprintAsSection(items = []) {
  return items.map((item) => ({
    expressId: item.expressId,
    globalId: item.globalId || '',
    name: item.name || '',
    ifcType: item.ifcType || '',
    paths: [{ points: item.polygon, closed: true }],
    segments: item.polygon.map((point, index) => ({ a: point, b: item.polygon[(index + 1) % item.polygon.length] })),
  }));
}

/**
 * Builds a floor plan from real IFC mesh/plane intersections.
 * The mesh section is authoritative when triangle data is available. Legacy
 * convex-hull footprints remain a compatibility fallback for older previews.
 */
export function getIfcPlanForLevel(plan, levels = [], levelId = null) {
  if (!plan) return {
    wallFootprints: [], slabFootprints: [], wallSections: [], wallAdoptionSections: [], slabSections: [], wallSegments: [], hasWallGeometry: false, hasPreciseWallSections: false,
  };

  const orderedLevels = (Array.isArray(levels) ? levels : [])
    .filter((level) => finite(level?.elevationY))
    .map((level) => ({ ...level, elevationY: Number(level.elevationY) }))
    .sort((a, b) => a.elevationY - b.elevationY);
  const selectedLevel = orderedLevels.find((level) => String(level.id) === String(levelId)) || orderedLevels[0] || null;
  const floorY = selectedLevel ? selectedLevel.elevationY : 0;
  // A 1m horizontal cut avoids the floor slab and captures ordinary wall
  // thickness. It also includes actual door openings and window voids at that
  // height when those voids are present in the IFC triangulated geometry.
  const wallSliceY = floorY + 1;
  const wallSource = Array.isArray(plan.wallMeshes) ? plan.wallMeshes : [];
  const slabSource = Array.isArray(plan.slabMeshes) ? plan.slabMeshes : [];
  const nextLevel = orderedLevels.find((level) => level.elevationY > floorY + 1e-4);
  const levelTopY = nextLevel ? nextLevel.elevationY : floorY + 3.5;
  const wallFootprints = (Array.isArray(plan.wallFootprints) ? plan.wallFootprints : [])
    .filter((item) => (!finite(item.minY) || Number(item.minY) <= wallSliceY + 0.35)
      && (!finite(item.maxY) || Number(item.maxY) >= wallSliceY - 0.35));
  const slabFootprints = (Array.isArray(plan.slabFootprints) ? plan.slabFootprints : [])
    .filter((item) => (!finite(item.minY) || Number(item.minY) <= floorY + 0.35)
      && (!finite(item.maxY) || Number(item.maxY) >= floorY - 0.35));

  let wallSections = [];
  let wallAdoptionSections = [];
  let wallSegments = [];
  let slabSections = [];
  if (wallSource.length) {
    const section = sectionIfcMeshesAtY(wallSource, wallSliceY, { tolerance: 0.001, epsilon: 1e-6 });
    wallSections = section.sections;
    wallSegments = section.segments;

    // A fixed 1m plan cut is ideal for displaying door/window gaps, but it is
    // not sufficient for adoption: lintels and window sills may sit above or
    // below that plane. Build a second, per-element section at each solid's
    // own vertical midpoint. This section is used only to inspect/adopt that
    // IFC element; the visible floor plan remains the fixed plan cut above.
    const adoptionMeshes = wallSource.filter((mesh) => {
      const minY = Number(mesh.minY ?? mesh.minElevationY);
      const maxY = Number(mesh.maxY ?? mesh.maxElevationY);
      // Assign each source element to the level where its solid begins.
      // A continuous wall spanning several storeys must not be imported once
      // per floor with the same GlobalId; it remains attached to its base
      // level until a dedicated multi-storey wall split operation exists.
      return finite(minY) && finite(maxY) && maxY > floorY + 0.04 && minY >= floorY - 0.35 && minY < levelTopY - 0.04;
    });
    wallAdoptionSections = adoptionMeshes.map((mesh) => {
      const minY = Number(mesh.minY ?? mesh.minElevationY);
      const maxY = Number(mesh.maxY ?? mesh.maxElevationY);
      const sectionY = (minY + maxY) / 2;
      const [section] = sectionIfcMeshesAtY([mesh], sectionY, { tolerance: 0.001, epsilon: 1e-6 }).sections;
      // Keep unsectionable elements in the import report as explicit rejected
      // candidates instead of silently omitting them from the wall counts.
      return section
        ? { ...section, levelId: selectedLevel?.id || 'level_0', sectionY }
        : {
          expressId: mesh.expressId,
          globalId: mesh.globalId || '',
          name: mesh.name || '',
          ifcType: mesh.ifcType || '',
          minY,
          maxY,
          openingCount: Number(mesh.openingCount) || 0,
          displayStyle: mesh.displayStyle || null,
          paths: [],
          segments: [],
          levelId: selectedLevel?.id || 'level_0',
          sectionY,
          sectionUnavailable: true,
        };
    });
  } else {
    const legacyWalls = wallFootprints.length
      ? wallFootprints
      : (plan.wallPolygons || []).map((polygon, index) => ({ id: `wall-${index}`, polygon, minY: floorY, maxY: floorY + 3 }));
    const legacyFiltered = legacyWalls.filter((item) => Array.isArray(item?.polygon) && item.polygon.length >= 3);
    wallSections = footprintAsSection(legacyFiltered);
    wallAdoptionSections = wallSections.map((section) => ({ ...section, levelId: selectedLevel?.id || 'level_0' }));
    wallSegments = wallSections.flatMap((section) => section.segments);
  }

  if (slabSource.length) {
    slabSections = slabSource.flatMap((mesh) => {
      const minY = Number(mesh.minY ?? mesh.minElevationY);
      const maxY = Number(mesh.maxY ?? mesh.maxElevationY);
      if (!finite(minY) || !finite(maxY) || floorY < minY - 0.35 || floorY > maxY + 0.35) return [];
      // Slice through the middle of the actual slab thickness so side faces
      // form its outline instead of projecting a convex hull of top vertices.
      const sectionY = (minY + maxY) / 2;
      return sectionIfcMeshesAtY([mesh], sectionY, { tolerance: 0.001, epsilon: 1e-6 }).sections;
    });
  } else {
    const legacySlabs = slabFootprints.length
      ? slabFootprints
      : (plan.slabPolygons || []).map((polygon, index) => ({ id: `slab-${index}`, polygon, minY: floorY - 0.1, maxY: floorY + 0.1 }));
    slabSections = footprintAsSection(legacySlabs.filter((item) => Array.isArray(item?.polygon) && item.polygon.length >= 3));
  }

  const geometryPoints = [
    ...wallSections.flatMap((section) => (section.paths || []).flatMap((path) => path.points || [])),
    ...slabSections.flatMap((section) => (section.paths || []).flatMap((path) => path.points || [])),
    ...wallFootprints.flatMap((item) => item.polygon || []),
    ...slabFootprints.flatMap((item) => item.polygon || []),
  ].filter((point) => finite(point?.x) && finite(point?.z));
  const geometryBounds = geometryPoints.length ? {
    minX: Math.min(...geometryPoints.map((point) => Number(point.x))),
    maxX: Math.max(...geometryPoints.map((point) => Number(point.x))),
    minZ: Math.min(...geometryPoints.map((point) => Number(point.z))),
    maxZ: Math.max(...geometryPoints.map((point) => Number(point.z))),
  } : null;

  return {
    levelId: selectedLevel?.id || null,
    elevationY: floorY,
    wallSliceY,
    wallFootprints,
    slabFootprints,
    wallSections,
    wallAdoptionSections,
    slabSections,
    wallSegments,
    defaultWallStyle: wallSections.find((section) => section.displayStyle?.diffuse)?.displayStyle || { diffuse: [0.67, 0.68, 0.67], alpha: 1, source: 'neutral-fallback' },
    defaultSlabStyle: slabSections.find((section) => section.displayStyle?.diffuse)?.displayStyle || { diffuse: [0.70, 0.69, 0.65], alpha: 1, source: 'neutral-fallback' },
    geometryBounds,
    hasWallGeometry: wallSections.length > 0 && wallSegments.length > 0,
    hasPreciseWallSections: wallSource.length > 0 && wallSections.length > 0 && wallSegments.length > 0,
    wallCount: wallSections.length,
    slabCount: slabSections.length,
  };
}

function distancePointToSegment2D(point, a, b) {
  const dx = Number(b.x) - Number(a.x);
  const dz = Number(b.z) - Number(a.z);
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-12) return Math.hypot(Number(point.x) - Number(a.x), Number(point.z) - Number(a.z));
  const t = Math.max(0, Math.min(1, ((Number(point.x) - Number(a.x)) * dx + (Number(point.z) - Number(a.z)) * dz) / lengthSquared));
  return Math.hypot(Number(point.x) - (Number(a.x) + dx * t), Number(point.z) - (Number(a.z) + dz * t));
}

/** Choose the IFC finish nearest to the new wall's drawing location. This keeps
 * newly authored walls visually consistent with local source materials when a
 * project contains more than one IFC wall style. */
export function getNearestIfcWallDisplayStyle(planForLevel, point, fallback = null) {
  if (!finite(point?.x) || !finite(point?.z)) return fallback;
  let nearestStyle = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const section of Array.isArray(planForLevel?.wallSections) ? planForLevel.wallSections : []) {
    const style = section?.displayStyle;
    if (!Array.isArray(style?.diffuse) || style.diffuse.length < 3) continue;
    for (const path of Array.isArray(section.paths) ? section.paths : []) {
      const points = Array.isArray(path.points) ? path.points : [];
      if (points.length < 2) continue;
      const edgeCount = path.closed ? points.length : points.length - 1;
      for (let index = 0; index < edgeCount; index += 1) {
        const distance = distancePointToSegment2D(point, points[index], points[(index + 1) % points.length]);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestStyle = style;
        }
      }
    }
  }
  return nearestStyle || fallback;
}

export function getIfcPlanBounds(planForLevel, fallbackBounds = null) {
  const sectionPoints = [
    ...(planForLevel?.slabSections || []).flatMap((section) => (section.paths || []).flatMap((path) => path.points || [])),
    ...(planForLevel?.wallSections || []).flatMap((section) => (section.paths || []).flatMap((path) => path.points || [])),
  ];
  const footprintPoints = [
    ...(planForLevel?.slabFootprints || []).flatMap((item) => item.polygon || []),
    ...(planForLevel?.wallFootprints || []).flatMap((item) => item.polygon || []),
  ];
  return boundsFromPoints(sectionPoints.length >= 2 ? sectionPoints : footprintPoints, fallbackBounds);
}

function footprintPath(polygon = []) {
  if (polygon.length < 3) return '';
  return `${polygon.map((point, index) => `${index ? 'L' : 'M'} ${formatIfcPathNumber(point.x)} ${formatIfcPathNumber(point.z)}`).join(' ')} Z`;
}

function sectionItems(sections = []) {
  return sections.map((section) => ({
    id: section.globalId || section.expressId || section.id,
    name: section.name || section.ifcType || 'IFC geometry',
    path: toIfcSectionPath(section.paths),
    closedPath: toIfcSectionPath((section.paths || []).filter((path) => path.closed)),
    openPath: toIfcSectionPath((section.paths || []).filter((path) => !path.closed)),
    paths: section.paths || [],
    exact: true,
  })).filter((section) => section.path);
}

/**
 * Projects IFC mesh sections into the compact SVG floor map. It only uses
 * source geometry sections; inferred room polygons are never floor-map input.
 */
export function buildIfcFloorMapModel(planForLevel, width = 304, height = 150, padding = 12, additionalPoints = []) {
  const hasExactWalls = Array.isArray(planForLevel?.wallSections) && planForLevel.wallSections.length > 0;
  const hasExactSlabs = Array.isArray(planForLevel?.slabSections) && planForLevel.slabSections.length > 0;
  const walls = hasExactWalls
    ? sectionItems(planForLevel.wallSections)
    : (Array.isArray(planForLevel?.wallFootprints) ? planForLevel.wallFootprints : [])
      .filter((item) => Array.isArray(item?.polygon) && item.polygon.length >= 3)
      .map((item) => ({ id: item.globalId || item.expressId || item.id, name: item.name || '', path: footprintPath(item.polygon), closedPath: footprintPath(item.polygon), openPath: '', exact: false }));
  const slabs = hasExactSlabs
    ? sectionItems(planForLevel.slabSections)
    : (Array.isArray(planForLevel?.slabFootprints) ? planForLevel.slabFootprints : [])
      .filter((item) => Array.isArray(item?.polygon) && item.polygon.length >= 3)
      .map((item) => ({ id: item.globalId || item.expressId || item.id, name: item.name || '', path: footprintPath(item.polygon), closedPath: footprintPath(item.polygon), openPath: '', exact: false }));

  const points = [
    ...walls.flatMap((item) => (item.paths || []).flatMap((path) => path.points || [])),
    ...slabs.flatMap((item) => (item.paths || []).flatMap((path) => path.points || [])),
    ...(planForLevel?.wallFootprints || []).flatMap((item) => item.polygon || []),
    ...(planForLevel?.slabFootprints || []).flatMap((item) => item.polygon || []),
    ...(Array.isArray(additionalPoints) ? additionalPoints : []),
  ].filter((point) => finite(point?.x) && finite(point?.z));

  if (points.length < 2 || (!walls.length && !slabs.length)) {
    return { empty: true, walls: [], slabs: [], wallCount: 0, slabCount: 0, bounds: null, exact: false };
  }

  const minX = Math.min(...points.map((point) => Number(point.x)));
  const maxX = Math.max(...points.map((point) => Number(point.x)));
  const minZ = Math.min(...points.map((point) => Number(point.z)));
  const maxZ = Math.max(...points.map((point) => Number(point.z)));
  const sourceWidth = Math.max(0.01, maxX - minX);
  const sourceHeight = Math.max(0.01, maxZ - minZ);
  const scale = Math.min((width - padding * 2) / sourceWidth, (height - padding * 2) / sourceHeight);
  const drawnWidth = sourceWidth * scale;
  const drawnHeight = sourceHeight * scale;
  const offsetX = (width - drawnWidth) / 2;
  const offsetY = (height - drawnHeight) / 2;
  const transform = { width, height, padding, scale, offsetX, offsetY, bounds: { minX, maxX, minZ, maxZ } };
  const projectPoint = (point) => ({
    x: offsetX + ((Number(point?.x) - minX) * scale),
    y: height - offsetY - ((Number(point?.z) - minZ) * scale),
  });
  const transformPath = (sourcePath) => (sourcePath || '').replace(/(-?\d+(?:\.\d+)?)[ ,]+(-?\d+(?:\.\d+)?)/g, (match, x, z) => {
    const point = projectPoint({ x: Number(x), z: Number(z) });
    return `${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
  });
  const mapItems = (items) => items.map((item) => {
    const sourcePoints = (item.paths || []).flatMap((path) => path.points || []);
    const legacyPoints = Array.isArray(item.polygon) ? item.polygon : [];
    const points = (sourcePoints.length ? sourcePoints : legacyPoints).map(projectPoint);
    return {
      ...item,
      path: transformPath(item.path),
      closedPath: transformPath(item.closedPath),
      openPath: transformPath(item.openPath),
      points,
    };
  });

  return {
    empty: false,
    walls: mapItems(walls),
    slabs: mapItems(slabs),
    wallCount: walls.length,
    slabCount: slabs.length,
    bounds: { minX, maxX, minZ, maxZ },
    transform,
    projectPoint,
    exact: walls.every((item) => item.exact) && slabs.every((item) => item.exact),
  };
}

/** Projects a world X/Z point into the same fitted floor-map coordinate frame. */
export function projectIfcFloorMapPoint(point, mapModel) {
  if (!point || typeof mapModel?.projectPoint !== 'function') return null;
  const x = Number(point.x);
  const z = Number(point.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  return mapModel.projectPoint({ x, z });
}

/** Returns the best wall-edge snap within the supplied world-unit tolerance. */
export function snapPointToIfcWall(point, segments = [], tolerance = 0.12) {
  if (!finite(point?.x) || !finite(point?.z) || !Array.isArray(segments) || !segments.length) {
    return { point, snapped: false, distance: Number.POSITIVE_INFINITY, target: null };
  }
  const limit = Math.max(0, Number(tolerance) || 0);
  const limit2 = limit * limit;
  let best = null;
  for (const segment of segments) {
    const a = segment?.a;
    const b = segment?.b;
    if (![a?.x, a?.z, b?.x, b?.z].every(finite)) continue;
    const dx = Number(b.x) - Number(a.x);
    const dz = Number(b.z) - Number(a.z);
    const length2 = (dx * dx) + (dz * dz);
    if (length2 < 1e-12) continue;
    const ratio = Math.max(0, Math.min(1, (((Number(point.x) - Number(a.x)) * dx) + ((Number(point.z) - Number(a.z)) * dz)) / length2));
    const candidate = { x: Number(a.x) + (dx * ratio), z: Number(a.z) + (dz * ratio) };
    const distance2 = ((candidate.x - Number(point.x)) ** 2) + ((candidate.z - Number(point.z)) ** 2);
    if (distance2 <= limit2 && (!best || distance2 < best.distance2)) {
      best = {
        point: candidate,
        distance2,
        target: { globalId: segment.globalId || '', expressId: segment.expressId ?? null, ratio },
      };
    }
  }
  return best
    ? { point: best.point, snapped: true, distance: Math.sqrt(best.distance2), target: best.target }
    : { point, snapped: false, distance: Number.POSITIVE_INFINITY, target: null };
}


function pointInRing(point, ring) {
  if (!Array.isArray(ring) || ring.length < 3) return false;
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index];
    const b = ring[previous];
    const crosses = ((a.z > point.z) !== (b.z > point.z)) &&
      (point.x < (((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON)) + a.x);
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointSegmentDistance(point, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length2 = dx * dx + dz * dz;
  if (length2 < 1e-12) return Math.hypot(point.x - a.x, point.z - a.z);
  const ratio = Math.max(0, Math.min(1, (((point.x - a.x) * dx) + ((point.z - a.z) * dz)) / length2));
  return Math.hypot(point.x - (a.x + dx * ratio), point.z - (a.z + dz * ratio));
}

/**
 * Returns whether a world X/Z point belongs to the selected IFC floor footprint.
 * Closed slab-section loops are preferred; the model bounds are a guarded
 * fallback for IFCS that do not expose a closed slab section.
 */
export function isPointInsideIfcPlan(point, planForLevel, tolerance = 0.18) {
  if (!finite(point?.x) || !finite(point?.z)) return false;
  const limit = Math.max(0, Number(tolerance) || 0);
  const slabRings = (planForLevel?.slabSections || []).flatMap((section) => (section.paths || [])
    .filter((path) => path.closed && Array.isArray(path.points) && path.points.length >= 3)
    .map((path) => path.points));

  if (slabRings.length) {
    // Even/odd containment preserves holes such as stairwells and atria when
    // the IFC section emits nested outer/inner slab contours.
    const containingRings = slabRings.filter((ring) => pointInRing(point, ring)).length;
    if (containingRings % 2 === 1) return true;
    // Let users place points directly on a slab perimeter, but do not allow
    // the tolerance to fill the interior of a void/hole.
    return slabRings.some((ring) => ring.some((vertex, index) => (
      pointSegmentDistance(point, vertex, ring[(index + 1) % ring.length]) <= limit
    )));
  }

  const bounds = planForLevel?.geometryBounds;
  if (!bounds) return false;
  return point.x >= bounds.minX - limit && point.x <= bounds.maxX + limit &&
    point.z >= bounds.minZ - limit && point.z <= bounds.maxZ + limit;
}
