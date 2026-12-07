/**
 * Resolve viewport and persistence identities independently for IFC isolations.
 * The cut preview is rendered by its SceneModel ID; saved finishes remain keyed
 * by the original IFC GlobalId for compiler and reload parity.
 */
export function isIFCWallType(value) {
  return /ifcwall|ifccurtainwall/i.test(String(value || ''));
}

export function resolveVisibleNativeIsolationSceneTarget(models, sourceId) {
  if (!sourceId || !models) return null;
  const candidates = Object.values(models).filter((model) => {
    const meta = model?._assetMeta || {};
    return meta.isNativeIsolation === true
      && String(meta.nativeSourceId || '') === String(sourceId)
      && model?.id
      && model.visible !== false;
  });
  return candidates.length ? candidates[candidates.length - 1].id : null;
}

export function shouldUsePBRMaterialTarget(meta = {}) {
  const format = String(meta.assetFormat || meta.fileType || meta.file_type || '').toLowerCase();
  // A native IFC isolation is persisted as a furniture/asset instance, so it
  // can have instanceId. Its source is still IFC geometry, not a GLB PBR mesh.
  if (meta.isNativeIsolation === true || format === 'ifc') return false;
  return format === 'glb' || format === 'gltf' || Boolean(meta.instanceId);
}

export function resolveMaterialTargetIdentity(target = {}) {
  const isNativeIsolation = target.isNativeIsolation === true;
  const nativeSourceId = typeof target.nativeSourceId === 'string' && target.nativeSourceId.trim()
    ? target.nativeSourceId.trim() : null;
  const hintedSceneId = target.sceneModelId || target.modelId || target.isolationModelId || null;
  const directId = typeof target.id === 'string' && target.id.trim() ? target.id.trim() : null;
  const sceneTargetId = isNativeIsolation && typeof hintedSceneId === 'string' && hintedSceneId.trim()
    ? hintedSceneId.trim()
    : directId || (typeof hintedSceneId === 'string' ? hintedSceneId.trim() : null);
  const stateTargetId = isNativeIsolation && nativeSourceId ? nativeSourceId : (directId || sceneTargetId);
  const type = `${target.type || ''} ${target.nativeSourceType || ''}`.toLowerCase();
  return {
    sceneTargetId, stateTargetId, isNativeIsolation, nativeSourceId,
    isWall: target.isWall === true || isIFCWallType(type),
  };
}
