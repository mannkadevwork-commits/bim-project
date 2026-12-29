import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFloorTileLayout,
  getFloorBoundaryBounds,
  normalizeFloorBoundary,
} from './floorTileLayout.mjs';

const gridSettings = {
  layout: 'grid',
  tileSizeMm: { width: 500, length: 500 },
  groutWidthMm: 0,
  alignment: 'corner',
};

test('centred layout coordinates are expressed in the floor world frame', () => {
  const layout = buildFloorTileLayout([0, 0, 0, 4.8, 0, 3.6], {
    ...gridSettings,
    tileSizeMm: { width: 600, length: 600 },
    groutWidthMm: 3,
    alignment: 'center',
  });
  assert.equal(layout.tileCount, 48);
  assert.ok(layout.tiles.every((tile) => tile.center.x >= 0 && tile.center.x <= 4.8));
  assert.ok(layout.tiles.every((tile) => tile.center.z >= 0 && tile.center.z <= 3.6));
  assert.ok(Math.abs(Math.min(...layout.tiles.map((tile) => tile.bounds.minX))) < 0.02);
  assert.ok(Math.abs(Math.max(...layout.tiles.map((tile) => tile.bounds.maxX)) - 4.8) < 0.02);
});

test('corner alignment starts from the absolute floor coordinates', () => {
  const layout = buildFloorTileLayout([10, 0, 20, 12, 0.2, 22], gridSettings);
  const first = layout.tiles.find((tile) => tile.column === 0 && tile.row === 0);
  assert.ok(first);
  assert.equal(first.center.x, 10.25);
  assert.equal(first.center.z, 20.25);
});

test('normalizes a concave boundary and clips the L-shaped floor edge tiles', () => {
  const boundary = normalizeFloorBoundary({
    outer: [
      { x: 0, z: 0 },
      { x: 2, z: 0 },
      { x: 2, z: 1 },
      { x: 1, z: 1 },
      { x: 1, z: 2 },
      { x: 0, z: 2 },
    ],
  });
  const bounds = getFloorBoundaryBounds(boundary);
  const layout = buildFloorTileLayout(null, gridSettings, { boundary });
  assert.deepEqual(bounds, { minX: 0, minZ: 0, maxX: 2, maxZ: 2 });
  assert.equal(layout.floorAreaM2, 3);
  assert.equal(layout.tileCount, 15);
  assert.equal(layout.fullTileCount, 12);
  assert.equal(layout.edgeTileCount, 3);
  assert.ok(layout.tiles.every((tile) => tile.isPartial || tile.corners.every((point) => (
    point.x >= -1e-9 && point.z >= -1e-9 && point.x <= 2 + 1e-9 && point.z <= 2 + 1e-9
  ))));
});

test('excludes tiles fully inside floor holes and accounts for the hole area', () => {
  const boundary = {
    outer: [
      { x: 0, z: 0 },
      { x: 2, z: 0 },
      { x: 2, z: 2 },
      { x: 0, z: 2 },
    ],
    holes: [[
      { x: 0.5, z: 0.5 },
      { x: 1.5, z: 0.5 },
      { x: 1.5, z: 1.5 },
      { x: 0.5, z: 1.5 },
    ]],
  };
  const layout = buildFloorTileLayout(null, gridSettings, { boundary });
  assert.equal(layout.floorAreaM2, 3);
  assert.equal(layout.tileCount, 12);
  assert.equal(layout.edgeTileCount, 0);
  assert.ok(layout.tiles.every((tile) => !(tile.center.x > 0.5 && tile.center.x < 1.5 && tile.center.z > 0.5 && tile.center.z < 1.5)));
});

test('marks partial tiles around an angled irregular boundary', () => {
  const boundary = {
    outer: [
      { x: 0.2, z: 0.1 },
      { x: 2.4, z: 0.35 },
      { x: 2.1, z: 2.2 },
      { x: 0.0, z: 1.7 },
    ],
  };
  const layout = buildFloorTileLayout(null, gridSettings, { boundary });
  assert.ok(layout.tileCount > 0);
  assert.ok(layout.edgeTileCount > 0);
  assert.ok(layout.fullTileCount > 0);
  assert.ok(layout.tiles.some((tile) => tile.isPartial));
});

test('keeps shared world coordinates stable when a layout is rotated', () => {
  const bounds = [10, 0, 20, 14, 0.2, 24];
  const layout = buildFloorTileLayout(bounds, {
    ...gridSettings,
    alignment: 'center',
    uvRotation: 90,
  });
  assert.ok(layout.tiles.length > 0);
  assert.ok(layout.tiles.every((tile) => tile.corners.every((point) => Number.isFinite(point.x) && Number.isFinite(point.z))));
  const centerX = (Math.min(...layout.tiles.map((tile) => tile.center.x)) + Math.max(...layout.tiles.map((tile) => tile.center.x))) / 2;
  const centerZ = (Math.min(...layout.tiles.map((tile) => tile.center.z)) + Math.max(...layout.tiles.map((tile) => tile.center.z))) / 2;
  assert.ok(Math.abs(centerX - 12) < 0.4);
  assert.ok(Math.abs(centerZ - 22) < 0.4);
});
