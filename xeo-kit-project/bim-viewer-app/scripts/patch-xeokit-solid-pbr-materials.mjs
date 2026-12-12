import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXPECTED_XEOKIT_VERSION = '2.6.114';
const CONTEXT_PROPERTY = 'preservePbrMaterials: options.preservePbrMaterials === true,';
const SOLID_PBR_GUARD = '(ctx.preservePbrMaterials && !!material.pbrMetallicRoughness)';

/**
 * Keep solid-colour glTF PBR materials on xeokit's VBO/PBR path.
 *
 * xeokit SceneModel.createMesh() chooses DTX for every untextured triangle
 * mesh. DTX is a fast flat-colour path and does not reproduce the same PBR
 * lighting as textured GLB materials. A glTF PBR material with no image maps
 * (eg MatJarro vase) therefore becomes nearly black under the editor's
 * current material/light path.
 *
 * For explicitly opted-in catalogue GLBs, create an empty texture set for
 * such PBR materials. SceneModel resolves its map slots to its built-in
 * 1x1 defaults, which forces only those meshes onto VBO/PBR. No GLB texture
 * image is decoded or duplicated by this correction.
 */
export function patchGLTFSceneModelLoaderSource(source) {
  if (typeof source !== 'string' || !source.length) {
    throw new TypeError('GLTFSceneModelLoader source must be a non-empty string.');
  }

  let patched = source;

  // Pass the opt-in from GLTFLoaderPlugin.load(options) into parseGLTF's ctx.
  if (!patched.includes(CONTEXT_PROPERTY)) {
    const contextAnchor = /^(\s*)entityPerMesh: options\.entityPerMesh,$/m;
    const contextMatch = patched.match(contextAnchor);
    if (!contextMatch) {
      throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: parseGLTF context anchor not found.');
    }
    const contextIndent = contextMatch[1];
    patched = patched.replace(
      contextAnchor,
      `${contextIndent}entityPerMesh: options.entityPerMesh,\n${contextIndent}${CONTEXT_PROPERTY}`,
    );
  }

  // Extend only the material texture-set creation condition. Existing map
  // assignments remain unchanged; solid non-PBR materials still use DTX.
  if (!patched.includes(SOLID_PBR_GUARD)) {
    const functionStart = patched.indexOf('function loadTextureSet(ctx, material) {');
    const functionEnd = patched.indexOf('\nfunction loadMaterialAttributes(ctx, material)', functionStart);
    if (functionStart < 0 || functionEnd < 0) {
      throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: loadTextureSet boundary not found.');
    }

    const prefix = patched.slice(0, functionStart);
    let textureSetFunction = patched.slice(functionStart, functionEnd);
    const conditionStart = textureSetFunction.indexOf('if (textureSetCfg.');
    const conditionEnd = textureSetFunction.indexOf(') {', conditionStart);
    if (conditionStart < 0 || conditionEnd < 0) {
      throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: texture-set condition not found.');
    }

    const beforeClose = textureSetFunction.slice(0, conditionEnd);
    const afterClose = textureSetFunction.slice(conditionEnd + 3);
    textureSetFunction = `${beforeClose}\n        || ${SOLID_PBR_GUARD}) {${afterClose}`;
    patched = `${prefix}${textureSetFunction}${patched.slice(functionEnd)}`;
  }

  return patched;
}

export function runPatch(frontendRoot = process.cwd()) {
  const sdkRoot = path.join(frontendRoot, 'node_modules', '@xeokit', 'xeokit-sdk');
  const packagePath = path.join(sdkRoot, 'package.json');
  const target = path.join(sdkRoot, 'src', 'plugins', 'GLTFLoaderPlugin', 'GLTFSceneModelLoader.js');

  if (!existsSync(packagePath) || !existsSync(target)) {
    throw new Error(`xeokit GLTF loader source not found under ${sdkRoot}. Install dependencies before applying this patch.`);
  }

  const sdkPackage = JSON.parse(readFileSync(packagePath, 'utf8'));
  if (sdkPackage.version !== EXPECTED_XEOKIT_VERSION) {
    throw new Error(`This patch is verified for xeokit ${EXPECTED_XEOKIT_VERSION}; installed version is ${sdkPackage.version}.`);
  }

  const original = readFileSync(target, 'utf8');
  const updated = patchGLTFSceneModelLoaderSource(original);
  if (updated !== original) {
    writeFileSync(target, updated, 'utf8');
    console.info('[HCI] Applied solid-colour glTF PBR material correction (DTX bypass for opted-in GLB materials).');
  } else {
    console.info('[HCI] Solid-colour glTF PBR material correction is already applied.');
  }
  return true;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) runPatch();
