import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyGLBPlacementTransform,
  buildGLBNormalization,
  computeGLBLocalPivot,
  getGLBPlacementTarget,
  isGLBNormalizationCompatible,
} from './GLBAssetTransform.js';

const sourceDescriptor = {
  coordinateSpace: 'gltf-scene',
  upAxis: 'Y',
  units: 'meters',
  bounds: { min: [-1, 0, -1], max: [1, 2, 1] },
  center: [0, 1, 0],
  pivotModes: {
    center: [0, 1, 0],
    bottomCenter: [0, 0, 0],
    topCenter: [0, 2, 0],
  },
  dimensions: [2, 2, 2],
  nodeCount: 4,
  meshCount: 3,
};

test('runtime pivot reads Xeokit typed-array AABB', () => {
  const model = {
    aabb: new Float64Array([-0.2, 0.3, -0.1, 0.8, 1.3, 0.5]),
  };
  const result = computeGLBLocalPivot(model, 'center');

  assert.deepEqual(result.pivotLocal, [0.30000000000000004, 0.8, 0.2]);
  assert.deepEqual(result.dimensions, [1, 1, 0.6]);
  assert.equal(result.pivotSource, 'xeokit-runtime-aabb');
});

test('hosted-window normalization prefers the loaded Xeokit bounds over the source descriptor', () => {
  const model = {
    // This represents the bounds of the geometry Xeokit actually imported at
    // identity placement. Deliberately differs from the raw GLTF descriptor.
    aabb: new Float64Array([-0.25, 0.1, -0.08, 0.75, 1.1, 0.22]),
  };

  const normalization = buildGLBNormalization(model, {
    pivotMode: 'center',
    descriptor: sourceDescriptor,
    preferRuntimeBounds: true,
  });

  normalization.pivotLocal.forEach((value, index) => assert.ok(Math.abs(value - [0.25, 0.6, 0.07][index]) < 1e-9));
  normalization.dimensions.forEach((value, index) => assert.ok(Math.abs(value - [1, 1, 0.3][index]) < 1e-9));
  assert.equal(normalization.pivotSource, 'xeokit-runtime-aabb');
});

test('hosted-window normalization uses the immutable loaded AABB snapshot, not a later world-space AABB', () => {
  const model = {
    // Simulates a later world-space AABB after an early state reconciliation
    // translated the SceneModel to the requested opening centre.
    aabb: new Float64Array([4.0, 1.8, -3.0, 5.0, 2.8, -2.7]),
  };
  const loadedSnapshot = new Float64Array([-0.25, 0.1, -0.08, 0.75, 1.1, 0.22]);

  const normalization = buildGLBNormalization(model, {
    pivotMode: 'center',
    descriptor: sourceDescriptor,
    preferRuntimeBounds: true,
    runtimeAabb: loadedSnapshot,
  });

  normalization.pivotLocal.forEach((value, index) => assert.ok(Math.abs(value - [0.25, 0.6, 0.07][index]) < 1e-9));
  normalization.dimensions.forEach((value, index) => assert.ok(Math.abs(value - [1, 1, 0.3][index]) < 1e-9));
  assert.equal(normalization.pivotSource, 'xeokit-runtime-aabb');
});

test('ordinary GLB normalization continues to use the source descriptor by default', () => {
  const model = {
    aabb: new Float64Array([-0.25, 0.1, -0.08, 0.75, 1.1, 0.22]),
  };

  const normalization = buildGLBNormalization(model, {
    pivotMode: 'center',
    descriptor: sourceDescriptor,
  });

  assert.deepEqual(normalization.pivotLocal, [0, 1, 0]);
  assert.deepEqual(normalization.dimensions, [2, 2, 2]);
  assert.equal(normalization.pivotSource, 'gltf-scene-descriptor');
});

test('runtime-bounds preference falls back safely when Xeokit has no usable AABB', () => {
  const normalization = buildGLBNormalization({ aabb: new Float64Array([0, 0, 0, 0, 0, 0]) }, {
    pivotMode: 'center',
    descriptor: sourceDescriptor,
    preferRuntimeBounds: true,
  });

  assert.deepEqual(normalization.pivotLocal, [0, 1, 0]);
  assert.equal(normalization.pivotSource, 'gltf-scene-descriptor');
});

test('placement keeps the Xeokit runtime pivot exactly at the IFC opening centre', () => {
  const target = [4.2, 1.35, -2.8];
  const model = {
    aabb: new Float64Array([-0.25, 0.1, -0.08, 0.75, 1.1, 0.22]),
    _assetMeta: {},
  };
  model._assetMeta.glbNormalization = buildGLBNormalization(model, {
    pivotMode: 'center',
    descriptor: sourceDescriptor,
    preferRuntimeBounds: true,
  });

  applyGLBPlacementTransform(model, target, [0, 90, 0], [1, 1, 1]);
  assert.deepEqual(getGLBPlacementTarget(model), target);
  assert.deepEqual(model._transformPivot.world, target);
  assert.ok(model._assetMeta.glbNormalization.pivotLocal.every(Number.isFinite));
});

test('hosted-window restore rejects legacy source-descriptor pivots and accepts Xeokit pivots', () => {
  const legacy = {
    version: 3,
    pivotLocal: [0, 0.5, 0],
    pivotSource: 'gltf-scene-descriptor',
  };
  const runtime = {
    version: 3,
    pivotLocal: [0.1, 0.6, -0.04],
    pivotSource: 'xeokit-runtime-aabb',
  };

  assert.equal(isGLBNormalizationCompatible(legacy), true, 'generic GLB restore retains its existing contract');
  assert.equal(isGLBNormalizationCompatible(legacy, { requireRuntimeBounds: true }), false);
  assert.equal(isGLBNormalizationCompatible(runtime, { requireRuntimeBounds: true }), true);
});
