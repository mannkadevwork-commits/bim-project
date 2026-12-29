import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getFloorTilePatternPeriodMm,
  getFloorTileRepeatForBounds,
  mapFloorTileUv,
  mapFloorTileWorldUv,
  normalizeFloorTileSettings,
  withFloorTileSettings,
  getFloorTileSettingsKey,
  isFloorTilePatternCurrent,
} from './floorTileMaterial.mjs';

test('normalizes physical tile, grout, alignment and pattern safely', () => {
  const settings = normalizeFloorTileSettings({
    layout: 'herringbone',
    tileSizeMm: { width: 4000, length: 0 },
    groutWidthMm: 100,
    uvRotation: 999,
    alignment: 'invalid',
  });
  assert.equal(settings.layout, 'herringbone');
  assert.deepEqual(settings.tileSizeMm, { width: 3000, length: 50 });
  assert.equal(settings.groutWidthMm, 30);
  assert.equal(settings.uvRotation, 180);
  assert.equal(settings.alignment, 'center');
});

test('supports existing texture-repeat projects as a grid layout', () => {
  const settings = normalizeFloorTileSettings({ repeat: [6, 4], uvRotation: 45 });
  assert.equal(settings.layout, 'grid');
  assert.deepEqual(settings.repeat, [6, 4]);
  assert.equal(settings.uvRotation, 45);
  assert.deepEqual(settings.tileSizeMm, { width: 600, length: 600 });
});

test('preserves legacy normalized UV rotation for non-floor material mapping', () => {
  assert.deepEqual(mapFloorTileUv(0.25, 0.75, [4, 2], 0), [1, 1.5]);
  const rotated = mapFloorTileUv(0.25, 0.5, [1, 1], 90);
  assert.ok(Math.abs(rotated[0] - 0.5) < 1e-9);
  assert.ok(Math.abs(rotated[1] - 0.25) < 1e-9);
});

test('calculates real-world repeat periods from physical tile dimensions', () => {
  const bounds = [0, 0, 0, 4, 0.2, 3];
  const settings = { layout: 'grid', tileSizeMm: { width: 1000, length: 500 }, groutWidthMm: 0 };
  assert.deepEqual(getFloorTilePatternPeriodMm(settings), { width: 1000, length: 500, rows: 1, columns: 1 });
  assert.deepEqual(getFloorTileRepeatForBounds(bounds, settings), [4, 6]);
});

test('maps physical coordinates to tile-pattern coordinates', () => {
  const bounds = [0, 0, 0, 4, 0.2, 3];
  const settings = { layout: 'grid', tileSizeMm: { width: 1000, length: 1000 }, groutWidthMm: 0, alignment: 'corner' };
  assert.deepEqual(mapFloorTileWorldUv(0, 0, bounds, settings), [0, 1]);
  assert.deepEqual(mapFloorTileWorldUv(1, 0, bounds, settings), [1, 1]);
  assert.deepEqual(mapFloorTileWorldUv(1, 1, bounds, settings), [1, 0]);
});

test('persists the generated pattern separately while retaining the original source texture', () => {
  const source = '/assets/materials/granite.png';
  const generated = '/assets/materials/generated-floor-pattern.png';
  const settings = {
    layout: 'brick',
    tilePatternTextureSrc: generated,
    tilePatternSourceTextureSrc: source,
  };
  const current = {
    ...settings,
    tilePatternLayoutKey: getFloorTileSettingsKey(settings),
  };
  const material = {
    kind: 'texture',
    textureSrc: source,
    texture: { src: source, repeat: [4, 4] },
  };
  const result = withFloorTileSettings(material, current);
  assert.equal(result.textureSrc, source);
  assert.equal(result.texture.src, source);
  assert.equal(result.sourceTextureSrc, source);
  assert.equal(result.texture.sourceSrc, source);
  assert.deepEqual(result.repeat, [2, 2]);
  assert.deepEqual(result.texture.repeat, [2, 2]);
  assert.equal(result.uvRotation, 0);
  assert.equal(result.floorTilePatternActive, undefined);
  assert.equal(result.tilePatternTextureSrc, generated);
  assert.equal(result.floorTileSettings.layout, 'brick');
});

test('does not activate a generated pattern for another source material', () => {
  const source = '/assets/materials/granite.png';
  const generated = '/assets/materials/generated-floor-pattern.png';
  const settings = {
    layout: 'grid',
    tilePatternTextureSrc: generated,
    tilePatternSourceTextureSrc: source,
  };
  const current = {
    ...settings,
    tilePatternLayoutKey: getFloorTileSettingsKey(settings),
  };
  const material = {
    kind: 'texture',
    textureSrc: '/assets/materials/marble.png',
    texture: { src: '/assets/materials/marble.png' },
  };
  const result = withFloorTileSettings(material, current);
  assert.equal(result.textureSrc, '/assets/materials/marble.png');
  assert.equal(result.tilePatternTextureSrc, null);
  assert.equal(result.tilePatternTextureSrc, null);
});

test('invalidates generated pattern data when its physical layout changes', () => {
  const settings = { layout: 'grid', tileSizeMm: { width: 600, length: 600 }, groutWidthMm: 3 };
  const key = getFloorTileSettingsKey(settings);
  const current = { ...settings, tilePatternTextureSrc: '/assets/materials/generated-pattern.png', tilePatternSourceTextureSrc: '/assets/materials/granite.png', tilePatternLayoutKey: key };
  assert.equal(isFloorTilePatternCurrent(current, '/assets/materials/granite.png'), true);
  assert.equal(isFloorTilePatternCurrent({ ...current, groutWidthMm: 5 }, '/assets/materials/granite.png'), false);
  assert.equal(isFloorTilePatternCurrent(current, '/assets/materials/marble.png'), false);
});

test('treats custom alignment values as offsets from the selected floor origin', () => {
  const bounds = [10, 0, 20, 14, 0.2, 24];
  const settings = { layout: 'grid', tileSizeMm: { width: 1000, length: 1000 }, groutWidthMm: 0, alignment: 'custom', originMm: { x: 1000, z: 500 } };
  assert.deepEqual(mapFloorTileWorldUv(11, 20.5, bounds, settings), [0, 1]);
});
