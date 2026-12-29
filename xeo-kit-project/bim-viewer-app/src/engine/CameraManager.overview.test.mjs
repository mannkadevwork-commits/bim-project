import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraManager } from './CameraManager.js';

const createManager = ({ aabb = [-5, 0, -4, 5, 3, 4] } = {}) => {
  const flyToCalls = [];
  const manager = Object.create(CameraManager.prototype);
  manager.viewer = {
    scene: {
      aabb,
      camera: { project: {} },
    },
  };
  manager.flight = {
    flyTo(config) {
      flyToCalls.push(config);
    },
  };
  manager.camera = {
    projection: 'perspective',
    perspective: { fov: 65 },
    ortho: { scale: 1 },
  };
  manager.defaultDuration = 0.45;
  manager.setRoomFocusEditing = (active) => {
    manager.roomFocusEditing = Boolean(active);
  };
  manager.getSceneAABB = undefined;
  manager.flyToCalls = flyToCalls;
  return manager;
};

test('overview is available and frames the complete scene with a three-quarter camera', () => {
  const manager = createManager();
  const framed = manager.overview(0.9);

  assert.equal(framed, true);
  assert.equal(manager.flyToCalls.length, 1);
  assert.deepEqual(manager.flyToCalls[0].look, [0, 1.5, 0]);
  assert.deepEqual(manager.flyToCalls[0].up, [0, 1, 0]);
  assert.equal(manager.flyToCalls[0].projection, 'perspective');
  assert.equal(manager.flyToCalls[0].duration, 0.9);
  assert.equal(manager.flyToCalls[0].fit, false);
  assert.equal(manager.camera.perspective.fov, 54);
  assert.equal(manager.viewer.scene.camera.project.fov, 54);
  assert.equal(manager.roomFocusEditing, false);
});

test('fitScene is available as a safe fallback when an overview cannot compute a pose', () => {
  const manager = createManager({ aabb: null });
  const framed = manager.fitScene(0.6);

  assert.equal(framed, false);
  assert.equal(manager.flyToCalls.length, 0);
});

test('overview falls back to fitScene when the scene bounds are unavailable', () => {
  const manager = createManager({ aabb: null });
  const framed = manager.overview(0.7);

  assert.equal(framed, false);
  assert.equal(manager.flyToCalls.length, 0);
});

test('reset and ISO preset can call the restored overview method', () => {
  const manager = createManager();
  manager.setOrbit = () => true;
  assert.equal(manager.reset(0.4), true);
  assert.equal(manager.flyToCalls.length, 1);
  assert.equal(manager.preset('iso', 0.5), true);
  assert.equal(manager.flyToCalls.length, 2);
});
