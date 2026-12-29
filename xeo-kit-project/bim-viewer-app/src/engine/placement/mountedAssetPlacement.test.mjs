import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMountedAssetPlacement } from './mountedAssetPlacement.mjs';

test('normalizes a wall-mounted TV placement and preserves host frame and rotation', () => {
  const wallHost = { hostId: 'wall-1', normal: [0, 0, 1] };
  const result = resolveMountedAssetPlacement(
    { id: 'tv-1', name: 'Living Room TV', mountingSurface: 'wall' },
    { wallHost, position: [1, 1.4, 2], rotation: [0, 90, 0] },
  );
  assert.equal(result.hostType, 'wall');
  assert.equal(result.asset.wallHost, wallHost);
  assert.equal(result.asset.placementSurface, 'wall');
  assert.equal(result.asset.mountingSurface, 'wall');
  assert.equal(result.asset.pivotMode, 'center');
  assert.deepEqual(result.position, [1, 1.4, 2]);
  assert.deepEqual(result.rotation, [0, 90, 0]);
});

test('normalizes a ceiling-mounted tube light as a surface-hosted asset', () => {
  const surfaceHost = { hostId: 'ceiling-1', normal: [0, -1, 0], mountingAxis: '+Y' };
  const result = resolveMountedAssetPlacement(
    { id: 'tube-1', name: 'LED Tube Light' },
    { surfaceHost, position: [2, 2.7, 3], rotation: [90, 0, 45] },
  );
  assert.equal(result.hostType, 'ceiling');
  assert.equal(result.asset.surfaceHost, surfaceHost);
  assert.equal(result.asset.placementSurface, 'surface');
  assert.equal(result.asset.mountingSurface, 'ceiling');
  assert.equal(result.asset.mountingType, 'surface');
  assert.equal(result.asset.pivotMode, 'center');
  assert.deepEqual(result.rotation, [90, 0, 45]);
});

test('rejects non-finite positions and incomplete placement payloads', () => {
  assert.equal(resolveMountedAssetPlacement({ id: 'x' }, { position: [0, NaN, 1], surfaceHost: {} }), null);
  assert.equal(resolveMountedAssetPlacement({ id: 'x' }, { surfaceHost: {}, rotation: [0, 0, 0] }), null);
  assert.equal(resolveMountedAssetPlacement({ id: 'x' }, { position: [0, 0, 0] }), null);
});

test('defaults missing rotation to identity Euler rotation', () => {
  const result = resolveMountedAssetPlacement(
    { id: 'light-1' },
    { surfaceHost: { hostId: 'ceiling-1' }, position: [0, 2.5, 0] },
  );
  assert.deepEqual(result.rotation, [0, 0, 0]);
});
