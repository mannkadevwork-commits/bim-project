import test from 'node:test';
import assert from 'node:assert/strict';
import { isIFCWallType, resolveMaterialTargetIdentity, resolveVisibleNativeIsolationSceneTarget, shouldUsePBRMaterialTarget } from './materialTargetIdentity.mjs';

test('native-isolated wall paints visible preview but persists under source GlobalId', () => {
  assert.deepEqual(resolveMaterialTargetIdentity({ id: 'ifc-wall-global-id', sceneModelId: 'wall_cut_preview_123', nativeSourceId: 'ifc-wall-global-id', isNativeIsolation: true, type: 'Isolated Element', nativeSourceType: 'IfcWallStandardCase' }), { sceneTargetId: 'wall_cut_preview_123', stateTargetId: 'ifc-wall-global-id', isNativeIsolation: true, nativeSourceId: 'ifc-wall-global-id', isWall: true });
});

test('native isolation falls back to direct id if no scene model hint exists', () => {
  const result = resolveMaterialTargetIdentity({ id: 'wall_cut_preview_123', nativeSourceId: 'ifc-wall-global-id', isNativeIsolation: true, type: 'IfcWall' });
  assert.equal(result.sceneTargetId, 'wall_cut_preview_123');
  assert.equal(result.stateTargetId, 'ifc-wall-global-id');
});

test('ordinary IFC slabs retain their id and are not wall-scoped', () => {
  assert.deepEqual(resolveMaterialTargetIdentity({ id: 'ifc-slab-id', type: 'IfcSlab' }), { sceneTargetId: 'ifc-slab-id', stateTargetId: 'ifc-slab-id', isNativeIsolation: false, nativeSourceId: null, isWall: false });
});

test('native source IFC type determines wall scope when preview omits its class', () => {
  const result = resolveMaterialTargetIdentity({ id: 'isolated-wall-model', nativeSourceId: 'wall-source-id', isNativeIsolation: true, type: 'Isolated Element', nativeSourceType: 'IfcWall' });
  assert.equal(result.stateTargetId, 'wall-source-id');
  assert.equal(result.isWall, true);
});

test('latest visible native-isolation preview resolves from source GlobalId', () => {
  const models = { old: { id: 'old', visible: false, _assetMeta: { isNativeIsolation: true, nativeSourceId: 'wall-1' } }, newest: { id: 'newest', visible: true, _assetMeta: { isNativeIsolation: true, nativeSourceId: 'wall-1' } } };
  assert.equal(resolveVisibleNativeIsolationSceneTarget(models, 'wall-1'), 'newest');
  assert.equal(resolveVisibleNativeIsolationSceneTarget(models, 'wall-2'), null);
});

test('only IFC wall classes use interior/exterior wall scope', () => {
  assert.equal(isIFCWallType('IfcWallStandardCase'), true);
  assert.equal(isIFCWallType('IfcCurtainWall'), true);
  assert.equal(isIFCWallType('IfcSlab'), false);
  assert.equal(isIFCWallType('IfcFloor'), false);
});

test('native IFC isolation with instanceId does not get misclassified as GLB/PBR', () => {
  assert.equal(shouldUsePBRMaterialTarget({ instanceId: 'isolated-wall-1', fileType: 'ifc', isNativeIsolation: true }), false);
});

test('GLB catalogue instances retain PBR material rendering', () => {
  assert.equal(shouldUsePBRMaterialTarget({ instanceId: 'bed-1', fileType: 'glb' }), true);
  assert.equal(shouldUsePBRMaterialTarget({ assetFormat: 'gltf' }), true);
});
