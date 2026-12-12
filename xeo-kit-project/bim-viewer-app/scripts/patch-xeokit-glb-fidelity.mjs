import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const SDK_ROOT = path.join(PROJECT_ROOT, 'node_modules', '@xeokit', 'xeokit-sdk');
const REQUIRED_VERSION = '2.6.114';
const BUNDLE_FILES = ['dist/xeokit-sdk.es.js', 'dist/xeokit-sdk.cjs.js'];

function replaceExactlyOnce(source, from, to, label) {
  if (source.includes(to)) return source;
  const count = source.split(from).length - 1;
  if (count !== 1) {
    throw new Error(`${label}: expected exactly one xeokit ${REQUIRED_VERSION} anchor; found ${count}. No bundle was written.`);
  }
  return source.replace(from, to);
}

function replaceFunction(source, startMarker, endMarker, replacement, label) {
  const start = source.indexOf(startMarker);
  if (start < 0) {
    if (source.includes(replacement.trim().slice(0, 50))) return source;
    throw new Error(`${label}: start marker not found in xeokit ${REQUIRED_VERSION}.`);
  }
  const end = source.indexOf(endMarker, start);
  if (end < 0) throw new Error(`${label}: end marker not found in xeokit ${REQUIRED_VERSION}.`);
  const existing = source.slice(start, end);
  if (existing === replacement) return source;
  return source.slice(0, start) + replacement + source.slice(end);
}

export function iorToDielectricF0(ior = 1.5, specularFactor = 1, specularColorFactor = [1, 1, 1]) {
  const safeIor = Number.isFinite(ior) && ior > 0 ? ior : 1.5;
  const safeSpecular = Number.isFinite(specularFactor) ? Math.max(0, specularFactor) : 1;
  const color = Array.isArray(specularColorFactor) && specularColorFactor.length >= 3
    ? specularColorFactor
    : [1, 1, 1];
  const luminance = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
  const f0 = Math.pow((safeIor - 1) / (safeIor + 1), 2) * safeSpecular * Math.max(0, luminance);
  return Math.min(1, Math.max(0, f0));
}

function patchSceneModelTextureSet(source) {
  source = replaceExactlyOnce(
    source,
    '        this.normalsTexture = cfg.normalsTexture;\n',
    '        this.normalsTexture = cfg.normalsTexture;\n        this.normalScale = Number.isFinite(cfg.normalScale) ? cfg.normalScale : 1.0;\n        this.dielectricF0 = Number.isFinite(cfg.dielectricF0) ? cfg.dielectricF0 : 0.04;\n',
    'SceneModelTextureSet normal scale and dielectric F0'
  );
  return source;
}

function patchSceneModelTextureSetFactory(source) {
  return replaceExactlyOnce(
    source,
    '                normalsTexture:           getTexture(cfg.normalsTextureId,           DEFAULT_NORMALS_TEXTURE_ID),\n',
    '                normalsTexture:           getTexture(cfg.normalsTextureId,           DEFAULT_NORMALS_TEXTURE_ID),\n                normalScale: cfg.normalScale,\n                dielectricF0: cfg.dielectricF0,\n',
    'SceneModel.createTextureSet normal scale and dielectric F0 propagation'
  );
}

