import test from 'node:test';
import assert from 'node:assert/strict';
import { getCameraFacingRoomEdges, selectCameraFacingRoomWalls } from './roomWallCutaway.mjs';

const room = {
  id: 'bedroom',
  boundary: {
    outer: [
      { x: 0, z: 0 },
      { x: 4, z: 0 },
      { x: 4, z: 4 },
      { x: 0, z: 4 },
    ],
    holes: [],
  },
};

const wall = (id, aabb) => ({ target: { id, aabb }, base: { visible: true } });
const candidates = [
  wall('south', [1, 0, -0.1, 3, 2.8, 0.1]),
  wall('east', [3.9, 0, 1, 4.1, 2.8, 3]),
  wall('north', [1, 0, 3.9, 3, 2.8, 4.1]),
  wall('west', [-0.1, 0, 1, 0.1, 2.8, 3]),
];

test('camera close to one side hides only that side wall', () => {
  const hidden = selectCameraFacingRoomWalls(room, [7, 2.2, 2], candidates);
  assert.deepEqual(hidden.map((entry) => entry.target.id), ['east']);
});

test('camera close to a corner hides only the two adjacent camera-facing walls', () => {
  const hidden = selectCameraFacingRoomWalls(room, [4.8, 2.2, -0.8], candidates);
  assert.deepEqual(new Set(hidden.map((entry) => entry.target.id)), new Set(['east', 'south']));
  assert.equal(hidden.length, 2);
});

test('walls return when camera moves beyond the near-wall distance', () => {
  assert.deepEqual(getCameraFacingRoomEdges(room, [12, 2.2, 2]), []);
  assert.deepEqual(selectCameraFacingRoomWalls(room, [12, 2.2, 2], candidates), []);
});

test('overhead camera does not hide any room walls', () => {
  assert.deepEqual(getCameraFacingRoomEdges(room, [2.01, 8, 2.01]), []);
  assert.deepEqual(selectCameraFacingRoomWalls(room, [2.01, 8, 2.01], candidates), []);
});

test('wall-facing detection is independent of room ring winding', () => {
  const reversed = { ...room, boundary: { ...room.boundary, outer: [...room.boundary.outer].reverse() } };
  const hidden = selectCameraFacingRoomWalls(reversed, [7, 2.2, 2], candidates);
  assert.deepEqual(hidden.map((entry) => entry.target.id), ['east']);
});

test('boundary wall ids select matching IFC walls before AABB fallback', () => {
  const identified = {
    ...room,
    boundaryWallIds: ['south-guid', 'east-guid', 'north-guid', 'west-guid'],
  };
  const identifiedCandidates = [
    ...candidates,
    { target: { id: 'east-guid', aabb: [1.5, 0, 1, 2.5, 2.8, 3] }, base: { visible: true } },
  ];
  const hidden = selectCameraFacingRoomWalls(identified, [7, 2.2, 2], identifiedCandidates);
  assert.equal(hidden.some((entry) => entry.target.id === 'east-guid'), true);
});

test('camera-facing side selection keeps its prior side inside the exit hysteresis band', () => {
  const initial = getCameraFacingRoomEdges(room, [7, 2.2, 2]);
  assert.deepEqual(initial.map((edge) => edge.index), [1]);
  const retained = getCameraFacingRoomEdges(room, [7.6, 2.2, 2], { previousEdgeIndices: [1] });
  assert.deepEqual(retained.map((edge) => edge.index), [1]);
  const released = getCameraFacingRoomEdges(room, [8.2, 2.2, 2], { previousEdgeIndices: [1] });
  assert.deepEqual(released, []);
});

test('camera-facing side selection switches when the camera clearly moves to the opposite side', () => {
  const initial = getCameraFacingRoomEdges(room, [7, 2.2, 2]);
  const switched = getCameraFacingRoomEdges(room, [-0.8, 2.2, 2], { previousEdgeIndices: initial.map((edge) => edge.index) });
  assert.deepEqual(switched.map((edge) => edge.index), [3]);
});
