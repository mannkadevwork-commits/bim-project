import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFaceProjectedSurfaceUVs,
  mapFloorTileUv,
  normalizeFloorTileUvSettings,
  getIfcTextureBaseColorFactor,
} from './floorTileUv.mjs';
import { getFloorTileSettingsKey } from '../../shared/floorTileLayout.mjs';

test('floor UV mapping retains the existing repeat and rotation contract', () => {
  assert.deepEqual(mapFloorTileUv(0.25, 0.25, [9, 9], 0), [2.25, 2.25]);
  assert.deepEqual(normalizeFloorTileUvSettings([0, 90], 450), { repeat: [0.25, 64], uvRotation: 180 });
});

test('two mesh fragments share one product-wide UV frame', () => {
  const productBounds = [0, 0, 0, 4, 0.2, 4];
  const leftPiece = new Float32Array([0, 0.1, 0, 1, 0.1, 0, 0, 0.1, 4]);
  const uv = buildFaceProjectedSurfaceUVs(leftPiece, [0, 1, 2], productBounds, [8, 8], 0);
  assert.equal(uv[0], 0);
  assert.equal(uv[2], 2);
  assert.equal(uv[5], 0);
  const rightPiece = new Float32Array([3, 0.1, 0, 4, 0.1, 0, 3, 0.1, 4]);
  const rightUv = buildFaceProjectedSurfaceUVs(rightPiece, [0, 1, 2], productBounds, [8, 8], 0);
  assert.equal(rightUv[0], 6);
  assert.equal(rightUv[2], 8);
  assert.equal(rightUv[5], 0);
});

test('top faces map using actual physical tile dimensions', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const bounds = [0, 0, 0, 4, 0.2, 3];
  const settings = { layout: 'grid', tileSizeMm: { width: 1000, length: 1000 }, groutWidthMm: 0, alignment: 'corner' };
  const current = { ...settings, tilePatternTextureSrc: '/assets/materials/generated-pattern.png', tilePatternSourceTextureSrc: '/assets/materials/granite.png', tilePatternLayoutKey: getFloorTileSettingsKey(settings) };
  const uv = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [2, 2], 0, current);
  assert.deepEqual(Array.from(uv), [0, 1, 1, 1, 0, 0]);
});

test('tile UVs use the pattern period for brick and herringbone layouts', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const bounds = [0, 0, 0, 4, 0.2, 3];
  const brickSettings = { layout: 'brick', tileSizeMm: { width: 1000, length: 500 }, groutWidthMm: 0, brickOffset: 0.5, alignment: 'corner' };
  const brick = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [1, 1], 0, {
    ...brickSettings,
    tilePatternTextureSrc: '/assets/materials/generated-pattern.png',
    tilePatternSourceTextureSrc: '/assets/materials/brick.png',
    tilePatternLayoutKey: getFloorTileSettingsKey(brickSettings),
  });
  assert.ok(Math.abs(brick[2] - 0.5) < 1e-6);
  const herringboneSettings = { layout: 'herringbone', tileSizeMm: { width: 500, length: 1000 }, groutWidthMm: 0, alignment: 'corner' };
  const herringbone = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [1, 1], 0, {
    ...herringboneSettings,
    tilePatternTextureSrc: '/assets/materials/generated-pattern.png',
    tilePatternSourceTextureSrc: '/assets/materials/herringbone.png',
    tilePatternLayoutKey: getFloorTileSettingsKey(herringboneSettings),
  });
  assert.ok(Math.abs(herringbone[2] - 1 / 2) < 1e-6);
});

test('rotated wall faces retain wall-plane projection', () => {
  const positions = new Float32Array([0, 0, 0, 0, 2, 0, 0, 0, 4]);
  const bounds = [0, 0, 0, 0.2, 2, 4];
  const uv = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [2, 3], 0, {
    layout: 'grid', tileSizeMm: { width: 600, length: 600 }, groutWidthMm: 3, alignment: 'corner',
  });
  assert.deepEqual(Array.from(uv), [0, 3, 0, 0, 2, 3]);
});

test('whole-element texture base-colour factor follows the saved RGB tint', () => {
  assert.deepEqual(getIfcTextureBaseColorFactor([0.11, 0.14, 0.18]), [0.11, 0.14, 0.18]);
  assert.deepEqual(getIfcTextureBaseColorFactor([-1, 0.5, 2]), [0, 0.5, 1]);
});

test('physical layout mapping is only enabled when its generated pattern matches the source and settings', () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const bounds = [0, 0, 0, 4, 0.2, 3];
  const settings = { layout: 'grid', tileSizeMm: { width: 1000, length: 1000 }, groutWidthMm: 0, alignment: 'corner' };
  const key = getFloorTileSettingsKey(settings);
  const current = { ...settings, tilePatternTextureSrc: '/assets/materials/generated-pattern.png', tilePatternSourceTextureSrc: '/assets/materials/granite.png', tilePatternLayoutKey: key };
  const currentUv = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [2, 2], 0, current);
  const staleUv = buildFaceProjectedSurfaceUVs(positions, [0, 1, 2], bounds, [2, 2], 0, { ...current, groutWidthMm: 10 });
  assert.deepEqual(Array.from(currentUv), [0, 1, 1, 1, 0, 0]);
  assert.ok(Math.abs(staleUv[0] - 0) < 1e-6);
  assert.ok(Math.abs(staleUv[1] - 2) < 1e-6);
  assert.ok(Math.abs(staleUv[2] - 0.5) < 1e-6);
  assert.ok(Math.abs(staleUv[3] - 2) < 1e-6);
  assert.ok(Math.abs(staleUv[4] - 0) < 1e-6);
  assert.ok(Math.abs(staleUv[5] - 4 / 3) < 1e-6);
});
