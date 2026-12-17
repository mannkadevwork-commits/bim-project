import test from "node:test";
import assert from "node:assert/strict";
import { reconstructRoomsFromWallFootprints, type WallFootprint } from "./RoomPlanarGraph";

// Wall centre-lines independently read from the uploaded IFC4 files. Neither
// file contains IfcRelSpaceBoundary records or IfcSpace Body geometry, so the
// physical room outlines must come from these wall footprints.
type Segment = readonly [number, number, number, number];

const oneBhkWalls: Segment[] = [
  [0, 0, 0, 3.4], [0, 0, 4.4, 0], [0, 3.4, 0, 7], [0, 3.4, 4.4, 3.4], [0, 7, 4.4, 7],
  [4.4, 0, 4.4, 3.4], [4.4, 0, 8, 0], [4.4, 3.4, 4.4, 5.2], [4.4, 3.4, 4.4, 7], [4.4, 3.4, 6.2, 3.4],
  [4.4, 3.4, 8, 3.4], [4.4, 5.2, 4.4, 7], [4.4, 5.2, 6.2, 5.2], [4.4, 5.2, 8, 5.2],
  [4.4, 7, 8, 7], [6.2, 3.4, 6.2, 5.2], [8, 0, 8, 3.4], [8, 5.2, 8, 7],
];

const twoBhkWalls: Segment[] = [
  [0, 0, 0, 4.2], [0, 0, 6.2, 0], [0, 4.2, 0, 9], [0, 4.2, 4.1, 4.2], [0, 4.2, 6.2, 4.2], [0, 9, 4.1, 9],
  [4.1, 4.2, 4.1, 9], [4.1, 4.2, 6.2, 4.2], [4.1, 9, 6.2, 9], [6.2, 0, 6.2, 4.2], [6.2, 0, 11, 0],
  [6.2, 4.2, 6.2, 9], [6.2, 4.2, 8.8, 4.2], [6.2, 4.2, 11, 4.2], [6.2, 9, 8.8, 9],
  [8.8, 4.2, 8.8, 6.2], [8.8, 4.2, 8.8, 9], [8.8, 4.2, 11, 4.2], [8.8, 6.2, 8.8, 9], [8.8, 6.2, 11, 6.2],
  [8.8, 9, 11, 9], [11, 0, 11, 4.2], [11, 4.2, 11, 6.2], [11, 6.2, 11, 9],
];

function wallSegment(id: string, [x1, y1, x2, y2]: Segment, thickness = 0.2): WallFootprint {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  const nx = -dy / length;
  const ny = dx / length;
  const ox = nx * thickness * 0.5;
  const oy = ny * thickness * 0.5;
  return {
    id,
    points: [
      { x: x1 + ox, y: y1 + oy },
      { x: x2 + ox, y: y2 + oy },
      { x: x2 - ox, y: y2 - oy },
      { x: x1 - ox, y: y1 - oy },
    ],
  };
}

function analyze(segments: Segment[]) {
  const walls = segments.map((segment, index) => wallSegment(`ifc-wall-${index + 1}`, segment));
  return reconstructRoomsFromWallFootprints({ walls });
}

test("HCI_Test_1BHK.ifc wall graph reconstructs five complete physical rooms", () => {
  const result = analyze(oneBhkWalls);
  assert.equal(result.wallGraphFaceCount, 5);
  assert.equal(result.faces.length, 5);
  assert.ok(result.faces.every((face) => face.geometrySource === "wall-face-reconstruction"));
  assert.ok(result.faces.every((face) => face.polygon.length >= 4));
  assert.ok(result.faces.every((face) => face.areaM2 > 2.5), "no thin triangular slivers may be published as rooms");
  assert.ok(result.faces.reduce((sum, face) => sum + face.areaM2, 0) > 48);
});

test("HCI_Test_2BHK.ifc wall graph reconstructs seven complete physical rooms", () => {
  const result = analyze(twoBhkWalls);
  assert.equal(result.wallGraphFaceCount, 7);
  assert.equal(result.faces.length, 7);
  assert.ok(result.faces.every((face) => face.geometrySource === "wall-face-reconstruction"));
  assert.ok(result.faces.every((face) => face.polygon.length >= 4));
  assert.ok(result.faces.every((face) => face.areaM2 > 3.5), "no triangular semantic partitions may be published as rooms");
  assert.ok(result.faces.reduce((sum, face) => sum + face.areaM2, 0) > 90);
});
