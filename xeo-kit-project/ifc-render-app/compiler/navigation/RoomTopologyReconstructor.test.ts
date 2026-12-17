import test from "node:test";
import assert from "node:assert/strict";
import {
  reconstructRoomsFromWallTopology,
  shouldUseTopologyRoomRegions,
  traceGridBoundaryLoops,
} from "./RoomTopologyReconstructor";
import type { RoomFloorGrid, RoomFootprintAnchor, RoomPlanPoint } from "./RoomFootprintReconstructor";

function createGrid(width: number, height: number, cellSize = 0.1): RoomFloorGrid {
  const floor = new Uint8Array(width * height);
  floor.fill(1);
  return {
    minX: 0,
    minY: 0,
    cellSize,
    width,
    height,
    floor,
    blocked: new Uint8Array(width * height),
    room: new Int32Array(width * height).fill(-1),
  };
}

function blockRect(grid: RoomFloorGrid, minX: number, minY: number, maxX: number, maxY: number): void {
  for (let j = 0; j < grid.height; j++) {
    const y = grid.minY + (j + 0.5) * grid.cellSize;
    if (y < minY || y > maxY) continue;
    for (let i = 0; i < grid.width; i++) {
      const x = grid.minX + (i + 0.5) * grid.cellSize;
      if (x >= minX && x <= maxX) grid.blocked[j * grid.width + i] = 1;
    }
  }
}

const floorPolygon = (width: number, height: number): RoomPlanPoint[] => [
  { x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: height }, { x: 0, y: height },
];

const anchor = (key: string, label: string, x: number, y: number): RoomFootprintAnchor => ({ key, label, x, y });

const explicit3BhkRooms: Array<{ key: string; label: string; bounds: [number, number, number, number] }> = [
  { key: "living", label: "Living Room", bounds: [0.20, 0.20, 6.00, 6.50] },
  { key: "dining", label: "Dining Area", bounds: [6.20, 0.20, 9.10, 3.55] },
  { key: "bedroom-2", label: "Bedroom 2", bounds: [0.20, 6.78, 3.98, 10.78] },
  { key: "kitchen", label: "Kitchen", bounds: [4.22, 6.78, 7.58, 10.78] },
  { key: "master-bedroom", label: "Master Bedroom", bounds: [9.43, 6.78, 13.80, 10.78] },
  { key: "bedroom-3", label: "Bedroom 3", bounds: [9.43, 0.20, 13.80, 4.40] },
  { key: "common-bath", label: "Common Bathroom", bounds: [6.20, 4.65, 8.00, 6.50] },
  { key: "master-ensuite", label: "Master Ensuite", bounds: [10.62, 4.72, 13.80, 6.50] },
  { key: "circulation", label: "Main Circulation", bounds: [8.20, 3.72, 9.12, 6.50] },
];

