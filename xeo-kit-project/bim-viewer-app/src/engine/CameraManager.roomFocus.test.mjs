import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraManager } from './CameraManager.js';

const makeViewer = () => {
  const flights = [];
  const cameraListeners = new Map();
  let listenerId = 0;
  const camera = {
    eye: [4, 3.2, 5],
    look: [2, 1.4, 2],
    up: [0, 1, 0],
    projection: 'perspective',
    perspective: { fov: 60 },
    ortho: { scale: 10 },
    on(event, callback) {
      const id = ++listenerId;
      cameraListeners.set(id, { event, callback });
      return id;
    },
    off(id) { cameraListeners.delete(id); },
    emit(event) { [...cameraListeners.values()].filter((entry) => entry.event === event).forEach((entry) => entry.callback()); },
    get listenerCount() { return cameraListeners.size; },
  };
  const cameraControl = {
    navMode: 'orbit',
    active: true,
    followPointer: true,
    smartPivot: true,
    pointerEnabled: true,
    constrainVertical: false,
    mouseWheelDollyRate: 0,
    keyboardDollyRate: 15,
    keyboardPanRate: 5,
    keyboardRotationRate: 90,
    dragRotationRate: 360,
    dollyInertia: 0.2,
    panInertia: 0.5,
    rotationInertia: 0.1,
    dollyMinSpeed: 0.04,
    dollyProximityThreshold: 35,
  };
  const scene = {
    aabb: [-1, 0, -1, 9, 3, 9],
    getAABB() { return this.aabb; },
    pick() { return { worldPos: [99, 99, 99] }; },
    models: {},
    objects: {},
  };
  const viewer = {
    scene,
    camera,
    cameraControl,
    cameraFlight: { flyTo: (args, callback) => flights.push({ ...args, onComplete: callback }), duration: 0, fit: false },
  };
  return { viewer, flights, camera, cameraControl, scene };
};

const room = {
  id: 'bedroom-1',
  floorY: 0,
  recommendedCeilingY: 2.8,
  boundary: {
    outer: [
      { x: 0, z: 0 },
      { x: 6, z: 0 },
      { x: 6, z: 4 },
      { x: 0, z: 4 },
    ],
    holes: [],
  },
  elements: [],
};

test('room editing enters a controlled orbit camera, not first-person walk mode', () => {
  const { viewer, flights, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);

  const pose = manager.focusRoomForEditing(room, { duration: 0.6 });

  assert.ok(pose);
  assert.equal(manager.isRoomFocusEditing(), true);
  assert.equal(cameraControl.navMode, 'orbit');
  assert.equal(cameraControl.followPointer, false);
  assert.equal(cameraControl.smartPivot, false);
  assert.deepEqual(flights.at(-1).eye, pose.eye);
  assert.deepEqual(flights.at(-1).look, pose.look);
});

test('selecting an object retargets the same orbit camera to its bounds', () => {
  const { viewer, flights, camera, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);

  const bed = {
    id: 'bed-glb-1',
    aabb: [1, 0, 1, 3, 1.2, 2.5],
  };
  assert.equal(manager.focusEntity(bed, 0.5, 'asset'), true);

  const flight = flights.at(-1);
  assert.deepEqual(flight.look, [2, 0.6, 1.75]);
  assert.equal(flight.projection, 'perspective');
  assert.equal(camera.projection, 'perspective');
  assert.equal(cameraControl.navMode, 'orbit');
  assert.equal(cameraControl.followPointer, false);
  assert.equal(cameraControl.smartPivot, false);
  assert.equal(manager.isRoomFocusEditing(), true);
});

test('wheel zoom in room-edit mode remains centred on the focused item, not the pointer', () => {
  const { viewer, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);
  manager.focusAABB([1, 0, 1, 3, 1.2, 2.5], 0.1, 'bed-glb-1', 'asset');

  const target = [...manager.focusTarget.center];
  manager.zoomToPointer(-80, [400, 300]);

  const vectorAfter = camera.eye.map((value, index) => value - target[index]);
  assert.ok(vectorAfter.every(Number.isFinite));
  assert.notDeepEqual(camera.eye, [99, 99, 99]);
  assert.deepEqual(manager.focusTarget.center, target);
});