const NEW_LOAD_TEXTURE_FUNCTIONS = `function getGLTFTextureObject(ctx, textureInfo) {
    if (!textureInfo) return null;
    if (textureInfo.texture) return textureInfo.texture;
    if (Number.isInteger(textureInfo.index)) return (ctx.gltfData.textures || [])[textureInfo.index] || null;
    return null;
}

function getGLTFTextureId(ctx, textureInfo, encoding) {
    const texture = getGLTFTextureObject(ctx, textureInfo);
    if (!texture) return undefined;
    const ids = texture._hciTextureIds;
    if (ids && ids[encoding] !== undefined) return ids[encoding];
    return texture._textureId;
}

function getGLTFTextureEncodings(gltfData) {
    const encodings = new Map();
    const mark = (textureInfo, encoding) => {
        if (!textureInfo) return;
        const texture = textureInfo.texture || (Number.isInteger(textureInfo.index) ? (gltfData.textures || [])[textureInfo.index] : null);
        if (!texture) return;
        let roles = encodings.get(texture);
        if (!roles) {
            roles = new Set();
            encodings.set(texture, roles);
        }
        roles.add(encoding);
    };
    for (const material of gltfData.materials || []) {
        const pbr = material.pbrMetallicRoughness || {};
        mark(pbr.baseColorTexture || pbr.colorTexture, sRGBEncoding);
        mark(pbr.metallicRoughnessTexture, LinearEncoding);
        mark(material.normalTexture, LinearEncoding);
        mark(material.occlusionTexture, LinearEncoding);
        mark(material.emissiveTexture, sRGBEncoding);
        const extensions = material.extensions || {};
        const legacySpecGloss = extensions['KHR_materials_pbrSpecularGlossiness'] || {};
        mark(legacySpecGloss.specularColorTexture, sRGBEncoding);
        const specular = extensions['KHR_materials_specular'] || {};
        mark(specular.specularTexture, LinearEncoding);
        mark(specular.specularColorTexture, sRGBEncoding);
        const sheen = extensions['KHR_materials_sheen'] || {};
        mark(sheen.sheenColorTexture, sRGBEncoding);
        mark(sheen.sheenRoughnessTexture, LinearEncoding);
    }
    return encodings;
}

function loadTextures(ctx) {
    const gltfData = ctx.gltfData;
    const textures = gltfData.textures;
    if (textures) {
        const encodings = getGLTFTextureEncodings(gltfData);
        for (let i = 0, len = textures.length; i < len; i++) {
            const texture = textures[i];
            const roles = encodings.get(texture);
            if (roles && roles.size) {
                for (const encoding of roles) loadTexture(ctx, texture, encoding);
            } else {
                loadTexture(ctx, texture, sRGBEncoding);
            }
        }
    }
}

function loadTexture(ctx, texture, encoding = sRGBEncoding) {`;

function patchTextureEncoding(source) {
  const oldLoadTextures = `function loadTextures(ctx) {
    const gltfData = ctx.gltfData;
    const textures = gltfData.textures;
    if (textures) {
        for (let i = 0, len = textures.length; i < len; i++) {
            loadTexture(ctx, textures[i]);
        }
    }
}

function loadTexture(ctx, texture) {`;
  source = replaceExactlyOnce(source, oldLoadTextures, NEW_LOAD_TEXTURE_FUNCTIONS, 'GLTF texture role classification');

  const loadTextureStart = source.indexOf('function loadTexture(ctx, texture, encoding = sRGBEncoding) {');
  const loadMaterialsStart = source.indexOf('\nfunction loadMaterials(ctx) {', loadTextureStart);
  if (loadTextureStart < 0 || loadMaterialsStart < 0) throw new Error('Could not scope xeokit GLTF loadTexture function.');
  let loadTextureBody = source.slice(loadTextureStart, loadMaterialsStart);
  loadTextureBody = replaceExactlyOnce(
    loadTextureBody,
    '        encoding: sRGBEncoding\n    });\n    texture._textureId = textureId;\n',
    '        encoding\n    });\n    texture._hciTextureIds = texture._hciTextureIds || Object.create(null);\n    texture._hciTextureIds[encoding] = textureId;\n    if (texture._textureId === undefined) texture._textureId = textureId;\n',
    'GLTF texture creation encoding and per-role IDs'
  );
  return source.slice(0, loadTextureStart) + loadTextureBody + source.slice(loadMaterialsStart);
}

