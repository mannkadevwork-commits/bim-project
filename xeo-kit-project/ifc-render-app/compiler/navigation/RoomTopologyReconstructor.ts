/**
 * IFC room topology reconstruction with authoritative explicit-space support.
 *
 * Priority order:
 *  1. Valid IfcSpace swept/profile polygons are authoritative room outlines.
 *     They are preserved as individual physical rooms even when door openings
 *     make the walkable raster one connected component.
 *  2. Closed wall-enclosed raster components are physical-room fallbacks.
 *  3. Multiple IfcSpace anchors in one connected component, without explicit
 *     space geometry or closed wall partitions, are ambiguous. They are NOT
 *     converted into arbitrary Voronoi triangles or one giant whole-floor room.
 *     The wall-planar-graph result or a user-authored 2D boundary must resolve it.
 *
 * This intentionally keeps a single source of truth for the room polygon used
 * by the floor map and the ceiling designer.
 */

import {
  gridCellCenter,
  pointInPlanPolygon,
  polygonArea,
  resolveRoomSeeds,
  wallBoundaryRatio,
  type RoomFloorGrid,
  type RoomFootprintAnchor,
  type RoomPlanPoint,
  type ReconstructedRoomFootprint,
  type RoomFootprintReconstructionResult,
} from "./RoomFootprintReconstructor";

interface FloorComponent {
  id: number;
  cells: number[];
}

interface GridEdge {
  from: [number, number];
  to: [number, number];
  key: string;
}

const gridPointKey = (point: [number, number]) => `${point[0]},${point[1]}`;
const gridEdgeKey = (from: [number, number], to: [number, number]) => `${gridPointKey(from)}>${gridPointKey(to)}`;

function polygonCentroid(polygon: RoomPlanPoint[]): RoomPlanPoint {
  if (!polygon.length) return { x: 0, y: 0 };
  let twiceArea = 0;
  let x = 0;
  let y = 0;
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index];
    const b = polygon[(index + 1) % polygon.length];
    const cross = a.x * b.y - b.x * a.y;
    twiceArea += cross;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
  }
  if (Math.abs(twiceArea) < 1e-8) {
    return polygon.reduce((sum, point) => ({
      x: sum.x + point.x / polygon.length,
      y: sum.y + point.y / polygon.length,
    }), { x: 0, y: 0 });
  }
  return { x: x / (3 * twiceArea), y: y / (3 * twiceArea) };
}

function normalizeRing(points: RoomPlanPoint[] | undefined): RoomPlanPoint[] {
  if (!Array.isArray(points)) return [];
  const result: RoomPlanPoint[] = [];
  for (const point of points) {
    if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
    const previous = result[result.length - 1];
    if (!previous || Math.hypot(previous.x - point.x, previous.y - point.y) > 1e-5) {
      result.push({ x: Number(point.x), y: Number(point.y) });
    }
  }
  if (result.length > 1) {
    const first = result[0];
    const last = result[result.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 1e-5) result.pop();
  }
  return result.length >= 3 ? result : [];
}

function orientation(a: RoomPlanPoint, b: RoomPlanPoint, c: RoomPlanPoint): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function properSegmentsIntersect(a: RoomPlanPoint, b: RoomPlanPoint, c: RoomPlanPoint, d: RoomPlanPoint): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return o1 * o2 < -1e-9 && o3 * o4 < -1e-9;
}

function isSimpleRing(ring: RoomPlanPoint[]): boolean {
  if (ring.length < 3 || polygonArea(ring) < 0.35) return false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.015) return false;
    for (let j = i + 1; j < ring.length; j++) {
      if (j === i || j === (i + 1) % ring.length || (j + 1) % ring.length === i) continue;
      if (properSegmentsIntersect(a, b, ring[j], ring[(j + 1) % ring.length])) return false;
    }
  }
  return true;
}

