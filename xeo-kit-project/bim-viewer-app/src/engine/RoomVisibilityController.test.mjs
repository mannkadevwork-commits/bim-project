import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RoomVisibilityController,
  isPointInRoomFootprint,
  isRoomDiagnosticHelper,
} from './RoomVisibilityController.js';

const room = {
  id: 'bedroom-1',
  floorY: 0,
  recommendedCeilingY: 2.8,
  boundary: {
    outer: [
      { x: 0, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 4 }, { x: 0, z: 4 },
    ],
    holes: [[
      { x: 2, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 2 }, { x: 2, z: 2 },
    ]],
  },
  boundaryWallGlobalIds: ['wall-east'],
  elements: [{ globalId: 'native-bed', center: { x: 2.5, y: 0.5, z: 2.5 }, size: { x: 2, z: 1.8, height: 0.8 } }],
  semanticSpaces: [],
};

const makeViewer = () => {
  const wall = { id: 'wall-east', type: 'IfcWall', aabb: [4.8, 0, 0, 5.1, 2.8, 4], visible: true, opacity: 1, pickable: true, collidable: true };
  const wallWest = { id: 'wall-west', type: 'IfcWall', aabb: [-0.1, 0, 0, 0.1, 2.8, 4], visible: true, opacity: 1, pickable: true, collidable: true };
  const wallNorth = { id: 'wall-north', type: 'IfcWall', aabb: [0, 0, -0.1, 5, 2.8, 0.1], visible: true, opacity: 1, pickable: true, collidable: true };
  const wallSouth = { id: 'wall-south', type: 'IfcWall', aabb: [0, 0, 3.9, 5, 2.8, 4.1], visible: true, opacity: 1, pickable: true, collidable: true };
  const bed = { id: 'native-bed', type: 'IfcFurnishingElement', aabb: [1.5, 0, 2, 3.5, 0.8, 3], visible: true, opacity: 1, pickable: true, collidable: true };
  const outsideWall = { id: 'wall-outside', type: 'IfcWall', aabb: [8, 0, 0, 8.2, 2.8, 4], visible: true, opacity: 1, pickable: true, collidable: true };
  // Perimeter wall is slightly outside the clear-room polygon and has no
  // explicit GlobalId association; it must still be retained by AABB overlap.
  const perimeterWall = { id: 'wall-perimeter-fragment', type: 'IfcWall', aabb: [5.04, 0, 0.6, 5.22, 2.8, 3.4], visible: true, opacity: 1, pickable: true, collidable: true };
  const floor = { id: 'floor-room', type: 'IfcSlab', aabb: [0, -0.15, 0, 5, 0.05, 4], visible: true, opacity: 1, pickable: true, collidable: true };
  const ceiling = { id: 'ceiling-room', type: 'IfcCovering', aabb: [0, 2.75, 0, 5, 2.9, 4], visible: true, opacity: 1, pickable: true, collidable: true };
  const guideMeta = { id: 'guide-1', name: 'Invisible room-boundary guide - Bedroom 1 east wall', type: 'IfcBuildingElementProxy' };
  const guide = { id: 'guide-1', type: 'IfcBuildingElementProxy', aabb: [4.9, 0, 1, 5, 2.8, 3], visible: true, opacity: 1, pickable: true, collidable: true };
  const outsideAsset = { id: 'asset-kitchen', aabb: [8, 0, 8, 9, 1, 9], visible: true, opacity: 1, pickable: true, collidable: true, _assetMeta: { instanceId: 'asset-kitchen', assetFormat: 'glb' } };
  const bedAsset = { id: 'asset-bed', aabb: [1, 0, 1, 3, 1, 3], visible: true, opacity: 1, pickable: true, collidable: true, _assetMeta: { instanceId: 'asset-bed', assetFormat: 'glb' } };
  const mainModel = { id: 'main_structure' };
  const cameraListeners = new Map();
  const camera = {
    eye: [7, 4, 7],
    on(event, handler) {
      const handlers = cameraListeners.get(event) || new Set();
      handlers.add(handler);
      cameraListeners.set(event, handlers);
      return { event, handler };
    },
    off(subscription) {
      if (!subscription) return;
      cameraListeners.get(subscription.event)?.delete(subscription.handler);
    },
    emit(event = 'viewMatrix') {
      cameraListeners.get(event)?.forEach((handler) => handler());
    },
  };
  [wall, wallWest, wallNorth, wallSouth, bed, outsideWall, perimeterWall, floor, ceiling, guide].forEach((entity) => { entity.model = mainModel; });
  const scene = {
    objects: Object.fromEntries([wall, wallWest, wallNorth, wallSouth, bed, outsideWall, perimeterWall, floor, ceiling, guide].map((item) => [item.id, item])),
    models: {
      main_structure: mainModel,
      'asset-kitchen': outsideAsset,
      'asset-bed': bedAsset,
    },
  };
  const viewer = {
    scene,
    camera,
    metaScene: { metaObjects: { 'guide-1': guideMeta } },
  };
  return { viewer, camera, wall, wallWest, wallNorth, wallSouth, bed, outsideWall, perimeterWall, floor, ceiling, guide, outsideAsset, bedAsset };
};

