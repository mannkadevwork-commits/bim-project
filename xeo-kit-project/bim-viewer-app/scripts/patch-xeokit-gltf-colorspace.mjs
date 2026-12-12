import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PATCH_MARKER = '// HCI GLTF texture color-space correction';

/**
 * Applies a small, version-guarded correction to xeokit's GLTF loader.
 * glTF base-color/emissive images are sRGB; normal, occlusion and
 * metallic/roughness images are linear data. The upstream loader currently
 * creates every texture with sRGBEncoding, which changes normal-map vectors
 * and can produce incorrect PBR shading.
 */
export function patchGLTFSceneModelLoaderSource(source) {
  if (source.includes(PATCH_MARKER)) return source;

  const importLine = 'import { sRGBEncoding } from "../../viewer/scene/constants/constants.js";';
  if (!source.includes(importLine)) {
    throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: sRGBEncoding import anchor not found.');
  }
  source = source.replace(
    importLine,
    'import { LinearEncoding, sRGBEncoding } from "../../viewer/scene/constants/constants.js";'
  );

  const preloadCall = '        loadTextures(ctx);\n        loadMaterials(ctx);';
  if (!source.includes(preloadCall)) {
    throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: texture preload anchor not found.');
  }
  source = source.replace(
    preloadCall,
    `        ${PATCH_MARKER}\n        // Create textures lazily with the correct glTF color-space for each material slot.\n        loadMaterials(ctx);`
  );

  const textureFunctionStart = source.indexOf('function loadTexture(ctx, texture) {');
  const loadMaterialsStart = source.indexOf('\nfunction loadMaterials(ctx) {', textureFunctionStart);
  if (textureFunctionStart < 0 || loadMaterialsStart < 0) {
    throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: loadTexture function boundary not found.');
  }
  let textureFunction = source.slice(textureFunctionStart, loadMaterialsStart);
  textureFunction = textureFunction.replace(
    'function loadTexture(ctx, texture) {',
    'function loadTexture(ctx, texture, encoding = sRGBEncoding) {'
  );
  textureFunction = textureFunction.replace(
    '    const textureId = `texture-${ctx.nextId++}`;',
    `    const encodingKey = encoding === sRGBEncoding ? 'srgb' : 'linear';\n    texture._hciXeokitTextureIds ||= {};\n    if (texture._hciXeokitTextureIds[encodingKey]) {\n        return texture._hciXeokitTextureIds[encodingKey];\n    }\n    const textureId = \`texture-\${ctx.nextId++}\`;`
  );
  textureFunction = textureFunction.replace(
    '        encoding: sRGBEncoding\n    });\n    texture._textureId = textureId;',
    `        encoding\n    });\n    texture._hciXeokitTextureIds[encodingKey] = textureId;\n    // Retain the legacy field for code paths that expect a single texture ID.\n    if (encoding === sRGBEncoding) texture._textureId = textureId;\n    return textureId;`
  );
  if (!textureFunction.includes('encodingKey') || !textureFunction.includes('encoding\n    });')) {
    throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: could not patch texture encoding.');
  }
  textureFunction += `\nfunction getMaterialTextureId(ctx, textureInfo, encoding) {\n    if (!textureInfo) return null;\n    const texture = textureInfo.texture || (Number.isInteger(textureInfo.index) ? ctx.gltfData.textures[textureInfo.index] : null);\n    return texture ? loadTexture(ctx, texture, encoding) : null;\n}\n`;
  source = source.slice(0, textureFunctionStart) + textureFunction + source.slice(loadMaterialsStart);

  const textureSetStart = source.indexOf('function loadTextureSet(ctx, material) {');
  const materialAttributesStart = source.indexOf('\nfunction loadMaterialAttributes(ctx, material)', textureSetStart);
  if (textureSetStart < 0 || materialAttributesStart < 0) {
    throw new Error('Unsupported xeokit GLTFSceneModelLoader.js: loadTextureSet function boundary not found.');
  }
  const textureSetFunction = `function loadTextureSet(ctx, material) {\n    const textureSetCfg = {};\n\n    // glTF color/emissive maps are sRGB. Normal, occlusion and metallic-roughness\n    // maps are numerical data and must remain linear.\n    if (material.normalTexture) {\n        textureSetCfg.normalTextureId = getMaterialTextureId(ctx, material.normalTexture, LinearEncoding);\n    }\n    if (material.occlusionTexture) {\n        textureSetCfg.occlusionTextureId = getMaterialTextureId(ctx, material.occlusionTexture, LinearEncoding);\n    }\n    if (material.emissiveTexture) {\n        textureSetCfg.emissiveTextureId = getMaterialTextureId(ctx, material.emissiveTexture, sRGBEncoding);\n    }\n\n    switch (material.alphaMode) {\n        case "OPAQUE":\n            break;\n        case "MASK":\n            textureSetCfg.alphaCutoff = material.alphaCutoff !== undefined ? material.alphaCutoff : 0.5;\n            break;\n        case "BLEND":\n            break;\n        default:\n            break;\n    }\n\n    const metallicPBR = material.pbrMetallicRoughness;\n    if (metallicPBR) {\n        const baseColorTexture = metallicPBR.baseColorTexture || metallicPBR.colorTexture;\n        if (baseColorTexture) {\n            textureSetCfg.colorTextureId = getMaterialTextureId(ctx, baseColorTexture, sRGBEncoding);\n        }\n        if (metallicPBR.metallicRoughnessTexture) {\n            textureSetCfg.metallicRoughnessTextureId = getMaterialTextureId(ctx, metallicPBR.metallicRoughnessTexture, LinearEncoding);\n        }\n    }\n\n    const extensions = material.extensions;\n    if (extensions) {\n        const specularPBR = extensions["KHR_materials_pbrSpecularGlossiness"];\n        if (specularPBR?.specularColorTexture) {\n            textureSetCfg.colorTextureId = getMaterialTextureId(ctx, specularPBR.specularColorTexture, sRGBEncoding);\n        }\n    }\n\n    if (textureSetCfg.normalTextureId !== undefined ||\n        textureSetCfg.occlusionTextureId !== undefined ||\n        textureSetCfg.emissiveTextureId !== undefined ||\n        textureSetCfg.colorTextureId !== undefined ||\n        textureSetCfg.metallicRoughnessTextureId !== undefined) {\n        textureSetCfg.id = \`textureSet-\${ctx.nextId++};\`;\n        ctx.sceneModel.createTextureSet(textureSetCfg);\n        return textureSetCfg.id;\n    }\n    return null;\n}\n`;
  source = source.slice(0, textureSetStart) + textureSetFunction + source.slice(materialAttributesStart);

  return source;
}

function run() {
  const frontendRoot = process.cwd();
  const sdkRoot = path.join(frontendRoot, 'node_modules', '@xeokit', 'xeokit-sdk');
  const packagePath = path.join(sdkRoot, 'package.json');
  const target = path.join(
    sdkRoot,
    'src',
    'plugins',
    'GLTFLoaderPlugin',
    'GLTFSceneModelLoader.js'
  );

  if (!existsSync(target) || !existsSync(packagePath)) {
    console.warn(`[HCI] xeokit GLTF loader patch skipped: ${target} was not found.`);
    return;
  }

  const sdkPackage = JSON.parse(readFileSync(packagePath, 'utf8'));
  if (sdkPackage.version !== '2.6.114') {
    throw new Error(`[HCI] GLTF texture patch was validated for xeokit 2.6.114, found ${sdkPackage.version}. Re-check the upstream loader before changing this pin.`);
  }

  const original = readFileSync(target, 'utf8');
  const patched = patchGLTFSceneModelLoaderSource(original);
  if (patched !== original) {
    writeFileSync(target, patched, 'utf8');
    console.info('[HCI] Applied xeokit glTF texture color-space correction.');
  } else {
    console.info('[HCI] xeokit glTF texture color-space correction already applied.');
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) run();
