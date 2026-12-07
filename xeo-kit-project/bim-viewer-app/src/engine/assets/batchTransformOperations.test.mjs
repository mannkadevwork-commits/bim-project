import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchAlignment,
  buildBatchDistribution,
  buildBatchRotationY,
  buildBatchTranslation,
  buildBatchUniformScale,
  canBatchTransformAssets,
} from './batchTransformOperations.mjs';

const assets = [
  { id: 'a', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], aabb: [-1, 0, -1, 1, 2, 1] },
  { id: 'b', position: [4, 0, 0], rotation: [0, 90, 0], scale: [2, 1, 1], aabb: [3, 0, -1, 5, 2, 1] },
  { id: 'c', position: [10, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], aabb: [9, 0, -1, 11, 2, 1] },
];

test('batch transform requires at least two fully described assets', () => {
  assert.equal(canBatchTransformAssets(assets), true);
  assert.equal(canBatchTransformAssets(assets.slice(0, 1)), false);
  assert.equal(canBatchTransformAssets([{ ...assets[0], aabb: null }, assets[1]]), false);
});

test('translation preserves relative spacing', () => {
  const result = buildBatchTranslation(assets, [2, 0.5, -3]);
  assert.deepEqual(result.map((item) => item.position), [[2, 0.5, -3], [6, 0.5, -3], [12, 0.5, -3]]);
});

test('group rotation moves members around the shared center and adds yaw', () => {
  const result = buildBatchRotationY(assets, 90, [5, 1, 0]);
  assert.equal(result.length, 3);
  assert.equal(result[0].rotation[1], 90);
  assert.equal(result[1].rotation[1], 180);
  assert.ok(Math.abs(result[0].position[0] - 5) < 1e-9);
  assert.ok(Math.abs(result[0].position[2] + 5) < 1e-9);
});

test('uniform scaling preserves group centre and scales each asset', () => {
  const result = buildBatchUniformScale(assets, 2, [5, 1, 0]);
  assert.deepEqual(result.map((item) => item.scale), [[2, 2, 2], [4, 2, 2], [2, 2, 2]]);
  assert.ok(Math.abs(result[0].position[0] + 5) < 1e-9);
  assert.ok(Math.abs(result[2].position[0] - 15) < 1e-9);
});

test('alignment supports min, center and max edges', () => {
  const left = buildBatchAlignment(assets, 0, 'min');
  const centers = buildBatchAlignment(assets, 0, 'center');
  const right = buildBatchAlignment(assets, 0, 'max');
  assert.deepEqual(left.map((item) => item.position[0]), [0, 0, 0]);
  assert.deepEqual(centers.map((item) => item.position[0]), [5, 5, 5]);
  assert.deepEqual(right.map((item) => item.position[0]), [10, 10, 10]);
});

test('distribution spaces objects by equal center intervals and retains endpoints', () => {
  const uneven = [assets[0], { ...assets[1], aabb: [5, 0, -1, 7, 2, 1] }, assets[2]];
  const result = buildBatchDistribution(uneven, 0);
  assert.equal(result.length, 3);
  assert.ok(Math.abs(result[1].position[0] - 3) < 1e-9);
  assert.ok(Math.abs(result[0].position[0] - 0) < 1e-9);
  assert.ok(Math.abs(result[2].position[0] - 10) < 1e-9);
});


test('rejects non-finite vectors before computing a batch transform', () => {
  const invalid = assets.slice(0, 2).map((item) => ({ ...item, position: [...item.position], rotation: [...item.rotation], scale: [...item.scale], aabb: [...item.aabb] }));
  invalid[1].position[1] = Number.NaN;
  assert.equal(canBatchTransformAssets(invalid), false);
  assert.deepEqual(buildBatchTranslation(invalid, [1, 0, 0]), []);
});
