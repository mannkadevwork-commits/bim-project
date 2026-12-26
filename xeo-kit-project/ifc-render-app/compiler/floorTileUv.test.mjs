import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFaceProjectedSurfaceUVs,
  mapFloorTileUv,
  normalizeFloorTileUvSettings,
  getIfcTextureBaseColorFactor,
} from './floorTileUv.mjs';

test('floor UV mapping matches the editor repeat and rotation contract', () => {
  const expected = mapFloorTileUv(0.25, 0.25, [9, 9], 0);
  assert.deepEqual(expected, [2.25, 2.25]);
  assert.deepEqual(normalizeFloorTileUvSettings([0, 90], 450), {
    repeat: [0.25, 64],
    uvRotation: 180,
  });
});

test('two mesh fragments share one product-wide UV frame', () => {
  const productBounds = [0, 0, 0, 4, 0.2, 4];
  const leftPiece = new Float32Array([
    0, 0.1, 0, 1, 0.1, 0, 0, 0.1, 4,
  ]);
  const indices = [0, 1, 2];
  const uv = buildFaceProjectedSurfaceUVs(leftPiece, indices, productBounds, [8, 8], 0);
  assert.equal(uv[0], 0);
  assert.equal(uv[2], 2);
  assert.equal(uv[5], 0);

  const rightPiece = new Float32Array([
    3, 0.1, 0, 4, 0.1, 0, 3, 0.1, 4,
  ]);
  const rightUv = buildFaceProjectedSurfaceUVs(rightPiece, indices, productBounds, [8, 8], 0);
  assert.equal(rightUv[0], 6);
  assert.equal(rightUv[2], 8);
  assert.equal(rightUv[5], 0);
});

test('top faces use the X/Z projection and respect UV rotation', () => {
  const positions = new Float32Array([
    0, 0, 0,
    2, 0, 0,
    0, 0, 2,
  ]);
  const bounds = [0, 0, 0, 2, 0.2, 2];
  const uv0 = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [4, 4], 0);
  const uv90 = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [4, 4], 90);
  assert.deepEqual(Array.from(uv0), [0, 4, 4, 4, 0, 0]);
  assert.ok(Math.abs(uv90[0] - 0) < 1e-5);
  assert.ok(Math.abs(uv90[1] - 0) < 1e-5);
});

test('rotated wall faces use the wall plane projection, not the floor plane', () => {
  const positions = new Float32Array([
    0, 0, 0,
    0, 2, 0,
    0, 0, 4,
  ]);
  const bounds = [0, 0, 0, 0.2, 2, 4];
  const uv = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [2, 3], 0);
  assert.deepEqual(Array.from(uv), [0, 3, 0, 0, 2, 3]);
});


test('whole-element texture base-colour factor follows the saved RGB tint', () => {
  assert.deepEqual(getIfcTextureBaseColorFactor([0.11, 0.14, 0.18]), [0.11, 0.14, 0.18]);
  assert.deepEqual(getIfcTextureBaseColorFactor([-1, 0.5, 2]), [0, 0.5, 1]);
});