test('room footprint excludes holes and includes its boundary', () => {
  assert.equal(isPointInRoomFootprint({ x: 1, z: 1 }, room), true);
  assert.equal(isPointInRoomFootprint({ x: 2.5, z: 1.5 }, room), false);
  assert.equal(isPointInRoomFootprint({ x: 0, z: 2 }, room), true);
  assert.equal(isPointInRoomFootprint({ x: 7, z: 2 }, room), false);
});

test('room-only keeps native room elements, boundary walls, floor and room assets', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });

  assert.equal(state.wall.visible, true);
  assert.equal(state.perimeterWall.visible, true, 'wall touching the room boundary remains visible even when its centre is outside');
  assert.equal(state.bed.visible, true);
  assert.equal(state.floor.visible, true);
  assert.equal(state.bedAsset.visible, true);
  assert.equal(state.outsideWall.visible, false);
  assert.equal(state.outsideAsset.visible, false);
  assert.equal(state.ceiling.visible, false);
});

test('ghost surroundings preserve visibility but make outside objects faint and non-pickable', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'ghost-surroundings', { assetIds: ['asset-bed'] });

  assert.equal(state.outsideWall.visible, true);
  assert.equal(state.outsideWall.opacity, 0.18);
  assert.equal(state.outsideWall.pickable, false);
  assert.equal(state.outsideWall.collidable, false);
  assert.equal(state.bed.opacity, 1);
  assert.equal(state.bed.pickable, true);
});

test('full-building restores the pre-isolation visibility and interaction state', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'ghost-surroundings', { assetIds: ['asset-bed'] });
  controller.apply(room, 'full-building');

  assert.equal(state.outsideWall.visible, true);
  assert.equal(state.outsideWall.opacity, 1);
  assert.equal(state.outsideWall.pickable, true);
  assert.equal(state.outsideWall.collidable, true);
  assert.equal(state.ceiling.visible, true);
});

test('diagnostic room-boundary guides are recognized and never pickable after restore', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  assert.equal(isRoomDiagnosticHelper(state.guide, state.viewer.metaScene.metaObjects['guide-1']), true);
  controller.markDiagnosticHelpersNonInteractive();
  assert.equal(state.guide.visible, false);
  assert.equal(state.guide.pickable, false);
  assert.equal(state.guide.collidable, false);
  controller.apply(room, 'room-only', { assetIds: [] });
  controller.apply(room, 'full-building');
  assert.equal(state.guide.visible, false);
  assert.equal(state.guide.pickable, false);
  assert.equal(state.guide.collidable, false);
});

test('restoring room-only mode does not reveal an IFC object hidden by a structural edit', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer, { isStructurallyHidden: (id) => id === 'wall-east' });
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  controller.apply(room, 'full-building');
  assert.equal(state.wall.visible, false);
});


test('room-only retains wall fragments that sit slightly outside the clear room boundary', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  assert.equal(state.perimeterWall.visible, true);
  assert.equal(state.outsideWall.visible, false);
});

test('room-only keeps doors and windows whose bounds cross the room boundary', () => {
  const state = makeViewer();
  const windowEntity = { id: 'window-fragment', type: 'IfcWindow', aabb: [4.92, 0.8, 1.4, 5.18, 2.0, 2.6], visible: true, opacity: 1, pickable: true, collidable: true, model: state.wall.model };
  state.viewer.scene.objects[windowEntity.id] = windowEntity;
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  assert.equal(windowEntity.visible, true);
});


test('resolves a boundary wall by GlobalId stored inside IFC metadata properties', () => {
  const state = makeViewer();
  const propertyBackedWall = { id: 'express-id-701', type: 'Mesh', aabb: [7, 0, 0, 7.2, 2.8, 4], visible: true, opacity: 1, pickable: true, collidable: true, model: state.wall.model };
  state.viewer.scene.objects[propertyBackedWall.id] = propertyBackedWall;
  state.viewer.metaScene.metaObjects[propertyBackedWall.id] = {
    id: propertyBackedWall.id,
    type: 'IfcWall',
    properties: { GlobalId: { value: 'wall-east' } },
  };
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  assert.equal(propertyBackedWall.visible, true);
});


test('room-only keeps parametric/adopted boundary walls by wall identity metadata', () => {
  const state = makeViewer();
  const adoptedWall = {
    id: 'parametric-wall-1', type: 'IfcWall', aabb: [8, 0, 8, 9, 2.8, 9],
    visible: true, opacity: 1, pickable: true, collidable: true,
    _hciParametricWall: { wallId: 'sketch-wall-1' },
  };
  state.viewer.scene.objects[adoptedWall.id] = adoptedWall;
  const roomWithAdoptedBoundary = { ...room, boundaryWallIds: ['sketch-wall-1'] };
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(roomWithAdoptedBoundary, 'room-only');
  assert.equal(adoptedWall.visible, true);
  assert.equal(state.outsideWall.visible, false);
});

