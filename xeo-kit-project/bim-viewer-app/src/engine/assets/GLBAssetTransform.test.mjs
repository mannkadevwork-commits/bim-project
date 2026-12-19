import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyGLBPlacementTransform,
  buildGLBNormalization,
  computeGLBLocalPivot,
  getGLBPlacementTarget,
  getGLBCanonicalRendererTransform,
  resolveGLBRendererTransform,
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


test('canonical renderer transform restores saved GLB scale even when SceneModel matrices are stale', () => {
  const target = [5.818689692402394, 0.4304661506414413, -9.297674439998032];
  const scale = [2.4926205123020893, 2.215, 1.8691407376135254];
  const model = {
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    // Simulate a stale identity matrix exposed by the SDK after hydration.
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    _assetMeta: {
      glbNormalization: {
        version: 3,
        pivotMode: 'bottom-center',
        pivotLocal: [0.000029861927032470703, -0.3404839038848877, 0.0007088780403137207],
      },
    },
  };

  applyGLBPlacementTransform(model, target, [0, 0, 0], scale);

  const resolved = getGLBCanonicalRendererTransform(model);
  assert.ok(resolved, 'canonical renderer transform should be available after restore');
  assert.equal(resolved.source, 'canonical-glb-transform');
  assert.deepEqual(resolved.target, target);
  assert.deepEqual(resolved.scale, scale);
  assert.deepEqual(resolved.rotation, [0, 0, 0]);

  const expectedPivotOffset = [
    model._assetMeta.glbNormalization.pivotLocal[0] * scale[0],
    model._assetMeta.glbNormalization.pivotLocal[1] * scale[1],
    model._assetMeta.glbNormalization.pivotLocal[2] * scale[2],
  ];
  resolved.position.forEach((value, index) => {
    assert.ok(Math.abs(value - (target[index] - expectedPivotOffset[index])) < 1e-9);
  });
  assert.notDeepEqual(resolved.scale, [1, 1, 1]);
});

test('canonical renderer transform preserves rotated and non-uniformly scaled GLB placement', () => {
  const target = [2.5, 1.2, -4.75];
  const rotation = [12, 90, -7];
  const scale = [2.4, 1.8, 0.75];
  const model = {
    _assetMeta: {
      glbNormalization: {
        version: 3,
        pivotMode: 'bottom-center',
        pivotLocal: [0.25, -0.4, 0.15],
      },
    },
  };

  applyGLBPlacementTransform(model, target, rotation, scale);
  const resolved = getGLBCanonicalRendererTransform(model);

  assert.ok(resolved);
  assert.deepEqual(resolved.target, target);
  assert.deepEqual(resolved.rotation, rotation);
  assert.deepEqual(resolved.scale, scale);
  const reconstructedTarget = [
    resolved.position[0] + transformLocalPointForTest(resolved.pivotLocal, rotation, scale)[0],
    resolved.position[1] + transformLocalPointForTest(resolved.pivotLocal, rotation, scale)[1],
    resolved.position[2] + transformLocalPointForTest(resolved.pivotLocal, rotation, scale)[2],
  ];
  reconstructedTarget.forEach((value, index) => {
    assert.ok(Math.abs(value - target[index]) < 1e-9);
  });
});

test('canonical renderer transform is unavailable for legacy models without v3 normalization', () => {
  const model = { _glbTransformState: { version: 3, target: [1, 2, 3], rotation: [0, 0, 0], scale: [2, 2, 2] } };
  assert.equal(getGLBCanonicalRendererTransform(model), null);
});

function transformLocalPointForTest(point, rotation, scale) {
  // Independent assertion helper matching the public transform contract's
  // documented Rz * Ry * Rx Euler order.
  const [x0, y0, z0] = [point[0] * scale[0], point[1] * scale[1], point[2] * scale[2]];
  const [rx, ry, rz] = rotation.map(value => value * Math.PI / 180);
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  const y1 = y0 * cx - z0 * sx;
  const z1 = y0 * sx + z0 * cx;
  const x2 = x0 * cy + z1 * sy;
  const z2 = -x0 * sy + z1 * cy;
  return [x2 * cz - y1 * sz, x2 * sz + y1 * cz, z2];
}


test('renderer resolves canonical v3 transform before stale worldMatrix or matrix values', () => {
  const model = {
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    _assetMeta: {
      glbNormalization: {
        version: 3,
        pivotMode: 'bottom-center',
        pivotLocal: [0, -0.3404839038848877, 0],
      },
    },
  };
  applyGLBPlacementTransform(
    model,
    [5.818689692402394, 0.4304661506414413, -9.297674439998032],
    [0, 0, 0],
    [2.4926205123020893, 2.215, 1.8691407376135254],
  );

  const resolved = resolveGLBRendererTransform(model);
  assert.equal(resolved.kind, 'canonical');
  assert.equal(resolved.source, 'canonical-glb-transform');
  assert.deepEqual(resolved.scale, [2.4926205123020893, 2.215, 1.8691407376135254]);
  assert.notDeepEqual(resolved.position, [0, 0, 0]);
});

test('renderer keeps legacy matrix precedence when canonical v3 metadata is unavailable', () => {
  const worldMatrix = [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 5, 6, 7, 1];
  const model = {
    worldMatrix,
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    scale: [1, 1, 1],
  };
  const resolved = resolveGLBRendererTransform(model);
  assert.equal(resolved.kind, 'matrix');
  assert.equal(resolved.source, 'worldMatrix');
  assert.deepEqual(resolved.matrix, worldMatrix);
});

test('renderer falls back to TRS when a legacy model has no usable matrix', () => {
  const model = { position: [1, 2, 3], rotation: [0, 90, 0], scale: [2, 3, 4] };
  const resolved = resolveGLBRendererTransform(model);
  assert.equal(resolved.kind, 'trs');
  assert.deepEqual(resolved.position, [1, 2, 3]);
  assert.deepEqual(resolved.rotation, [0, 90, 0]);
  assert.deepEqual(resolved.scale, [2, 3, 4]);
});
