import { normalizeSketchDocument } from './sketchDocument.mjs';

const finite = (value) => value !== null && value !== undefined && Number.isFinite(Number(value));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function uniquePoints(points, precision = 1e-5) {
  const map = new Map();
  for (const point of points || []) {
    if (!finite(point?.x) || !finite(point?.z)) continue;
    const x = Number(point.x);
    const z = Number(point.z);
    map.set(`${Math.round(x / precision)}:${Math.round(z / precision)}`, { x, z });
  }
  return [...map.values()];
}

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.z - b.z);
  if (sorted.length <= 2) return sorted;
  const cross = (o, a, b) => ((a.x - o.x) * (b.z - o.z)) - ((a.z - o.z) * (b.x - o.x));
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 1e-9) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = sorted[index];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 1e-9) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonArea(points) {
  if (!points || points.length < 3) return 0;
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const next = points[(index + 1) % points.length];
    area += points[index].x * next.z - next.x * points[index].z;
  }
  return Math.abs(area) / 2;
}

function minimumAreaRectangle(points) {
  const hull = convexHull(points);
  if (hull.length < 3) return null;
  let best = null;
  for (let index = 0; index < hull.length; index += 1) {
    const a = hull[index];
    const b = hull[(index + 1) % hull.length];
    const edgeLength = distance(a, b);
    if (edgeLength < 1e-8) continue;
    const ux = (b.x - a.x) / edgeLength;
    const uz = (b.z - a.z) / edgeLength;
    const vx = -uz;
    const vz = ux;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const point of hull) {
      const u = point.x * ux + point.z * uz;
      const v = point.x * vx + point.z * vz;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u);
      minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const length = maxU - minU;
    const thickness = maxV - minV;
    const area = length * thickness;
    if (!best || area < best.area) best = { area, ux, uz, vx, vz, minU, maxU, minV, maxV, length, thickness, hullArea: polygonArea(hull) };
  }
  if (!best) return null;
  let { ux, uz, vx, vz, minU, maxU, minV, maxV, length, thickness } = best;
  if (thickness > length) {
    [length, thickness] = [thickness, length];
    [ux, vx] = [vx, -ux];
    [uz, vz] = [vz, -uz];
    // Re-project after swapping axes to keep the interval signs consistent.
    let projectedU = points.map((point) => point.x * ux + point.z * uz);
    let projectedV = points.map((point) => point.x * vx + point.z * vz);
    minU = Math.min(...projectedU); maxU = Math.max(...projectedU);
    minV = Math.min(...projectedV); maxV = Math.max(...projectedV);
  }
  const centerU = (minU + maxU) / 2;
  const centerV = (minV + maxV) / 2;
  const center = { x: ux * centerU + vx * centerV, z: uz * centerU + vz * centerV };
  const direction = { x: ux, z: uz };
  const start = { x: center.x - direction.x * length / 2, z: center.z - direction.z * length / 2 };
  const end = { x: center.x + direction.x * length / 2, z: center.z + direction.z * length / 2 };
  return {
    start,
    end,
    center,
    length,
    thickness,
    hullArea: best.hullArea,
    rectangleArea: length * thickness,
    fillRatio: best.area > 0 ? best.hullArea / best.area : 0,
  };
}

function normalizeDisplayStyle(style) {
  const diffuse = Array.isArray(style?.diffuse) && style.diffuse.length >= 3
    ? style.diffuse.slice(0, 3).map((value) => clamp(Number(value) || 0, 0, 1))
    : [0.67, 0.68, 0.67];
  return {
    diffuse,
    alpha: finite(style?.alpha) ? clamp(Number(style.alpha), 0.2, 1) : 1,
    source: style?.source === 'ifc-style' ? 'ifc-style' : 'neutral-fallback',
  };
}