const NEW_LOAD_TEXTURE_SET = `function loadTextureSet(ctx, material) {
    const textureSetCfg = {};
    if (material.normalTexture) {
        textureSetCfg.normalsTextureId = getGLTFTextureId(ctx, material.normalTexture, LinearEncoding);
        textureSetCfg.normalScale = Number.isFinite(material.normalTexture.scale) ? material.normalTexture.scale : 1.0;
    }
    if (material.occlusionTexture) {
        textureSetCfg.occlusionTextureId = getGLTFTextureId(ctx, material.occlusionTexture, LinearEncoding);
    }
    if (material.emissiveTexture) {
        textureSetCfg.emissiveTextureId = getGLTFTextureId(ctx, material.emissiveTexture, sRGBEncoding);
    }

    if (material.alphaMode === "MASK") {
        textureSetCfg.alphaCutoff = Number.isFinite(material.alphaCutoff) ? material.alphaCutoff : 0.5;
    }

    const metallicPBR = material.pbrMetallicRoughness || {};
    const baseColorTexture = metallicPBR.baseColorTexture || metallicPBR.colorTexture;
    if (baseColorTexture) {
        textureSetCfg.colorTextureId = getGLTFTextureId(ctx, baseColorTexture, sRGBEncoding);
    }
    if (metallicPBR.metallicRoughnessTexture) {
        textureSetCfg.metallicRoughnessTextureId = getGLTFTextureId(ctx, metallicPBR.metallicRoughnessTexture, LinearEncoding);
    }

    const extensions = material.extensions || {};
    const legacySpecGloss = extensions["KHR_materials_pbrSpecularGlossiness"];
    if (legacySpecGloss && legacySpecGloss.specularColorTexture) {
        textureSetCfg.colorTextureId = getGLTFTextureId(ctx, legacySpecGloss.specularColorTexture, sRGBEncoding);
    }

    const iorExtension = extensions["KHR_materials_ior"] || {};
    const specularExtension = extensions["KHR_materials_specular"] || {};
    const ior = Number.isFinite(iorExtension.ior) ? iorExtension.ior : 1.5;
    const specularFactor = Number.isFinite(specularExtension.specularFactor) ? specularExtension.specularFactor : 1.0;
    const specularColorFactor = Array.isArray(specularExtension.specularColorFactor) ? specularExtension.specularColorFactor : [1, 1, 1];
    const specularColorLuminance = 0.2126 * specularColorFactor[0] + 0.7152 * specularColorFactor[1] + 0.0722 * specularColorFactor[2];
    textureSetCfg.dielectricF0 = Math.pow((ior - 1.0) / (ior + 1.0), 2.0) * specularFactor * Math.max(0.0, specularColorLuminance);

    const hasTexture = textureSetCfg.normalsTextureId !== undefined ||
        textureSetCfg.occlusionTextureId !== undefined ||
        textureSetCfg.emissiveTextureId !== undefined ||
        textureSetCfg.colorTextureId !== undefined ||
        textureSetCfg.metallicRoughnessTextureId !== undefined;
    // Create a texture set for every core glTF metallic-roughness material, even when it has no maps.
    // This keeps solid-colour PBR materials out of xeokit's DTX flat-colour fast path.
    if (hasTexture || material.pbrMetallicRoughness) {
        textureSetCfg.id = \`textureSet-\${ctx.nextId++}\`;
        ctx.sceneModel.createTextureSet(textureSetCfg);
        return textureSetCfg.id;
    }
    return null;
}`;

function patchGLTFMaterialLoader(source) {
  const startMarker = 'function loadTextureSet(ctx, material) {';
  const endMarker = '\nfunction loadMaterialAttributes(ctx, material)';
  return replaceFunction(source, startMarker, endMarker, NEW_LOAD_TEXTURE_SET, 'GLTF material-to-texture-set conversion');
}


function patchCubeTextureLifecycle(source) {
  const start = source.indexOf('class CubeTexture extends Component {');
  const end = source.indexOf('class LightMap extends CubeTexture', start);
  if (start < 0 || end < 0) throw new Error('Could not locate CubeTexture lifecycle in xeokit distribution.');
  let cubeTexture = source.slice(start, end);
  cubeTexture = replaceExactlyOnce(
    cubeTexture,
    '                    if (loadFailed) {\n                        return;\n                    }\n',
    '                    if (loadFailed || self.destroyed || !self._state || !self._state.texture || !self._state.texture.texture) {\n                        return;\n                    }\n',
    'Ignore late cubemap image callbacks after component/texture destruction'
  );
  return source.slice(0, start) + cubeTexture + source.slice(end);
}