test('walk mode and building overview release the room-focus orbit lock', () => {
  const { viewer, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);

  assert.ok(manager.enterRoom(room));
  assert.equal(manager.isRoomFocusEditing(), false);
  assert.equal(cameraControl.navMode, 'firstPerson');

  manager.focusRoomForEditing(room);
  assert.ok(manager.overview(0.1));
  assert.equal(manager.isRoomFocusEditing(), false);
  assert.equal(cameraControl.followPointer, true);
  assert.equal(cameraControl.smartPivot, true);
});

test('camera presets orbit the selected object without losing the room-edit focus target', () => {
  const { viewer, flights, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);
  manager.focusAABB([1, 0, 1, 3, 1.2, 2.5], 0.1, 'bed-glb-1', 'asset');
  const selectedCenter = [...manager.focusTarget.center];

  assert.equal(manager.preset('front', 0.1), true);

  assert.deepEqual(flights.at(-1).look, selectedCenter);
  assert.equal(manager.isRoomFocusEditing(), true);
  assert.equal(cameraControl.navMode, 'orbit');
  assert.equal(cameraControl.followPointer, false);
  assert.equal(cameraControl.smartPivot, false);
});

test('room overview frames concave rooms from a valid interior target', async () => {
  const { getRoomOverviewCameraPose, isPointInsideRoomFootprint } = await import('./roomCameraGeometry.js');
  const lShapedRoom = {
    ...room,
    boundary: {
      outer: [
        { x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 1 },
        { x: 1, z: 1 }, { x: 1, z: 4 }, { x: 0, z: 4 },
      ],
      holes: [],
    },
  };
  const pose = getRoomOverviewCameraPose(lShapedRoom);
  assert.ok(pose);
  assert.equal(isPointInsideRoomFootprint(lShapedRoom, { x: pose.look[0], z: pose.look[2] }), true);
  assert.ok(pose.eye[1] > lShapedRoom.recommendedCeilingY);
});

test('object focus camera stays inside the room when the requested eye crosses a wall boundary', async () => {
  const { clampCameraEyeToRoom, isPointInsideRoomFootprint } = await import('./roomCameraGeometry.js');
  const eye = clampCameraEyeToRoom(room, [2.5, 0.6, 2.5], [20, 2.1, 2.5], { margin: 0.2 });
  assert.ok(eye);
  assert.equal(isPointInsideRoomFootprint(room, { x: eye[0], z: eye[2] }), true);
  assert.ok(eye[0] < 6);
  assert.ok(eye[1] >= 0.45 && eye[1] <= 2.68);
});

test('object focus clamp preserves view direction for a target on the wall boundary', async () => {
  const { clampCameraEyeToRoom, isPointInsideRoomFootprint } = await import('./roomCameraGeometry.js');
  const eye = clampCameraEyeToRoom(room, [5, 1.2, 2], [8, 2.0, 2], { margin: 0.2 });
  assert.ok(eye);
  assert.equal(isPointInsideRoomFootprint(room, { x: eye[0], z: eye[2] }), true);
  assert.ok(eye[0] > 2.5, 'camera should retain the requested +X side of the view');
});

test('large wheel deltas cannot invert the camera through the focused object', () => {
  const { viewer, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);
  manager.focusAABB([1, 0, 1, 3, 1.2, 2.5], 0.1, 'bed-glb-1', 'asset');
  const target = [...manager.focusTarget.center];
  const originalVector = camera.eye.map((value, index) => value - target[index]);

  manager.zoomToPointer(-10000, [400, 300]);
  const vector = camera.eye.map((value, index) => value - target[index]);
  const distance = Math.hypot(...vector);
  const sameSideDot = vector.reduce((sum, value, index) => sum + value * originalVector[index], 0);
  assert.ok(vector.every(Number.isFinite));
  assert.ok(distance > 0.5);
  assert.ok(sameSideDot > 0, 'camera must not cross through the focused object');
});

test('zoom in stops at a comfortable minimum selected-object distance', () => {
  const { viewer, camera, flights } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);
  manager.focusAABB([1, 0, 2, 2, 1, 3], 0.1, 'bed-glb-1', 'asset');

  const target = [...manager.focusTarget.center];
  camera.look = [...target];
  camera.eye = [target[0] + 0.5, target[1] + 0.2, target[2] + 0.2];
  manager.zoom(1, 0.1);
  // The test camera-flight mock records the requested pose; the real Xeokit
  // camera applies that pose asynchronously during its animation.
  const expectedEye = flights.at(-1).eye;
  const distance = Math.hypot(...expectedEye.map((value, index) => value - target[index]));
  assert.ok(distance >= Math.max(0.65, manager.focusTarget.radius * 1.12) - 5e-6);
});


