import test from 'node:test';
import assert from 'node:assert/strict';
import { mapFloorTileUv, normalizeFloorTileSettings, withFloorTileSettings } from './floorTileMaterial.mjs';

test('normalizes tile density and angle safely', () => {
  assert.deepEqual(normalizeFloorTileSettings({ repeat: [1000, 0], uvRotation: 999 }), { repeat: [64, 0.25], uvRotation: 180 });
});

test('keeps UVs unchanged at zero degrees and scales by repeat', () => {
  assert.deepEqual(mapFloorTileUv(0.25, 0.75, [4, 2], 0), [1, 1.5]);
});

test('rotates UVs around centre for a 90 degree tile direction', () => {
  const result = mapFloorTileUv(0.25, 0.5, [1, 1], 90);
  assert.ok(Math.abs(result[0] - 0.5) < 1e-9);
  assert.ok(Math.abs(result[1] - 0.25) < 1e-9);
});

test('persists tile repeat and angle into material definition', () => {
  const next = withFloorTileSettings({ kind: 'texture', id: 'stone-01' }, { repeat: [6, 4], uvRotation: 45 });
  assert.deepEqual(next, { kind: 'texture', id: 'stone-01', repeat: [6, 4], uvRotation: 45 });
});
