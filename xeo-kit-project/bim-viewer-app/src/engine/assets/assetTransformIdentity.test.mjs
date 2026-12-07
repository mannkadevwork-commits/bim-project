import test from 'node:test';
import assert from 'node:assert/strict';
import { isAssetTransformPending } from './assetTransformIdentity.js';

test('new GLB SceneModel is pending until AssetManager finishes normalization', () => {
  const model = { _assetMeta: { assetFormat: 'glb' }, _hciAssetReadyPromise: Promise.resolve() , _hciAssetReady: false };
  assert.equal(isAssetTransformPending(model), true);
});

test('ready GLB can be reconciled after its initial pivot is applied', () => {
  const model = { _assetMeta: { assetFormat: 'glb' }, _hciAssetReadyPromise: Promise.resolve(), _hciAssetReady: true };
  assert.equal(isAssetTransformPending(model), false);
});

test('legacy GLB models without a readiness promise retain normal reconciliation', () => {
  const model = { _assetMeta: { assetFormat: 'glb' } };
  assert.equal(isAssetTransformPending(model), false);
});

test('IFC models are not affected by the GLB readiness guard', () => {
  const model = { _assetMeta: { assetFormat: 'ifc' }, _hciAssetReadyPromise: Promise.resolve(), _hciAssetReady: false };
  assert.equal(isAssetTransformPending(model), false);
});