function patchPBRProgram(source) {
  const start = source.indexOf('const PBRProgram = function(');
  const end = source.indexOf('\nconst PickDepthProgram = function(', start);
  if (start < 0 || end < 0) throw new Error('Could not locate PBRProgram in xeokit distribution.');
  let pbr = source.slice(start, end);
  const normalMapAnchor = '    const normalMap        = setup2dTexture("uNormalMap",        false, textureSet => textureSet.normalsTexture);\n';
  const normalUniforms = `${normalMapAnchor}    const normalScaleValues = new Float32Array(2);\n    programVariables.createUniform("vec2", "uNormalScale", (set, state) => {\n        const scale = state.layerTextureSet && Number.isFinite(state.layerTextureSet.normalScale) ? state.layerTextureSet.normalScale : 1.0;\n        normalScaleValues[0] = scale;\n        normalScaleValues[1] = scale;\n        set(normalScaleValues);\n    });\n    programVariables.createUniform("float", "uDielectricF0", (set, state) => {\n        set(state.layerTextureSet && Number.isFinite(state.layerTextureSet.dielectricF0) ? state.layerTextureSet.dielectricF0 : 0.04);\n    });\n`;
  if (!pbr.includes('programVariables.createUniform("vec2", "uNormalScale"')) {
    pbr = replaceExactlyOnce(pbr, normalMapAnchor, normalUniforms, 'PBR material normal-scale and IOR uniforms');
  }

  pbr = replaceExactlyOnce(
    pbr,
    '            src.push(`vec3 ${name}( vec3 eye_pos, vec3 surf_norm, vec2 uv, vec4 texel ) {`);\n',
    '            src.push(`vec3 ${name}( vec3 eye_pos, vec3 surf_norm, vec2 uv, vec4 texel, vec2 normalScale ) {`);\n',
    'PBR normal perturbation signature'
  );
  if (!pbr.includes('mapN.xy *= normalScale')) {
    pbr = replaceExactlyOnce(
      pbr,
      '            src.push("      vec3 mapN = texel.xyz * 2.0 - 1.0;");\n',
      '            src.push("      vec3 mapN = texel.xyz * 2.0 - 1.0;");\n            src.push("      mapN.xy *= normalScale;");\n',
      'Apply authored glTF normalTexture.scale'
    );
  }
  pbr = replaceExactlyOnce(
    pbr,
    '            src.push("float specularF0 = 1.0;");\n',
    '            src.push("float specularF0 = sqrt(uDielectricF0 / 0.16);");\n',
    'Use glTF IOR-derived dielectric F0 instead of hardcoded specular strength'
  );
  pbr = replaceExactlyOnce(
    pbr,
    '            src.push(`vec3 viewNormal = -${perturbNormal2Arb}(${vViewPosition}, normalize(${vViewNormal}), ${vUV}, ${normalMap(vUV)});`);\n',
    '            src.push(`vec3 viewNormal = -${perturbNormal2Arb}(${vViewPosition}, normalize(${vViewNormal}), ${vUV}, ${normalMap(vUV)}, uNormalScale);`);\n',
    'Pass normal scale to PBR normal-map shader'
  );
  return source.slice(0, start) + pbr + source.slice(end);
}

export function patchBundleText(bundle) {
  if (!bundle.includes(`xeokit-sdk v${REQUIRED_VERSION}`)) {
    throw new Error(`The xeokit bundle is not version ${REQUIRED_VERSION}. No changes were made.`);
  }
  let patched = bundle;
  patched = patchSceneModelTextureSet(patched);
  patched = patchSceneModelTextureSetFactory(patched);
  patched = patchCubeTextureLifecycle(patched);
  patched = patchTextureEncoding(patched);
  patched = patchGLTFMaterialLoader(patched);
  patched = patchPBRProgram(patched);
  return patched;
}

async function writeAtomically(filePath, contents) {
  const tempPath = `${filePath}.hci-tmp`;
  await fs.writeFile(tempPath, contents, 'utf8');
  await fs.rename(tempPath, filePath);
}

async function main() {
  const pkg = JSON.parse(await fs.readFile(path.join(SDK_ROOT, 'package.json'), 'utf8'));
  if (pkg.version !== REQUIRED_VERSION) {
    throw new Error(`Expected @xeokit/xeokit-sdk ${REQUIRED_VERSION}, found ${pkg.version}. No files were changed.`);
  }

  const updates = [];
  for (const relativePath of BUNDLE_FILES) {
    const filePath = path.join(SDK_ROOT, relativePath);
    const original = await fs.readFile(filePath, 'utf8');
    const patched = patchBundleText(original);
    if (patched !== original) updates.push({ filePath, original, patched });
  }

  // Validate both distributions completely before writing either one.
  for (const item of updates) {
    const backupPath = `${item.filePath}.hci-backup`;
    try { await fs.access(backupPath); } catch { await fs.copyFile(item.filePath, backupPath); }
  }
  for (const item of updates) await writeAtomically(item.filePath, item.patched);

  if (updates.length) {
    console.info('[HCI] Patched xeokit 2.6.114 runtime distribution bundles (ESM + CommonJS).');
    console.info('[HCI] GLB changes: correct sRGB/linear texture roles, normalTexture.scale, IOR-derived dielectric F0, and solid-colour PBR materials.');
    console.info('[HCI] Original bundles backed up as *.hci-backup.');
  } else {
    console.info('[HCI] xeokit GLB material-fidelity patch is already applied to both runtime bundles.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error('[HCI] xeokit GLB material-fidelity patch failed:', error.message);
    process.exitCode = 1;
  });
}
