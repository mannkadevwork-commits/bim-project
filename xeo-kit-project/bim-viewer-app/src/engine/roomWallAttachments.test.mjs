import test from 'node:test';
import assert from 'node:assert/strict';
import { collectCameraFacingWallAttachments } from './roomWallAttachments.mjs';
import { selectCameraFacingRoomWalls } from './roomWallCutaway.mjs';

const room = {
  id: 'room-a',
  floorY: 0,
  recommendedCeilingY: 2.8,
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

const wall = (id, aabb) => ({
  target: { id, type: 'IfcWall', aabb, visible: true },
  base: { visible: true, pickable: true, collidable: true },
});

const makeEntity = (id, type, aabb, extra = {}) => ({
  id,
  type,
  aabb,
  visible: true,
  pickable: true,
  collidable: true,
  ...extra,
});

const selectedWalls = [
  wall('wall-south', [1, 0, -0.1, 3, 2.8, 0.1]),
  wall('wall-east', [3.9, 0, 1, 4.1, 2.8, 3]),
  wall('wall-north', [1, 0, 3.9, 3, 2.8, 4.1]),
  wall('wall-west', [-0.1, 0, 1, 0.1, 2.8, 3]),
];

const selectedCandidates = (cameraEye) => selectCameraFacingRoomWalls(room, cameraEye, selectedWalls);

const collect = ({ cameraEye = [4.8, 2.2, -0.8], objects, metadata = {}, walls = selectedCandidates(cameraEye) }) => (
  collectCameraFacingWallAttachments({
    room,
    cameraEye,
    sceneObjects: objects,
    getMeta: (entity) => metadata[entity.id] || null,
    snapshots: new Map(objects.map((entity) => [entity, { visible: true, pickable: true, collidable: true }])),
    wallCandidates: walls,
    metaObjects: metadata,
  })
);

test('camera-facing wall cutaway includes windows and doors embedded in the selected wall sides', () => {
  const eastWindow = makeEntity('window-east', 'IfcWindow', [3.88, 0.8, 1.3, 4.12, 2.0, 2.7]);
  const southDoor = makeEntity('door-south', 'IfcDoor', [1.35, 0, -0.14, 2.55, 2.2, 0.14]);
  const farWindow = makeEntity('window-west', 'IfcWindow', [-0.12, 0.8, 1.3, 0.12, 2.0, 2.7]);
  const result = collect({ objects: [eastWindow, southDoor, farWindow] });
  const hiddenIds = result.map((entry) => entry.target.id);
  assert.ok(hiddenIds.includes('window-east'));
  assert.ok(hiddenIds.includes('door-south'));
  assert.ok(!hiddenIds.includes('window-west'));
});

test('host-linked wall fixtures are hidden with their selected wall even when their IFC type is generic', () => {
  const wallMountedDisplay = makeEntity('display-east', 'IfcFurnishingElement', [3.88, 0.7, 1.2, 4.12, 2.1, 2.8]);
  const result = collect({
    objects: [wallMountedDisplay],
    metadata: { 'display-east': { id: 'display-east', type: 'IfcFurnishingElement', properties: { HostWallGlobalId: { value: 'wall-east' } } } },
  });
  assert.deepEqual(result.map((entry) => entry.target.id), ['display-east']);
});

test('window subcomponents are hidden with their hosted window', () => {
  const windowEntity = makeEntity('window-east', 'IfcWindow', [3.88, 0.8, 1.3, 4.12, 2.0, 2.7]);
  const glassPanel = makeEntity('glass-east', 'IfcPlate', [3.9, 0.9, 1.4, 4.1, 1.9, 2.6]);
  const result = collect({
    objects: [windowEntity, glassPanel],
    metadata: {
      'window-east': { id: 'window-east', type: 'IfcWindow' },
      'glass-east': { id: 'glass-east', type: 'IfcPlate', name: 'Glazing panel', parent: 'window-east' },
    },
  });
  assert.deepEqual(new Set(result.map((entry) => entry.target.id)), new Set(['window-east', 'glass-east']));
});

test('interior glass furniture is not treated as a wall opening', () => {
  const glassTable = makeEntity('glass-table', 'IfcFurnishingElement', [3.75, 0, 1.2, 4.1, 0.7, 2.8], { name: 'Glass coffee table' });
  const result = collect({ objects: [glassTable] });
  assert.deepEqual(result, []);
});

test('cutaway opening components follow the selected camera side', () => {
  const eastWindow = makeEntity('window-east', 'IfcWindow', [3.88, 0.8, 1.3, 4.12, 2.0, 2.7]);
  const westWindow = makeEntity('window-west', 'IfcWindow', [-0.12, 0.8, 1.3, 0.12, 2.0, 2.7]);
  const eastResult = collect({ cameraEye: [4.8, 2.2, 2], objects: [eastWindow, westWindow] });
  assert.deepEqual(eastResult.map((entry) => entry.target.id), ['window-east']);
  const westResult = collect({ cameraEye: [-0.8, 2.2, 2], objects: [eastWindow, westWindow] });
  assert.deepEqual(westResult.map((entry) => entry.target.id), ['window-west']);
});

test('wall-hosted elements outside the room height are preserved', () => {
  const overheadFixture = makeEntity('fixture-above', 'IfcFurnishingElement', [3.88, 3.4, 1.3, 4.12, 3.8, 2.7], {
    hostWallId: 'wall-east',
  });
  const result = collect({ objects: [overheadFixture] });
  assert.deepEqual(result, []);
});

test('attachments stay selected after they have been hidden by the previous cutaway pass', () => {
  const eastWindow = makeEntity('window-east', 'IfcWindow', [3.88, 0.8, 1.3, 4.12, 2.0, 2.7]);
  eastWindow.visible = false;
  const snapshots = new Map([[eastWindow, { visible: true, pickable: true, collidable: true }]]);
  const result = collectCameraFacingWallAttachments({
    room,
    cameraEye: [4.8, 2.2, 2],
    sceneObjects: [eastWindow],
    getMeta: () => null,
    snapshots,
    wallCandidates: selectedCandidates([4.8, 2.2, 2]),
    metaObjects: {},
  });
  assert.deepEqual(result.map((entry) => entry.target.id), ['window-east']);
});