test('room boundary lock is applied after entering and constrains first-person movement to the selected room', () => {
  const { viewer, flights, camera, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);

  const pose = manager.enterRoom(room, { lockBoundary: true });
  assert.ok(pose);
  assert.equal(cameraControl.navMode, 'firstPerson');
  assert.equal(manager.isRoomBoundaryLocked(), false, 'the lock must not clamp the camera during the entry flight');
  assert.equal(camera.listenerCount, 0);

  flights.at(-1).onComplete();
  assert.equal(manager.isRoomBoundaryLocked(), true);
  assert.equal(camera.listenerCount, 1);

  camera.eye = [8, 1.7, 2];
  camera.look = [3, 1.7, 2];
  const directionBefore = camera.look.map((value, index) => value - camera.eye[index]);
  camera.emit('viewMatrix');
  assert.ok(camera.eye[0] < 5.95, 'camera eye should be clamped inside the room boundary');
  assert.ok(camera.eye[0] > 3, 'camera should retain its last safe position and wall clearance');
  const directionAfter = camera.look.map((value, index) => value - camera.eye[index]);
  directionAfter.forEach((value, index) => assert.ok(Math.abs(value - directionBefore[index]) < 1e-6, 'blocked movement must preserve camera heading'));
});

test('free view releases the room clamp without changing camera mode or pose', () => {
  const { viewer, flights, camera, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.enterRoom(room, { lockBoundary: true });
  flights.at(-1).onComplete();

  const eyeBeforeUnlock = [...camera.eye];
  const lookBeforeUnlock = [...camera.look];
  assert.equal(manager.setRoomBoundaryLock(false), true);
  assert.equal(manager.isRoomBoundaryLocked(), false);
  assert.equal(camera.listenerCount, 0);
  assert.equal(cameraControl.navMode, 'firstPerson');
  assert.deepEqual(camera.eye, eyeBeforeUnlock);
  assert.deepEqual(camera.look, lookBeforeUnlock);
});

test('room lock cannot be enabled from an orbit camera without first entering the room', () => {
  const { viewer, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  assert.equal(cameraControl.navMode, 'orbit');
  assert.equal(manager.setRoomBoundaryLock(true, room), false);
  assert.equal(manager.isRoomBoundaryLocked(), false);
});


test('re-locking from free first-person view immediately returns an outside camera to the room', () => {
  const { viewer, flights, camera, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.enterRoom(room, { lockBoundary: true });
  flights.at(-1).onComplete();
  manager.setRoomBoundaryLock(false);

  camera.eye = [9, 1.7, 2];
  camera.look = [3, 1.7, 2];
  assert.equal(cameraControl.navMode, 'firstPerson');
  assert.equal(manager.setRoomBoundaryLock(true, room), true);
  assert.ok(camera.eye[0] < 5.95, 're-lock should clamp immediately, before another camera movement');
  assert.equal(manager.isRoomBoundaryLocked(), true);
});



test('room entry enables slow first-person editing controls and restores the previous SDK settings on exit', () => {
  const { viewer, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  const pose = manager.enterRoom(room);

  assert.ok(pose);
  assert.equal(cameraControl.navMode, 'firstPerson');
  assert.equal(cameraControl.pointerEnabled, true);
  assert.equal(cameraControl.followPointer, false);
  assert.equal(cameraControl.constrainVertical, true);
  assert.equal(cameraControl.mouseWheelDollyRate, 7.5);
  assert.equal(cameraControl.keyboardPanRate, 1.15);
  assert.equal(cameraControl.keyboardDollyRate, 1.4);
  assert.equal(cameraControl.dragRotationRate, 245);
  assert.equal(cameraControl.dollyInertia, 0);

  manager.setOrbit();
  assert.equal(cameraControl.navMode, 'orbit');
  assert.equal(cameraControl.mouseWheelDollyRate, 0);
  assert.equal(cameraControl.keyboardPanRate, 5);
  assert.equal(cameraControl.keyboardDollyRate, 15);
  assert.equal(cameraControl.dragRotationRate, 360);
  assert.equal(cameraControl.panInertia, 0.5);
});

test('room lock does not alter the eye when the user rotates in place', () => {
  const { viewer, flights, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.enterRoom(room, { lockBoundary: true });
  camera.eye = [3, 1.55, 2];
  camera.look = [3, 1.55, 1];
  flights.at(-1).onComplete();

  const fixedEye = [...camera.eye];
  camera.look = [4, 1.7, 2];
  const rotatedLook = [...camera.look];
  camera.emit('viewMatrix');

  assert.deepEqual(camera.eye, fixedEye, 'rotation in place must not trigger a position clamp');
  assert.deepEqual(camera.look, rotatedLook, "the user look direction must remain unrestricted");
  assert.equal(manager.isRoomBoundaryLocked(), true);
});

test('room lock allows movement inside the boundary and blocks only the attempted wall crossing', () => {
  const { viewer, flights, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.enterRoom(room, { lockBoundary: true });
  camera.eye = [3, 1.55, 2];
  camera.look = [3, 1.55, 1];
  flights.at(-1).onComplete();

  camera.eye = [4.5, 1.55, 2];
  camera.look = [4.5, 1.55, 1];
  camera.emit('viewMatrix');
  assert.deepEqual(camera.eye, [4.5, 1.55, 2], 'movement inside the room must remain free');

  camera.eye = [8, 1.55, 2];
  camera.look = [8, 1.55, 1];
  camera.emit('viewMatrix');
  assert.ok(camera.eye[0] < 5.9 && camera.eye[0] > 4.5, 'only the part of the movement crossing the wall should be blocked');
  const viewDirection = camera.look.map((value, index) => value - camera.eye[index]);
  assert.ok(Math.abs(viewDirection[0]) < 1e-6 && Math.abs(viewDirection[2] + 1) < 1e-6, 'collision correction must preserve heading');
});

test('custom orbit pointer zoom is bypassed while navigating inside a room', () => {
  const { viewer, flights, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.enterRoom(room);
  const beforeEye = [...camera.eye];
  const beforeLook = [...camera.look];
  assert.equal(manager.isRoomInteriorNavigating(), true);
  assert.equal(manager.zoomToPointer(-120, [200, 200]), false);
  assert.deepEqual(camera.eye, beforeEye);
  assert.deepEqual(camera.look, beforeLook);
});

test('switching to an orbit camera preset disposes the room boundary lock', () => {
  const { viewer, flights, camera, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.enterRoom(room, { lockBoundary: true });
  flights.at(-1).onComplete();
  assert.equal(manager.isRoomBoundaryLocked(), true);
  assert.equal(camera.listenerCount, 1);

  assert.equal(manager.preset('front', 0.1), true);
  assert.equal(cameraControl.navMode, 'orbit');
  assert.equal(manager.isRoomBoundaryLocked(), false);
  assert.equal(camera.listenerCount, 0);
});

test('room focus orbit keeps its pan target inside the room and preserves camera direction', async () => {
  const { isPointInsideRoomFootprint } = await import('./roomCameraGeometry.js');
  const { viewer, flights, camera, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room, { duration: 0.1 });

  assert.equal(cameraControl.navMode, 'orbit');
  assert.equal(camera.listenerCount, 0, 'the focus boundary is installed after the entry flight');
  flights.at(-1).onComplete();
  assert.equal(camera.listenerCount, 1);

  const initialLook = [...camera.look];
  const initialVector = camera.eye.map((value, index) => value - camera.look[index]);
  const attemptedPan = [initialLook[0] + 30, initialLook[1], initialLook[2]];
  const panDelta = attemptedPan.map((value, index) => value - initialLook[index]);
  camera.look = attemptedPan;
  camera.eye = camera.eye.map((value, index) => value + panDelta[index]);
  camera.emit('viewMatrix');

  assert.equal(isPointInsideRoomFootprint(room, { x: camera.look[0], z: camera.look[2] }), true);
  assert.deepEqual(manager.focusTarget.center, [...camera.look], 'wheel zoom and view presets should follow the latest panned pivot');
  const correctedVector = camera.eye.map((value, index) => value - camera.look[index]);
  correctedVector.forEach((value, index) => {
    assert.ok(Math.abs(value - initialVector[index]) < 1e-5, 'clamping pan must translate eye and look together');
  });
});

test('room focus orbit limits zoom-out distance without forcing the orbit eye inside the floor polygon', async () => {
  const { isPointInsideRoomFootprint } = await import('./roomCameraGeometry.js');
  const { viewer, flights, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room, { duration: 0.1 });
  flights.at(-1).onComplete();

  const look = [...camera.look];
  const direction = camera.eye.map((value, index) => value - look[index]);
  const originalDistance = Math.hypot(...direction);
  camera.eye = look.map((value, index) => value + direction[index] * 8);
  camera.emit('viewMatrix');

  const distance = Math.hypot(...camera.eye.map((value, index) => value - camera.look[index]));
  assert.ok(distance < originalDistance * 8, 'focus mode must clamp building-scale zoom-out');
  assert.ok(distance <= manager.getRoomFocusDistanceLimits().max + 1e-4);
  assert.equal(isPointInsideRoomFootprint(room, { x: camera.look[0], z: camera.look[2] }), true);
  // A perspective orbit camera may sit above/outside the floor footprint; its
  // pivot, not its eye, is the object being constrained in Room Focus.
});

test('updating a focused room polygon rebinds the orbit constraint to the new boundary', async () => {
  const { isPointInsideRoomFootprint } = await import('./roomCameraGeometry.js');
  const { viewer, flights, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room, { duration: 0.1 });
  flights.at(-1).onComplete();

  const expanded = {
    ...room,
    boundary: { outer: [
      { x: -1, z: -1 }, { x: 7, z: -1 }, { x: 7, z: 5 }, { x: -1, z: 5 },
    ], holes: [] },
  };
  assert.equal(manager.updateRoomFocusRoom(expanded), true);
  assert.equal(camera.listenerCount, 1, 'rebind must replace rather than duplicate the view listener');
  camera.look = [20, camera.look[1], camera.look[2]];
  camera.eye = [20 + 4, camera.eye[1], camera.eye[2]];
  camera.emit('viewMatrix');
  assert.equal(isPointInsideRoomFootprint(expanded, { x: camera.look[0], z: camera.look[2] }), true);
  assert.equal(isPointInsideRoomFootprint(expanded, { x: manager.focusTarget.center[0], z: manager.focusTarget.center[2] }), true);
  assert.equal(manager.activeRoom, expanded);
});

test('room focus and room walk are separate states; entering walk disposes the orbit constraint', () => {
  const { viewer, flights, camera, cameraControl } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room, { duration: 0.1 });
  flights.at(-1).onComplete();
  assert.equal(manager.isRoomFocusEditing(), true);
  assert.equal(camera.listenerCount, 1);

  assert.ok(manager.enterRoom(room, { lockBoundary: true }));
  assert.equal(manager.isRoomFocusEditing(), false);
  assert.equal(manager.roomFocusBoundarySubscription, null);
  assert.equal(cameraControl.navMode, 'firstPerson');
  assert.equal(camera.listenerCount, 0, 'walk entry flight must not retain the orbit constraint');
  flights.at(-1).onComplete();
  assert.equal(manager.isRoomBoundaryLocked(), true);
  assert.equal(camera.listenerCount, 1, 'only the first-person wall clamp should remain');
});


test('room camera fit uses the visible editor viewport after side-panel insets', () => {
  const { viewer } = makeViewer();
  viewer.scene.canvas = { canvas: { clientWidth: 1600, clientHeight: 900 } };
  const manager = new CameraManager(viewer);
  manager.setViewportInsets({ left: 300, right: 340, top: 82, bottom: 108 });
  assert.ok(Math.abs(manager.getRoomViewportAspectRatio() - (960 / 710)) < 1e-6);
});

test('room render bounds refine floor and ceiling from linked IFC products', () => {
  const { viewer } = makeViewer();
  const linkedWall = { id: 'express-wall-1', aabb: [-0.12, -0.1, -0.08, 6.12, 3.18, 4.08] };
  viewer.scene.objects[linkedWall.id] = linkedWall;
  viewer.metaScene = { metaObjects: { [linkedWall.id]: { id: linkedWall.id, globalId: 'wall-gid-1', type: 'IfcWall' } } };
  const roomWithWall = { ...room, elements: [{ globalId: 'wall-gid-1' }] };
  const manager = new CameraManager(viewer);
  const bounds = manager.getRoomRenderBounds(roomWithWall);
  assert.ok(bounds[1] <= -0.1, 'actual wall lower bound refines the floor datum');
  assert.ok(bounds[4] >= 3.18, 'actual wall top refines the estimated ceiling height');
  assert.ok(bounds[0] < 0 && bounds[3] > 6, 'the camera fit includes a small perimeter margin');
});

test('room render bounds resolve GlobalId values stored inside IFC property sets', () => {
  const { viewer } = makeViewer();
  const linkedWall = { id: 'express-wall-property-set', aabb: [-0.1, -0.15, -0.1, 6.1, 3.24, 4.1] };
  viewer.scene.objects[linkedWall.id] = linkedWall;
  viewer.metaScene = {
    metaObjects: {
      [linkedWall.id]: {
        id: linkedWall.id,
        type: 'IfcWall',
        propertySets: [{ properties: [{ name: 'GlobalId', value: { value: 'wall-gid-property-set' } }] }],
      },
    },
  };
  const roomWithWall = { ...room, elements: [{ globalId: 'wall-gid-property-set' }] };
  const bounds = new CameraManager(viewer).getRoomRenderBounds(roomWithWall);
  assert.ok(bounds[1] <= -0.15);
  assert.ok(bounds[4] >= 3.24);
});

test('active room can be refitted after an editor layout change while retaining its preset', () => {
  const { viewer, flights } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room, { preset: 'top', duration: 0.1 });
  assert.equal(flights.at(-1).projection, 'ortho');
  assert.ok(manager.refitActiveRoom({ duration: 0.2 }));
  assert.equal(flights.at(-1).projection, 'ortho');
  assert.equal(flights.at(-1).duration, 0.2);
});

test('room camera navigator can move the eye while preserving the focused look target', () => {
  const { viewer, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);
  const originalLook = [...camera.look];

  const result = manager.moveRoomCameraFromNavigator({ x: 7.5, z: 2.2 });

  assert.ok(result);
  assert.ok(Math.abs(camera.eye[0] - 7.5) < 1e-9);
  assert.ok(Math.abs(camera.eye[2] - 2.2) < 1e-9);
  assert.deepEqual(camera.look, originalLook);
});

test('room camera navigator constrains the dragged camera to a room-sized envelope', () => {
  const { viewer, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);

  const result = manager.moveRoomCameraFromNavigator({ x: 1000, z: -1000 });

  assert.ok(result);
  assert.ok(camera.eye[0] < 12);
  assert.ok(camera.eye[2] > -6);
});

test('room camera navigator rotates the view while keeping the target inside the room', () => {
  const { viewer, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);
  manager.moveRoomCameraFromNavigator({ x: 4.5, z: 4.5 });

  const result = manager.setRoomCameraHeadingFromNavigator(-Math.PI / 2);

  assert.ok(result);
  assert.ok(camera.look[0] >= 0 && camera.look[0] <= 6);
  assert.ok(camera.look[2] >= 0 && camera.look[2] <= 4);
  assert.ok(Number.isFinite(camera.look[1]));
});

test('room orbit lock can be toggled independently from room focus', () => {
  const { viewer } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);

  assert.equal(manager.isRoomFocusEditing(), true);
  assert.equal(manager.setRoomOrbitLock(true, room), true);
  assert.equal(manager.isRoomFocusBoundaryLocked(), true);
  assert.equal(manager.setRoomOrbitLock(false, room), true);
  assert.equal(manager.isRoomFocusBoundaryLocked(), false);
  assert.equal(manager.isRoomFocusEditing(), true);
});


test('3D room navigator drag orbits the main camera around the focused room target', () => {
  const { viewer, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);
  const originalLook = [...camera.look];
  const originalEye = [...camera.eye];

  const result = manager.orbitRoomCameraFromNavigator({ deltaX: 22, deltaY: -8 });

  assert.ok(result);
  assert.notDeepEqual(camera.eye, originalEye);
  assert.deepEqual(camera.look, originalLook);
  assert.ok(camera.eye[1] > camera.look[1]);
});

test('3D room navigator clamps its orbit elevation to a usable interior-editing range', () => {
  const { viewer, camera } = makeViewer();
  const manager = new CameraManager(viewer);
  manager.focusRoomForEditing(room);

  assert.ok(manager.orbitRoomCameraFromNavigator({ deltaX: 0, deltaY: 100000 }));
  assert.ok(camera.eye[1] > camera.look[1]);
  assert.ok(Math.hypot(camera.eye[0] - camera.look[0], camera.eye[2] - camera.look[2]) > 0.1);
});