test('room-only keeps the room-selection overlay visible but only pickable in explicit room-pick mode', () => {
  const state = makeViewer();
  const overlay = {
    id: 'hci-room-selection-bedroom-1',
    visible: true,
    opacity: 0.012,
    pickable: false,
    collidable: false,
    _hciRoomSelectionSurface: true,
    _hciRoomPickable: false,
    model: state.viewer.scene.models.main_structure,
  };
  state.viewer.scene.objects[overlay.id] = overlay;

  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });

  assert.equal(overlay.visible, true, 'room overlay remains available as a subtle selection surface');
  assert.equal(overlay.pickable, false, 'normal modelling clicks should pass through to the IFC slab');
  assert.equal(state.floor.pickable, true, 'the actual IFC slab remains independently pickable');

  overlay._hciRoomPickable = true;
  controller.refresh();
  assert.equal(overlay.visible, true);
  assert.equal(overlay.pickable, true, 'explicit room-pick mode enables the room footprint');
  assert.equal(state.floor.pickable, true);

  overlay._hciRoomPickable = false;
  controller.refresh();
  assert.equal(overlay.pickable, false, 'disabling room-pick mode restores surface-first picking');

  // Returning to building visibility restores the captured scene snapshot.
  // The room-pick marker must still win over that older snapshot.
  overlay._hciRoomPickable = true;
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  controller.apply(room, 'full-building');
  assert.equal(overlay.pickable, true, 'explicit room picking survives visibility-mode restore');
  overlay._hciRoomPickable = false;
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  controller.apply(room, 'full-building');
  assert.equal(overlay.pickable, false, 'restoring building visibility cannot re-enable stale room picking');
});


test('room cutaway hides only the nearest wall sides without alpha transparency artifacts', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-cutaway', { assetIds: ['asset-bed'] });

  assert.equal(state.wall.visible, false, 'camera-facing east wall is removed from the live view');
  assert.equal(state.wallSouth.visible, false, 'adjacent south wall is removed for a corner view');
  assert.equal(state.wallWest.visible, true, 'far-side wall remains fully visible');
  assert.equal(state.wallNorth.visible, true, 'far-side wall remains fully visible');
  assert.equal(state.wall.opacity, 1, 'cutaway no longer relies on translucent IFC surfaces');
  assert.equal(state.wall.pickable, true, 'the source wall interaction flag is preserved for restoration');
  assert.equal(state.floor.visible, true);
  assert.equal(state.bedAsset.visible, true);
  assert.equal(state.outsideWall.visible, false);
});

test('room cutaway follows the active camera side and restores hidden walls on exit', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-cutaway', { assetIds: ['asset-bed'] });
  assert.equal(state.wall.visible, false);
  assert.equal(state.wallSouth.visible, false);

  state.camera.eye = [-5, 4, -5];
  state.camera.emit('viewMatrix');
  assert.equal(state.wall.visible, true, 'east wall is restored after orbiting to the opposite side');
  assert.equal(state.wallSouth.visible, true, 'south wall is restored after orbiting away');
  assert.equal(state.wallWest.visible, false, 'west wall becomes a cutaway side');
  assert.equal(state.wallNorth.visible, false, 'north wall becomes the second cutaway side');

  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  assert.equal(state.wallWest.visible, true, 'switching to Room view restores hidden wall panels');
  assert.equal(state.wallNorth.visible, true);
  controller.apply(room, 'full-building');
  assert.equal(state.wallSouth.visible, true);
});

test('top-plan camera direction does not arbitrarily remove room boundary walls', () => {
  const state = makeViewer();
  const controller = new RoomVisibilityController(state.viewer);
  state.camera.eye = [2.5, 12, 2];
  controller.apply(room, 'room-cutaway');
  assert.equal(state.wall.visible, true);
  assert.equal(state.wallWest.visible, true);
  assert.equal(state.wallNorth.visible, true);
  assert.equal(state.wallSouth.visible, true);
});

test('room-only rejects a whole-storey floor slab whose AABB merely overlaps the selected room', () => {
  const state = makeViewer();
  const wholeStoreySlab = {
    id: 'whole-storey-slab', type: 'IfcSlab', aabb: [-10, -0.15, -10, 10, 0.05, 10],
    visible: true, opacity: 1, pickable: true, collidable: true, model: state.wall.model,
  };
  state.viewer.scene.objects[wholeStoreySlab.id] = wholeStoreySlab;
  const controller = new RoomVisibilityController(state.viewer);
  controller.apply(room, 'room-only', { assetIds: ['asset-bed'] });
  assert.equal(state.floor.visible, true, 'the room-sized floor slab remains visible');
  assert.equal(wholeStoreySlab.visible, false, 'a whole-level slab cannot flood the room workspace');
});