function profilePolygon([minX, minY, maxX, maxY]: [number, number, number, number]): RoomPlanPoint[] {
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

function profileAnchor(room: typeof explicit3BhkRooms[number]): RoomFootprintAnchor {
  const [minX, minY, maxX, maxY] = room.bounds;
  return anchor(room.key, room.label, (minX + maxX) / 2, (minY + maxY) / 2);
}

test("trusted explicit IfcSpace profiles remain nine separate physical rooms across connected doorways", () => {
  const grid = createGrid(280, 220, 0.05);
  const anchors = explicit3BhkRooms.map(profileAnchor);
  const explicitSpacePolygons = Object.fromEntries(explicit3BhkRooms.map((room) => [room.key, profilePolygon(room.bounds)]));

  const result = reconstructRoomsFromWallTopology({
    floorPolygon: floorPolygon(14, 11),
    anchors,
    grid,
    explicitSpacePolygons,
    maxAnchorSnapMeters: 0.25,
  });

  assert.equal(result.regions.length, 9);
  assert.equal(result.regions.filter((room) => room.regionKind === "physical-room").length, 9);
  assert.ok(result.regions.every((room) => room.source === "ifc-space-solid-v1"));
  assert.equal(result.openPlanComponentCount, 0);
  assert.deepEqual(
    result.regions.map((room) => room.anchor.label).sort(),
    explicit3BhkRooms.map((room) => room.label).sort(),
  );

  const expectedArea = 122.1976;
  const actualArea = result.regions.reduce((sum, room) => sum + room.areaM2, 0);
  assert.ok(Math.abs(actualArea - expectedArea) < 0.02, `expected ${expectedArea}, received ${actualArea}`);
  assert.equal(new Set(result.regions.flatMap((room) => room.cells)).size,
    result.regions.reduce((sum, room) => sum + room.cells.length, 0), "room raster ownership must not overlap");
  assert.ok(result.regions.every((room) => room.polygon.length === 4), "the source room profiles are rectangular");
  assert.equal(shouldUseTopologyRoomRegions(1, result.regions.length, result.coverageRatio), true);
});

test("complete explicit IFC profiles remain physical rooms when their placement anchors sit outside the profile", () => {
  const grid = createGrid(280, 220, 0.05);
  const anchors = explicit3BhkRooms.map((room) => {
    const [minX, minY, maxX, maxY] = room.bounds;
    // Model IfcSpace placements that are on/just outside the room's west wall.
    return anchor(room.key, room.label, Math.max(0.03, minX - 0.12), (minY + maxY) / 2);
  });
  const explicitSpacePolygons = Object.fromEntries(explicit3BhkRooms.map((room) => [room.key, profilePolygon(room.bounds)]));

  const result = reconstructRoomsFromWallTopology({
    floorPolygon: floorPolygon(14, 11),
    anchors,
    grid,
    explicitSpacePolygons,
    maxAnchorSnapMeters: 0.25,
  });

  assert.equal(result.regions.length, 9);
  assert.ok(result.regions.every((room) => room.regionKind === "physical-room"));
  assert.ok(result.regions.every((room) => room.polygon.length === 4));
  assert.ok(result.regions.every((room) => room.cells.length > 0));
  assert.ok(result.regions.every((room) => room.anchor.snappedX >= room.polygon.reduce((min, point) => Math.min(min, point.x), Infinity)));
  assert.ok(result.warnings.some((warning) => warning.includes("placement anchors were used only to annotate")));
});

test("overlapping explicit IFC profiles are rejected rather than silently creating overlapping rooms", () => {
  const grid = createGrid(60, 40, 0.1);
  const result = reconstructRoomsFromWallTopology({
    floorPolygon: floorPolygon(6, 4),
    anchors: [anchor("a", "A", 1.5, 2), anchor("b", "B", 4.5, 2)],
    grid,
    explicitSpacePolygons: {
      a: profilePolygon([0.2, 0.2, 3.5, 3.8]),
      b: profilePolygon([2.5, 0.2, 5.8, 3.8]),
    },
    maxAnchorSnapMeters: 0.25,
  });

  assert.equal(result.regions.length, 0, "a profile set with an overlap must not become ceiling-ready rooms");
});

test("multiple anchors without explicit profiles do not become one whole-floor room", () => {
  const grid = createGrid(60, 40, 0.1);
  const result = reconstructRoomsFromWallTopology({
    floorPolygon: floorPolygon(6, 4),
    anchors: [anchor("living", "Living Area", 1.5, 2), anchor("dining", "Dining Area", 4.5, 2)],
    grid,
    maxAnchorSnapMeters: 0.25,
  });

  assert.equal(result.physicalComponentCount, 1);
  assert.equal(result.regions.length, 0);
  assert.ok(result.warnings.some((warning) => warning.includes("2D room definition")));
});

test("separate wall-enclosed components remain separate physical rooms", () => {
  const grid = createGrid(60, 40, 0.1);
  // Closed outer shell plus one full-height partition. Wall cells are excluded
  // from the walkable grid, so the two room interiors become separate components.
  blockRect(grid, 0, 0, 0.2, 4);
  blockRect(grid, 5.8, 0, 6, 4);
  blockRect(grid, 0, 0, 6, 0.2);
  blockRect(grid, 0, 3.8, 6, 4);
  blockRect(grid, 2.9, 0.2, 3.1, 3.8);
  const result = reconstructRoomsFromWallTopology({
    floorPolygon: floorPolygon(6, 4),
    anchors: [anchor("left", "Left Room", 1.5, 2), anchor("right", "Right Room", 4.5, 2)],
    grid,
    maxAnchorSnapMeters: 0.25,
  });

  assert.equal(result.physicalComponentCount, 2);
  assert.equal(result.regions.length, 2);
  assert.ok(result.regions.every((region) => region.regionKind === "physical-room"));
});

test("turn-aware grid contour tracing preserves an L-shaped boundary without a diagonal chord", () => {
  const grid = createGrid(4, 4, 0.25);
  const cells: number[] = [];
  for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) cells.push(j * 4 + i);
  for (let j = 2; j < 4; j++) for (let i = 0; i < 2; i++) cells.push(j * 4 + i);
  const loops = traceGridBoundaryLoops(grid, cells);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 6);
  assert.ok(Math.abs(polygonAreaForTest(loops[0]) - 0.75) < 1e-6);
});

test("diagonally touching cells trace as two contours rather than one triangular shortcut", () => {
  const grid = createGrid(2, 2, 1);
  const loops = traceGridBoundaryLoops(grid, [0, 3]);
  assert.equal(loops.length, 2);
  assert.ok(loops.every((loop) => loop.length === 4));
});

function polygonAreaForTest(ring: RoomPlanPoint[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) / 2;
}

test("topology fallback is not allowed to replace a larger set of wall-graph faces unless it has more verified regions", () => {
  assert.equal(shouldUseTopologyRoomRegions(7, 5, 0.99), false);
  assert.equal(shouldUseTopologyRoomRegions(5, 7, 0.99), true);
  assert.equal(shouldUseTopologyRoomRegions(0, 1, 0.99), true);
  assert.equal(shouldUseTopologyRoomRegions(0, 0, 1), false);
  // With no planar graph faces, independently validated topology regions are
  // the only available rooms. Keep them and leave aggregate floor gaps open.
  assert.equal(shouldUseTopologyRoomRegions(0, 7, 0.6), true);
});