function ringsOverlap(first: RoomPlanPoint[], second: RoomPlanPoint[]): boolean {
  if (first.length < 3 || second.length < 3) return false;
  if (pointInPlanPolygon(polygonCentroid(first), second) || pointInPlanPolygon(polygonCentroid(second), first)) return true;
  for (let i = 0; i < first.length; i++) {
    const a = first[i];
    const b = first[(i + 1) % first.length];
    for (let j = 0; j < second.length; j++) {
      if (properSegmentsIntersect(a, b, second[j], second[(j + 1) % second.length])) return true;
    }
  }
  // Identical rings do not have proper crossings and all vertices are on the
  // boundary, so check their centroids/areas explicitly.
  const firstArea = polygonArea(first);
  const secondArea = polygonArea(second);
  const centerA = polygonCentroid(first);
  const centerB = polygonCentroid(second);
  return Math.abs(firstArea - secondArea) < 1e-5
    && Math.hypot(centerA.x - centerB.x, centerA.y - centerB.y) < 1e-4;
}

function collectPhysicalFloorComponents(grid: RoomFloorGrid): {
  components: FloorComponent[];
  componentByCell: Int32Array;
  totalWalkableCells: number;
} {
  const cellCount = grid.width * grid.height;
  const componentByCell = new Int32Array(cellCount);
  componentByCell.fill(-1);
  const queue = new Int32Array(cellCount);
  const components: FloorComponent[] = [];
  let totalWalkableCells = 0;

  const isWalkable = (index: number) => grid.floor[index] !== 0 && grid.blocked[index] === 0;
  for (let index = 0; index < cellCount; index++) {
    if (!isWalkable(index)) continue;
    totalWalkableCells++;
    if (componentByCell[index] >= 0) continue;

    const componentId = components.length;
    const cells: number[] = [];
    let head = 0;
    let tail = 0;
    queue[tail++] = index;
    componentByCell[index] = componentId;

    while (head < tail) {
      const current = queue[head++];
      cells.push(current);
      const i = current % grid.width;
      const j = Math.floor(current / grid.width);
      const neighbours = [
        i > 0 ? current - 1 : -1,
        i + 1 < grid.width ? current + 1 : -1,
        j > 0 ? current - grid.width : -1,
        j + 1 < grid.height ? current + grid.width : -1,
      ];
      for (const next of neighbours) {
        if (next < 0 || componentByCell[next] >= 0 || !isWalkable(next)) continue;
        componentByCell[next] = componentId;
        queue[tail++] = next;
      }
    }
    components.push({ id: componentId, cells });
  }

  return { components, componentByCell, totalWalkableCells };
}

/**
 * Trace cell-union contours with a right-hand wall-following rule. At a
 * diagonal-touch vertex, choosing the first outgoing edge can jump across the
 * corner and create a diagonal chord/triangle. The turn priority keeps each
 * connected boundary on its own contour: right, straight, left, then reverse.
 */
