import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyGLBPlacementTransform,
  applyGLBResizeTransform,
  buildGLBNormalization,
  composeGLBTransformMatrix,
  computeGLBLocalPivot,
  getGLBPlacementTarget,
  getGLBTransformMatrix,
  isGLBNormalizationCompatible,
  transformPointByMatrix,
  transformLocalPoint,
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


test('canonical placement matrix maps the saved normalized pivot to the semantic target', () => {
  const target = [3.734, 0.183, -4.976];
  const rotation = [17, 270.5, -9];
  const scale = [0.853, 0.973, 2.049];
  const pivot = [0.62, -0.34, 1.17];
  const matrix = composeGLBTransformMatrix(target, rotation, scale, pivot);
  const actualPivotWorld = transformPointByMatrix(pivot, matrix);

  actualPivotWorld.forEach((value, index) => {
    assert.ok(Math.abs(value - target[index]) < 1e-9, `axis ${index}: ${value} != ${target[index]}`);
  });
});

test('canonical matrix rotation order matches the GLB local-point transform contract', () => {
  const target = [1.25, 0.42, -8.75];
  const rotation = [17, 270.5, -9];
  const scale = [0.853, 0.973, 2.049];
  const pivot = [0.62, -0.34, 1.17];
  const sample = [-0.2, 0.8, 2.1];
  const matrix = composeGLBTransformMatrix(target, rotation, scale, pivot);
  const actual = transformPointByMatrix(sample, matrix);
  const sampleFromPivot = transformLocalPoint(
    sample.map((value, index) => value - pivot[index]),
    rotation,
    scale,
  );
  const expected = target.map((value, index) => value + sampleFromPivot[index]);

  actual.forEach((value, index) => {
    assert.ok(Math.abs(value - expected[index]) < 1e-9, `axis ${index}: ${value} != ${expected[index]}`);
  });
});

test('placement and resize always write the same canonical matrix, not a stale importer matrix', () => {
  const target = [5.8186896924, 0.4304661506, -9.2976744399];
  const rotation = [0, 0, 0];
  const scale = [2.4926205123, 2.215, 1.8691407376];
  const normalization = {
    version: 3,
    pivotMode: 'bottom-center',
    pivotLocal: [0.0000298619, -0.3404839039, 0.000708878],
    dimensions: [1.0039812326, 0.6789566278, 0.5073446035],
    pivotSource: 'gltf-scene-descriptor',
  };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const resizedModel = { matrix: identity, _assetMeta: { glbNormalization: normalization } };

  applyGLBResizeTransform(resizedModel, target, rotation, scale);
  const liveResizeMatrix = [...resizedModel.matrix];
  const liveScale = [...resizedModel.scale];

  // Simulate project reload: a newly imported SceneModel starts with an
  // identity/import matrix, then AssetManager restores only the saved semantic
  // transform and the persisted source normalization.
  const restoredModel = { matrix: identity, _assetMeta: { glbNormalization: normalization } };
  applyGLBPlacementTransform(restoredModel, target, rotation, scale);

  assert.deepEqual(restoredModel.scale, liveScale);
  assert.deepEqual(restoredModel.matrix, liveResizeMatrix);
  assert.deepEqual(getGLBTransformMatrix(restoredModel), liveResizeMatrix);
  assert.deepEqual(getGLBPlacementTarget(restoredModel), target);

  const pivotWorld = transformPointByMatrix(normalization.pivotLocal, restoredModel.matrix);
  pivotWorld.forEach((value, index) => assert.ok(Math.abs(value - target[index]) < 1e-9));
});

test('canonical renderer transform overrides a stale model matrix after restore', () => {
  const target = [3.734, 0.183, -4.976];
  const normalization = {
    version: 3,
    pivotMode: 'bottom-center',
    pivotLocal: [0.62, -0.34, 1.17],
    dimensions: [0.853, 0.973, 2.049],
    pivotSource: 'gltf-scene-descriptor',
  };
  const model = {
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    _assetMeta: { glbNormalization: normalization },
  };
  applyGLBPlacementTransform(model, target, [0, 270.5, 0], [0.853, 0.973, 2.049]);

  const canonical = getGLBTransformMatrix(model);
  assert.ok(canonical);
  assert.notDeepEqual(canonical, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  assert.deepEqual(model.matrix, canonical);
});
