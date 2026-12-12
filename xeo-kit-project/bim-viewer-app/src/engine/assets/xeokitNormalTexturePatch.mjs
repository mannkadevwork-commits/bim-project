/**
 * Small, version-scoped correction for xeokit 2.6.114 GLTF material loading.
 * SceneModel.createTextureSet() names the normal-map field `normalsTextureId`.
 * GLTFSceneModelLoader.js in this SDK line can write `normalTextureId` instead.
 */
export function patchXeokitNormalTextureField(source) {
  if (typeof source !== 'string') {
    throw new TypeError('xeokit GLTF loader source must be a string.');
  }

  const wrongField = 'textureSetCfg.normalTextureId';
  const correctField = 'textureSetCfg.normalsTextureId';
  const matches = source.split(wrongField).length - 1;

  if (matches === 0) {
    if (source.includes(correctField)) {
      return { source, changed: false, replacements: 0, alreadyPatched: true };
    }
    throw new Error(
      'Could not find the xeokit GLTF normal-texture field. The installed loader source is not a supported 2.6.114 layout; no files were changed.',
    );
  }

  return {
    source: source.replaceAll(wrongField, correctField),
    changed: true,
    replacements: matches,
    alreadyPatched: false,
  };
}