export function traceGridBoundaryLoops(grid: RoomFloorGrid, cells: number[]): RoomPlanPoint[][] {
  const cellSet = new Set(cells);
  const has = (i: number, j: number) => (
    i >= 0 && j >= 0 && i < grid.width && j < grid.height && cellSet.has(j * grid.width + i)
  );
  const edges: GridEdge[] = [];
  const add = (from: [number, number], to: [number, number]) => {
    edges.push({ from, to, key: gridEdgeKey(from, to) });
  };

  for (const index of cells) {
    const i = index % grid.width;
    const j = Math.floor(index / grid.width);
    if (!has(i, j - 1)) add([i, j], [i + 1, j]);
    if (!has(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
    if (!has(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
    if (!has(i - 1, j)) add([i, j + 1], [i, j]);
  }

  const outgoing = new Map<string, GridEdge[]>();
  for (const edge of edges) {
    const key = gridPointKey(edge.from);
    const list = outgoing.get(key) || [];
    list.push(edge);
    outgoing.set(key, list);
  }

  const used = new Set<string>();
  const loops: RoomPlanPoint[][] = [];
  const toWorld = ([i, j]: [number, number]): RoomPlanPoint => ({
    x: grid.minX + i * grid.cellSize,
    y: grid.minY + j * grid.cellSize,
  });

  const chooseNext = (incoming: GridEdge, candidates: GridEdge[]): GridEdge | null => {
    if (!candidates.length) return null;
    const inX = incoming.to[0] - incoming.from[0];
    const inY = incoming.to[1] - incoming.from[1];
    const turnRank = (candidate: GridEdge) => {
      const outX = candidate.to[0] - candidate.from[0];
      const outY = candidate.to[1] - candidate.from[1];
      const cross = inX * outY - inY * outX;
      const dot = inX * outX + inY * outY;
      const angle = Math.atan2(cross, dot);
      if (angle > 0.25 && angle < Math.PI - 0.25) return [0, Math.abs(angle - Math.PI / 2)];
      if (Math.abs(angle) <= 0.25) return [1, 0];
      if (angle < -0.25 && angle > -Math.PI + 0.25) return [2, Math.abs(angle + Math.PI / 2)];
      return [3, 0];
    };
    return [...candidates].sort((a, b) => {
      const ra = turnRank(a);
      const rb = turnRank(b);
      return ra[0] - rb[0] || ra[1] - rb[1];
    })[0] || null;
  };

  for (const first of edges) {
    if (used.has(first.key)) continue;
    const gridLoop: Array<[number, number]> = [first.from];
    let edge: GridEdge | null = first;
    let closed = false;
    for (let guard = 0; edge && guard < edges.length + 8; guard++) {
      if (used.has(edge.key)) {
        closed = gridPointKey(edge.from) === gridPointKey(first.from);
        break;
      }
      used.add(edge.key);
      gridLoop.push(edge.to);
      if (gridPointKey(edge.to) === gridPointKey(first.from)) {
        closed = true;
        break;
      }
      const candidates = (outgoing.get(gridPointKey(edge.to)) || []).filter((candidate) => !used.has(candidate.key));
      edge = chooseNext(edge, candidates);
    }
    if (!closed || gridLoop.length < 4) continue;

    gridLoop.pop();
    const compact: Array<[number, number]> = [];
    for (let index = 0; index < gridLoop.length; index++) {
      const previous = gridLoop[(index - 1 + gridLoop.length) % gridLoop.length];
      const current = gridLoop[index];
      const next = gridLoop[(index + 1) % gridLoop.length];
      const ax = current[0] - previous[0];
      const ay = current[1] - previous[1];
      const bx = next[0] - current[0];
      const by = next[1] - current[1];
      if (ax * by - ay * bx !== 0) compact.push(current);
    }
    if (compact.length >= 3) loops.push(compact.map(toWorld));
  }

  return loops.sort((a, b) => polygonArea(b) - polygonArea(a));
}

function loopContainsPoint(point: RoomPlanPoint, ring: RoomPlanPoint[]): boolean {
  return pointInPlanPolygon(point, ring);
}

function profileCells(grid: RoomFloorGrid, polygon: RoomPlanPoint[]): number[] {
  const cells: number[] = [];
  for (let index = 0; index < grid.floor.length; index++) {
    if (grid.floor[index] === 0 || grid.blocked[index] !== 0) continue;
    if (pointInPlanPolygon(gridCellCenter(grid, index), polygon)) cells.push(index);
  }
  return cells;
}

function buildAuthoritativeProfileRegions(
  options: WallTopologyReconstructionOptions,
  topology: ReturnType<typeof collectPhysicalFloorComponents>,
): ReconstructedRoomFootprint[] | null {
  // IfcSpace geometry and IfcSpace ObjectPlacement are two different sources.
  // Placement origins are often located on a wall, at a project insertion
  // point, or slightly outside the walkable footprint. A valid closed STEP
  // profile must not be discarded just because the anchor's nearest walkable
  // cell falls outside that profile.
  const sourceAnchors = Array.isArray(options.anchors) ? options.anchors : [];
  const profiles = sourceAnchors.map((anchor) => ({
    anchor,
    polygon: normalizeRing(options.explicitSpacePolygons?.[anchor.key] || anchor.explicitPolygon || []),
  }));

  // A partial explicit set must not silently discard rooms whose geometry is
  // missing. Fall back to wall topology / manual 2D authoring in that case.
  if (profiles.length < 2 || profiles.some(({ polygon }) => !isSimpleRing(polygon))) return null;

  const totalProfileArea = profiles.reduce((sum, item) => sum + polygonArea(item.polygon), 0);
  const floorArea = polygonArea(options.floorPolygon);
  if (floorArea < 0.35 || totalProfileArea < floorArea * 0.55 || totalProfileArea > floorArea * 1.08) return null;

  for (let i = 0; i < profiles.length; i++) {
    const current = profiles[i];
    // Profiles are required to be inside the slab domain. Their source points
    // are intentionally not used as a boundary validation condition.
    if (!pointInPlanPolygon(polygonCentroid(current.polygon), options.floorPolygon)) return null;
    if (current.polygon.some((point) => !pointInPlanPolygon(point, options.floorPolygon))) return null;
    for (let j = i + 1; j < profiles.length; j++) {
      if (ringsOverlap(current.polygon, profiles[j].polygon)) return null;
    }
  }

  const cellsByProfile = profiles.map(({ polygon }) => profileCells(options.grid, polygon));
  if (cellsByProfile.some((cells) => cells.length < 1)) return null;
  const cellOwners = new Int32Array(options.grid.floor.length);
  cellOwners.fill(-1);
  for (let profileIndex = 0; profileIndex < cellsByProfile.length; profileIndex++) {
    for (const cell of cellsByProfile[profileIndex]) {
      if (cellOwners[cell] >= 0) return null;
      cellOwners[cell] = profileIndex;
    }
  }

  const regions = profiles.map(({ anchor: sourceAnchor, polygon }, index) => {
    const cells = cellsByProfile[index];
    // Choose a representative walkable cell from INSIDE this exact IFC
    // profile. Prefer the cell closest to the semantic anchor, but use the
    // profile centroid when the anchor is on a wall or outside the polygon.
    const target = Number.isFinite(sourceAnchor.x) && Number.isFinite(sourceAnchor.y)
      ? { x: sourceAnchor.x, y: sourceAnchor.y }
      : polygonCentroid(polygon);
    const representativeCell = cells.reduce((best, cell) => {
      const candidate = gridCellCenter(options.grid, cell);
      const bestPoint = gridCellCenter(options.grid, best);
      return Math.hypot(candidate.x - target.x, candidate.y - target.y)
        < Math.hypot(bestPoint.x - target.x, bestPoint.y - target.y) ? cell : best;
    }, cells[0]);
    const snapped = gridCellCenter(options.grid, representativeCell);
    const componentId = topology.componentByCell[representativeCell];
    const snapDistance = Math.hypot(snapped.x - target.x, snapped.y - target.y);
    const anchor = {
      ...sourceAnchor,
      snappedX: snapped.x,
      snappedY: snapped.y,
      snapDistanceMeters: Number(snapDistance.toFixed(4)),
    };
    return {
      anchor,
      polygon,
      holes: [],
      cells,
      areaM2: polygonArea(polygon),
      source: "ifc-space-solid-v1" as const,
      physicalComponentId: componentId >= 0 ? componentId : undefined,
      regionKind: "physical-room" as const,
      confidence: 0.98,
      wallBoundaryRatio: wallBoundaryRatio(options.grid, cells, cellOwners, index),
    };
  });

  // If an explicit polygon has no walkable component underneath it, reject the
  // entire profile set instead of creating a ceiling in the wrong coordinate
  // frame or silently publishing a partial floor.
  if (regions.some((region) => region.physicalComponentId == null)) return null;
  return regions;
}

/**
 * Use grid-derived regions only when they add distinct physical rooms. Exact
 * IFC space profiles may supersede a coarser wall graph when they provide more
 * room outlines and cover the floor. Anchor-only whole-floor components are
 * never promoted to a room.
 */
export function shouldUseTopologyRoomRegions(
  wallGraphFaceCount: number,
  topologyRegionCount: number,
  coverageRatio: number,
  minimumCoverageRatio = 0.72,
): boolean {
  if (!Number.isFinite(topologyRegionCount) || topologyRegionCount <= 0) return false;
  // When the planar graph has no faces, the topology pipeline is the only
  // room source. Its regions have already passed per-room wall/profile checks;
  // a lower aggregate coverage ratio means there are unclassified gaps, not
  // that the valid rooms should be discarded. Keep those gaps unassigned.
  if (!Number.isFinite(wallGraphFaceCount) || wallGraphFaceCount <= 0) return true;
  if (!Number.isFinite(coverageRatio) || coverageRatio < minimumCoverageRatio) return false;
  return topologyRegionCount > wallGraphFaceCount;
}

export interface WallTopologyReconstructionOptions {
  floorPolygon: RoomPlanPoint[];
  anchors: RoomFootprintAnchor[];
  grid: RoomFloorGrid;
  explicitSpacePolygons?: Record<string, RoomPlanPoint[]>;
  maxAnchorSnapMeters?: number;
}

export interface WallTopologyReconstructionResult extends RoomFootprintReconstructionResult {
  physicalComponentCount: number;
  openPlanComponentCount: number;
  unanchoredComponentCount: number;
}

export function reconstructRoomsFromWallTopology(
  options: WallTopologyReconstructionOptions,
): WallTopologyReconstructionResult {
  const floorPolygon = options.floorPolygon || [];
  const grid = options.grid;
  const floorAreaM2 = polygonArea(floorPolygon);
  const empty = (mappingId: string, warnings: string[]): WallTopologyReconstructionResult => ({
    regions: [],
    resolvedAnchors: [],
    anchorDiagnostics: [],
    mappingId,
    warnings,
    floorAreaM2,
    coverageRatio: 0,
    method: "none",
    totalWalkableCells: 0,
    assignedWalkableCells: 0,
    physicalComponentCount: 0,
    openPlanComponentCount: 0,
    unanchoredComponentCount: 0,
  });

  if (floorPolygon.length < 3 || floorAreaM2 < 0.35) {
    return empty("none", ["A valid floor footprint could not be reconstructed from the IFC slab geometry."]);
  }
  if (!grid || grid.floor.length !== grid.width * grid.height || grid.blocked.length !== grid.floor.length) {
    return empty("none", ["The floor topology grid is incomplete; no generic room was fabricated."]);
  }

  const topology = collectPhysicalFloorComponents(grid);
  if (!topology.totalWalkableCells || !topology.components.length) {
    return empty("none", ["No walkable floor faces remain after applying the structural wall mask."]);
  }

  const resolved = resolveRoomSeeds(
    options.anchors || [],
    floorPolygon,
    grid,
    Math.max(0.25, Number(options.maxAnchorSnapMeters) || 0.35),
  );
  const warnings = [...resolved.warnings];

  if (!resolved.seeds.length) {
    warnings.push("No IFC semantic space anchor could be snapped to a walkable cell. Only independently wall-enclosed floor components can be published.");
  }

  // Exact IfcSpace profiles are the best available geometry source. Crucially,
  // they stay separate even when door openings connect every room in the
  // walkable raster to one large connected component.
  const explicitRegions = buildAuthoritativeProfileRegions(options, topology);
  if (explicitRegions) {
    // Explicit profile geometry is authoritative even when one or more IFC
    // ObjectPlacement anchors cannot be snapped into their own profile.
    // Keep the placement diagnostics, but do not let them veto usable room
    // geometry.
    for (let index = warnings.length - 1; index >= 0; index -= 1) {
      if (warnings[index].startsWith("None of the ") || warnings[index].includes("Unresolved spaces:")) {
        warnings.splice(index, 1);
      }
    }
    warnings.push(`Used ${explicitRegions.length} validated IfcSpace profile polygon(s) as physical room boundaries; placement anchors were used only to annotate room identity.`);
    const owner = new Int32Array(grid.floor.length);
    owner.fill(-1);
    explicitRegions.forEach((region, regionIndex) => {
      for (const cell of region.cells) owner[cell] = regionIndex;
    });
    grid.room.fill(-1);
    explicitRegions.forEach((region, regionIndex) => {
      for (const cell of region.cells) grid.room[cell] = regionIndex;
    });
    const assignedWalkableCells = explicitRegions.reduce((sum, region) => sum + region.cells.length, 0);
    const coverageRatio = topology.totalWalkableCells ? assignedWalkableCells / topology.totalWalkableCells : 0;
    if (coverageRatio < 0.95) {
      warnings.push(`Validated IFC room profiles cover ${(coverageRatio * 100).toFixed(1)}% of walkable floor cells. Remaining gaps are left unassigned instead of being stretched into a neighbouring ceiling.`);
    }
    return {
      regions: explicitRegions,
      resolvedAnchors: explicitRegions.map((region) => region.anchor),
      anchorDiagnostics: resolved.anchorDiagnostics,
      mappingId: `ifc-explicit-space-profiles:${resolved.mappingId}`,
      warnings,
      floorAreaM2,
      coverageRatio,
      method: "ifc-space-solid-v1",
      totalWalkableCells: topology.totalWalkableCells,
      assignedWalkableCells,
      physicalComponentCount: topology.components.length,
      openPlanComponentCount: 0,
      unanchoredComponentCount: Math.max(0, topology.components.length - new Set(explicitRegions.map((region) => region.physicalComponentId)).size),
    };
  }

  const seedsByComponent = new Map<number, typeof resolved.seeds>();
  const invalidSeeds = resolved.seeds.filter((seed) => topology.componentByCell[seed.seedIndex] < 0);
  for (const seed of resolved.seeds) {
    const componentId = topology.componentByCell[seed.seedIndex];
    if (componentId < 0) continue;
    const list = seedsByComponent.get(componentId) || [];
    list.push(seed);
    seedsByComponent.set(componentId, list);
  }
  if (invalidSeeds.length) {
    warnings.push(`${invalidSeeds.length} room anchor(s) did not land in a connected walkable floor component and were excluded.`);
  }

  const regions: ReconstructedRoomFootprint[] = [];
  const resolvedAnchors: ReconstructedRoomFootprint["anchor"][] = [];
  let unanchoredComponentCount = 0;
  let ambiguousOpenPlanComponentCount = 0;
  const owner = new Int32Array(grid.floor.length);
  owner.fill(-1);

  for (const component of topology.components) {
    const componentSeeds = seedsByComponent.get(component.id) || [];
    if (componentSeeds.length > 1) {
      // Placement anchors are identities, not boundaries. Without explicit
      // IfcSpace profiles or closed wall faces, multiple anchors in one
      // connected component cannot safely define room ceilings.
      ambiguousOpenPlanComponentCount++;
      warnings.push(
        `Connected floor component ${component.id + 1} contains ${componentSeeds.length} IFC space anchors (${componentSeeds.map((seed) => seed.anchor.label).join(", ")}) but no complete explicit room profiles. It was left unassigned for 2D room definition instead of being split into artificial triangles or merged into one whole-floor room.`,
      );
      continue;
    }
    if (!componentSeeds.length) unanchoredComponentCount++;

    const rasterAreaM2 = component.cells.length * grid.cellSize * grid.cellSize;
    if (rasterAreaM2 < 1.0) continue;
    const regionId = regions.length;
    for (const cell of component.cells) owner[cell] = regionId;
    const boundaryRatio = wallBoundaryRatio(grid, component.cells, owner, regionId);

    // A component with one semantic anchor is not automatically a room. It
    // must have a substantial wall-supported perimeter, otherwise a single
    // anchor can incorrectly claim the entire apartment as one room.
    if (boundaryRatio < 0.72) {
      for (const cell of component.cells) owner[cell] = -1;
      if (componentSeeds.length === 1) {
        warnings.push(`IfcSpace "${componentSeeds[0].anchor.label}" lies in a connected floor component with only ${(boundaryRatio * 100).toFixed(1)}% wall-supported boundary. Its full component was not treated as a physical room; define the room in the 2D editor.`);
      }
      continue;
    }

    const loops = traceGridBoundaryLoops(grid, component.cells);
    const outer = loops[0] || [];
    if (!isSimpleRing(outer)) {
      for (const cell of component.cells) owner[cell] = -1;
      warnings.push(`Floor component ${component.id + 1} did not produce a simple closed contour and remains unassigned.`);
      continue;
    }
    const holes = loops.slice(1).filter((loop) => loopContainsPoint(polygonCentroid(loop), outer) && isSimpleRing(loop));
    const areaM2 = Math.max(0, polygonArea(outer) - holes.reduce((sum, hole) => sum + polygonArea(hole), 0));
    const centre = polygonCentroid(outer);
    const safeCell = component.cells.reduce((best, cell) => {
      const point = gridCellCenter(grid, cell);
      const bestPoint = gridCellCenter(grid, best);
      return Math.hypot(point.x - centre.x, point.y - centre.y)
        < Math.hypot(bestPoint.x - centre.x, bestPoint.y - centre.y) ? cell : best;
    }, component.cells[0]);
    const primarySeed = componentSeeds[0] || null;
    const snapped = primarySeed ? gridCellCenter(grid, primarySeed.seedIndex) : gridCellCenter(grid, safeCell);
    const anchor: ReconstructedRoomFootprint["anchor"] = {
      ...(primarySeed?.anchor || {
        key: `physical-component:${component.id}`,
        label: `Room ${regions.length + 1}`,
        x: snapped.x,
        y: snapped.y,
        hasGeometryRepresentation: false,
        synthetic: true,
      }),
      snappedX: snapped.x,
      snappedY: snapped.y,
      snapDistanceMeters: primarySeed?.snapDistance || 0,
    };

    regions.push({
      anchor,
      polygon: outer,
      holes,
      cells: component.cells,
      areaM2,
      source: "ifc-wall-topology-face-v1",
      physicalComponentId: component.id,
      regionKind: "physical-room",
      confidence: Math.max(0.72, Math.min(0.94, 0.70 + boundaryRatio * 0.24 - (primarySeed?.snapDistance || 0) * 0.015)),
      wallBoundaryRatio: boundaryRatio,
    });
    if (primarySeed) resolvedAnchors.push(anchor);
  }

  grid.room.fill(-1);
  regions.forEach((region, regionIndex) => {
    for (const index of region.cells) grid.room[index] = regionIndex;
  });

  const assignedWalkableCells = regions.reduce((sum, region) => sum + region.cells.length, 0);
  const coverageRatio = topology.totalWalkableCells
    ? assignedWalkableCells / topology.totalWalkableCells
    : 0;
  if (coverageRatio < 0.98) {
    warnings.push(`Published wall-supported physical rooms cover ${(coverageRatio * 100).toFixed(1)}% of walkable floor cells. Unverified or ambiguous floor areas remain unassigned.`);
  }
  if (!regions.length && ambiguousOpenPlanComponentCount === 0) {
    warnings.push("No independently wall-enclosed room contours were recovered. Use the 2D Define Room tool to author room boundaries; ceilings will remain unavailable for unverified regions.");
  }

  return {
    regions,
    resolvedAnchors,
    anchorDiagnostics: resolved.anchorDiagnostics,
    mappingId: resolved.mappingId,
    warnings,
    floorAreaM2,
    coverageRatio,
    method: regions.length ? "ifc-wall-topology-components-and-open-zones-v1" : "none",
    totalWalkableCells: topology.totalWalkableCells,
    assignedWalkableCells,
    physicalComponentCount: topology.components.length,
    openPlanComponentCount: ambiguousOpenPlanComponentCount,
    unanchoredComponentCount,
  };
}
