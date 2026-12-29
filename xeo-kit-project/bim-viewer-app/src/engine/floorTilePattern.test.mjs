import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFloorTileLayout,
  buildFloorTilePatternSvg,
  getFloorTilePatternPeriodMm,
} from '../../../shared/floorTileLayout.mjs';

const FLOOR = [0, 0, 0, 4, 0.2, 3];
const TEXTURE = 'data:image/png;base64,iVBORw0KGgo=';

test('builds grid tile coordinates from physical size and grout width', () => {
  const layout = buildFloorTileLayout(FLOOR, {
    layout: 'grid', tileSizeMm: { width: 1000, length: 1000 }, groutWidthMm: 0, alignment: 'corner',
  });
  assert.equal(layout.layout, 'grid');
  assert.ok(layout.tiles.length > 0);
  assert.equal(layout.tiles[0].width, 1);
  assert.equal(layout.tiles[0].depth, 1);
  assert.equal(layout.periodMeters.width, 1);
  assert.equal(layout.origin.x, 0);
});

test('builds brick rows with configurable quarter offsets', () => {
  const layout = buildFloorTileLayout(FLOOR, {
    layout: 'brick', tileSizeMm: { width: 1000, length: 500 }, groutWidthMm: 0, brickOffset: 0.25, alignment: 'corner',
  });
  const rows = new Map();
  for (const tile of layout.tiles) if (!rows.has(tile.row)) rows.set(tile.row, tile.x);
  const offsets = Array.from(rows.values()).slice(0, 4);
  assert.equal(layout.layout, 'brick');
  assert.equal(layout.periodMeters.width, 4);
  assert.ok(new Set(offsets.map((value) => Number(value.toFixed(4)))).size > 1);
});

test('builds a repeatable herringbone layout with horizontal and vertical 2:1 tiles', () => {
  const settings = { layout: 'herringbone', tileSizeMm: { width: 500, length: 1000 }, groutWidthMm: 2, alignment: 'corner' };
  const period = getFloorTilePatternPeriodMm(settings);
  const layout = buildFloorTileLayout([0, 0, 0, period.width / 1000, 0.2, period.length / 1000], settings);
  assert.equal(layout.layout, 'herringbone');
  assert.equal(layout.tiles.length, 8);
  assert.ok(layout.tiles.some((tile) => tile.rotation === 90));
  assert.ok(layout.tiles.some((tile) => tile.rotation === 0));
  assert.ok(layout.tiles.every((tile) => Math.abs(Math.max(tile.width, tile.depth) / Math.min(tile.width, tile.depth) - 2) < 1e-9));
  assert.deepEqual(layout.warnings, []);
});

test('reports unsupported herringbone proportions without distorting tiles', () => {
  const layout = buildFloorTileLayout(FLOOR, {
    layout: 'herringbone', tileSizeMm: { width: 600, length: 900 },
  });
  assert.equal(layout.tiles.length, 0);
  assert.equal(layout.warnings.length, 1);
});

test('limits generated layout count for large floor bounds', () => {
  const layout = buildFloorTileLayout([0, 0, 0, 100, 0.2, 100], {
    layout: 'grid', tileSizeMm: { width: 100, length: 100 },
  }, { maxTiles: 100 });
  assert.ok(layout.tiles.length <= 100);
  assert.equal(layout.truncated, true);
});

test('creates grout-backed grid pattern SVG with the exact physical repeat period', () => {
  const pattern = buildFloorTilePatternSvg(TEXTURE, {
    layout: 'grid', tileSizeMm: { width: 600, length: 1200 }, groutWidthMm: 3, groutColor: '#CCCCCC',
  });
  assert.match(pattern.svg, /#CCCCCC/);
  assert.match(pattern.svg, /data:image\/png;base64/);
  assert.deepEqual(pattern.periodMm, { width: 603, length: 1203, rows: 1, columns: 1 });
  assert.ok(pattern.width > 0 && pattern.height > 0);
});

test('creates repeating staggered brick pattern SVG', () => {
  const settings = { layout: 'brick', tileSizeMm: { width: 600, length: 300 }, groutWidthMm: 3, brickOffset: 0.5 };
  const pattern = buildFloorTilePatternSvg(TEXTURE, settings);
  assert.ok(pattern.svg.includes('image'));
  assert.equal(pattern.periodMm.width, 1206);
  assert.equal(pattern.periodMm.length, 606);
  assert.equal(getFloorTilePatternPeriodMm(settings).rows, 2);
});

test('creates herringbone pattern SVG only for a 2:1 tile ratio', () => {
  const pattern = buildFloorTilePatternSvg(TEXTURE, {
    layout: 'herringbone', tileSizeMm: { width: 500, length: 1000 }, groutWidthMm: 2,
  });
  assert.ok(pattern.svg.includes('rotate(90'));
  assert.equal(pattern.periodMm.width, 2008);
  assert.equal(pattern.periodMm.length, 2008);
});
