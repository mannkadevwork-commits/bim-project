import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isGLBAssetModel,
  normalizeMatrix16,
  parseThreeGLBRendererEnabled,
  resolveGLBSourceUrl,
  THREE_GLB_RENDERER_ENV_KEY,
} from './threeGLBRendererConfig.mjs';

test('hybrid renderer feature flag accepts explicit true values only', () => {
  for (const value of ['true', 'TRUE', '1', 'yes', 'on']) {
    assert.equal(parseThreeGLBRendererEnabled(value), true);
  }
  for (const value of [undefined, null, '', 'false', '0', 'off', 'no']) {
    assert.equal(parseThreeGLBRendererEnabled(value), false);
  }
});

test('feature flag key is stable for Vite configuration', () => {
  assert.equal(THREE_GLB_RENDERER_ENV_KEY, 'VITE_HCI_HYBRID_GLB_RENDERER');
});

test('GLB detection uses the loader metadata and is case insensitive', () => {
  assert.equal(isGLBAssetModel({ _assetMeta: { assetFormat: 'glb' } }), true);
  assert.equal(isGLBAssetModel({ _assetMeta: { fileType: 'GLTF' } }), true);
  assert.equal(isGLBAssetModel({ _assetMeta: { assetFormat: 'ifc' } }), false);
  assert.equal(isGLBAssetModel({}), false);
});

test('source URL resolves from the AssetManager metadata contract', () => {
  assert.equal(resolveGLBSourceUrl({ _assetMeta: { srcUrl: '/assets/table.glb' } }), '/assets/table.glb');
  assert.equal(resolveGLBSourceUrl({ _assetMeta: { src: '/assets/chair.glb' } }), '/assets/chair.glb');
  assert.equal(resolveGLBSourceUrl({ _assetMeta: { srcUrl: '   ' } }), '');
  assert.equal(resolveGLBSourceUrl(null), '');
});

test('matrix normalizer accepts finite 4x4 arrays and rejects invalid matrices', () => {
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.deepEqual(normalizeMatrix16(new Float64Array(identity)), identity);
  assert.equal(normalizeMatrix16([1, 2, 3]), null);
  assert.equal(normalizeMatrix16([...identity.slice(0, 15), Number.NaN]), null);
});