export function inspectIfcWallAdoption(section, sourceMesh = null, floorElevationY = 0) {
  if (!section?.globalId) return { adoptable: false, reason: 'This IFC wall has no GlobalId, so it cannot be safely linked back to the source model.' };
  // IFC void relationships are important provenance, but they are not by
  // themselves proof that the wall mesh contains a geometric hole. Some of
  // the supplied files model door/window lintels as separate solid wall
  // elements and attach the relationship to that lintel. Validate the actual
  // mesh section below; preserve the relationship count as metadata so a
  // later IFC export can migrate it deliberately.
  const sectionPaths = Array.isArray(section.paths) ? section.paths : [];
  const closedPaths = sectionPaths.filter((path) => path?.closed === true && Array.isArray(path.points) && path.points.length >= 3);
  const openPaths = sectionPaths.filter((path) => path?.closed !== true && Array.isArray(path.points) && path.points.length >= 2);
  if (closedPaths.length !== 1 || openPaths.length > 0) {
    return { adoptable: false, reason: 'This wall section contains disconnected fragments or an unclassified opening. Keep it as an IFC reference until profile and opening relationships can be imported safely.' };
  }
  const points = uniquePoints(closedPaths[0].points);
  const rectangle = minimumAreaRectangle(points);
  if (!rectangle) return { adoptable: false, reason: 'The IFC wall section does not contain a closed, measurable footprint.' };
  const { start, end, length, thickness, fillRatio } = rectangle;
  if (length < 0.25 || thickness < 0.05 || thickness > 0.85 || length / Math.max(thickness, 1e-6) < 2.2) {
    return { adoptable: false, reason: 'This wall is not a simple elongated wall section. Keep it as an IFC reference until profile-based import is available.' };
  }
  if (fillRatio < 0.78) {
    return { adoptable: false, reason: 'This wall has a complex or curved section that cannot be represented safely as a straight parametric wall.' };
  }
  const minY = Number(sourceMesh?.minY ?? section.minY);
  const maxY = Number(sourceMesh?.maxY ?? section.maxY);
  if (!Number.isFinite(minY) || !Number.isFinite(maxY) || maxY - minY < 0.5) {
    return { adoptable: false, reason: 'The source wall height could not be resolved from the IFC mesh.' };
  }
  const diffuse = section.displayStyle?.diffuse || sourceMesh?.displayStyle?.diffuse;
  return {
    adoptable: true,
    wall: {
      id: `ifc-wall-${String(section.globalId).replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      levelId: String(section.levelId || 'level_0'),
      kind: 'line',
      start,
      end,
      thickness: clamp(thickness, 0.05, 0.85),
      height: clamp(maxY - minY, 0.5, 20),
      baseY: minY - Number(floorElevationY || 0),
      wallType: /exterior|external|facade/i.test(`${section.name || ''} ${section.ifcType || ''}`) ? 'exterior' : 'interior',
      isRoomBounding: true,
      source: 'ifc',
      sourceGlobalId: String(section.globalId),
      sourceExpressId: Number(section.expressId) || null,
      sourceName: String(section.name || ''),
      sourceIfcType: String(section.ifcType || ''),
      sourceOpeningRelationshipCount: Math.max(0, Math.floor(Number(section.openingCount ?? sourceMesh?.openingCount ?? 0) || 0)),
      openingMigrationStatus: Number(section.openingCount ?? sourceMesh?.openingCount ?? 0) > 0 ? 'preserved-native-pending-migration' : 'none',
      adopted: true,
      geometryEdited: false,
      deleted: false,
      displayStyle: normalizeDisplayStyle(section.displayStyle || sourceMesh?.displayStyle),
      adoptionMethod: 'mesh-section-oriented-rectangle',
      revision: 1,
    },
    diagnostics: { length, thickness, fillRatio },
  };
}

export function adoptIfcWallIntoSketchDocument(document, section, sourceMesh = null, floorElevationY = 0, levelId = 'level_0') {
  const current = normalizeSketchDocument(document);
  const existing = current.walls.find((wall) => wall.source === 'ifc' && wall.sourceGlobalId === section?.globalId);
  if (existing) return { document: current, wall: existing, created: false, error: null };
  const inspection = inspectIfcWallAdoption({ ...section, levelId }, sourceMesh, floorElevationY);
  if (!inspection.adoptable) return { document: current, wall: null, created: false, error: inspection.reason, diagnostics: null };
  const wall = inspection.wall;
  const next = normalizeSketchDocument({
    ...current,
    walls: [...current.walls, wall],
    revision: current.revision + 1,
    updatedAt: new Date().toISOString(),
  });
  return { document: next, wall: next.walls.find((item) => item.id === wall.id), created: true, error: null, diagnostics: inspection.diagnostics };
}


/**
 * Inspects every source wall element using its own vertical mesh section.
 * Returns eligible, already-adopted and rejected records without mutating the
 * project. This is the preview/report used by the bulk-adoption UI.
 */
export function buildIfcWallAdoptionReport(sections = [], sourceMeshes = [], document = null, floorElevationY = 0) {
  const meshByGlobalId = new Map((Array.isArray(sourceMeshes) ? sourceMeshes : [])
    .filter((mesh) => mesh?.globalId)
    .map((mesh) => [String(mesh.globalId), mesh]));
  const current = normalizeSketchDocument(document);
  const existingIds = new Set(current.walls
    .filter((wall) => wall.source === 'ifc' && wall.sourceGlobalId)
    .map((wall) => String(wall.sourceGlobalId)));
  const seen = new Set();
  const eligible = [];
  const alreadyAdopted = [];
  const rejected = [];

  for (const section of Array.isArray(sections) ? sections : []) {
    const globalId = String(section?.globalId || '');
    if (!globalId) {
      rejected.push({ section, reason: 'Missing IFC GlobalId.' });
      continue;
    }
    if (seen.has(globalId)) continue;
    seen.add(globalId);
    if (existingIds.has(globalId)) {
      alreadyAdopted.push({ section, globalId });
      continue;
    }
    const sourceMesh = meshByGlobalId.get(globalId) || null;
    const inspection = inspectIfcWallAdoption(section, sourceMesh, floorElevationY);
    if (inspection.adoptable) eligible.push({ section, sourceMesh, inspection });
    else rejected.push({ section, reason: inspection.reason || 'Unsupported IFC wall geometry.' });
  }

  return {
    total: seen.size,
    eligible,
    alreadyAdopted,
    rejected,
    counts: {
      total: seen.size,
      compatible: eligible.length,
      alreadyAdopted: alreadyAdopted.length,
      skipped: rejected.length,
    },
  };
}

/**
 * Adds all currently compatible IFC wall elements as non-destructive parametric
 * records. Geometry is not replaced until an individual wall is edited or
 * deleted; original IFC products remain visible in the meantime.
 */
export function adoptCompatibleIfcWallsIntoSketchDocument(document, sections = [], sourceMeshes = [], floorElevationY = 0, levelId = 'level_0') {
  let current = normalizeSketchDocument(document);
  const report = buildIfcWallAdoptionReport(sections, sourceMeshes, current, floorElevationY);
  const created = [];
  const meshByGlobalId = new Map((Array.isArray(sourceMeshes) ? sourceMeshes : [])
    .filter((mesh) => mesh?.globalId)
    .map((mesh) => [String(mesh.globalId), mesh]));

  for (const candidate of report.eligible) {
    const result = adoptIfcWallIntoSketchDocument(
      current,
      { ...candidate.section, levelId: candidate.section.levelId || levelId },
      candidate.sourceMesh || meshByGlobalId.get(String(candidate.section.globalId)) || null,
      floorElevationY,
      candidate.section.levelId || levelId,
    );
    if (!result.error && result.created) {
      current = result.document;
      created.push(result.wall);
    }
  }

  return {
    document: current,
    created,
    report: {
      ...report,
      counts: {
        ...report.counts,
        adoptedNow: created.length,
        alreadyAdopted: report.alreadyAdopted.length,
        skipped: report.rejected.length,
      },
    },
  };
}
