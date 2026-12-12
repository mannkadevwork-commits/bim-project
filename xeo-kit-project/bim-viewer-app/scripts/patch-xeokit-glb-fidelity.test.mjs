import test from 'node:test';
import assert from 'node:assert/strict';
import { patchBundleText, iorToDielectricF0 } from './patch-xeokit-glb-fidelity.mjs';

function makeBundleFixture() {
  return `/** xeokit-sdk v2.6.114 */
class CubeTexture extends Component {
    _loadSrc(src) {
        const self = this;
        const gl = this.scene.canvas.gl;
        image.onload = (function () {
            return function () {
                    if (loadFailed) {
                        return;
                    }
                self.fire("loaded", self._src, false);
            };
        })();
    }
}
class LightMap extends CubeTexture {}
class SceneModelTextureSet {
    constructor(cfg) {
        this.id = cfg.id;
        this.normalsTexture = cfg.normalsTexture;
    }
}
class SceneModel {
    createTextureSet(cfg) {
        const textureSet = new SceneModelTextureSet({
                id: textureSetId,
                normalsTexture:           getTexture(cfg.normalsTextureId,           DEFAULT_NORMALS_TEXTURE_ID),
            });
    }
}
function loadTextures(ctx) {
    const gltfData = ctx.gltfData;
    const textures = gltfData.textures;
    if (textures) {
        for (let i = 0, len = textures.length; i < len; i++) {
            loadTexture(ctx, textures[i]);
        }
    }
}

function loadTexture(ctx, texture) {
    if (!texture.source || !texture.source.image) {
        return;
    }
    const textureId = \`texture-\${ctx.nextId++}\`;
    ctx.sceneModel.createTexture({
        id: textureId,
        image: texture.source.image,
        encoding: sRGBEncoding
    });
    texture._textureId = textureId;
}

function loadMaterials(ctx) {
    // fixture
}

function loadTextureSet(ctx, material) {
    const textureSetCfg = {};
    if (material.normalTexture) {
        textureSetCfg.normalTextureId = material.normalTexture.texture._textureId;
    }
    if (material.occlusionTexture) {
        textureSetCfg.occlusionTextureId = material.occlusionTexture.texture._textureId;
    }
    if (material.emissiveTexture) {
        textureSetCfg.emissiveTextureId = material.emissiveTexture.texture._textureId;
    }
    if (textureSetCfg.normalTextureId !== undefined ||
        textureSetCfg.occlusionTextureId !== undefined ||
        textureSetCfg.emissiveTextureId !== undefined ||
        textureSetCfg.colorTextureId !== undefined ||
        textureSetCfg.metallicRoughnessTextureId !== undefined) {
        textureSetCfg.id = \`textureSet-\${ctx.nextId++}\`;
        ctx.sceneModel.createTextureSet(textureSetCfg);
        return textureSetCfg.id;
    }
    return null;
}

function loadMaterialAttributes(ctx, material) {
    return {};
}

const PBRProgram = function(programVariables, geometry, scene, lightSetup, sao) {
    const normalMap        = setup2dTexture("uNormalMap",        false, textureSet => textureSet.normalsTexture);
    const perturbNormal2Arb = programVariables.createFragmentDefinition(
        "perturbNormal2Arb",
        (name, src) => {
            src.push(\`vec3 \${name}( vec3 eye_pos, vec3 surf_norm, vec2 uv, vec4 texel ) {\`);
            src.push("      vec3 mapN = texel.xyz * 2.0 - 1.0;");
            src.push("      mat3 tsn = mat3( S, T, N );");
            src.push("      return normalize( tsn * mapN );");
        });
    return {
        appendFragmentOutputs: (src) => {
            src.push("float specularF0 = 1.0;");
            src.push("float dielectricSpecular = 0.16 * specularF0 * specularF0;");
            src.push(\`vec3 viewNormal = -\${perturbNormal2Arb}(\${vViewPosition}, normalize(\${vViewNormal}), \${vUV}, \${normalMap(vUV)});\`);
        }
    };
};

const PickDepthProgram = function() { return {}; };
`;
}

test('patches runtime GLB texture roles, normal scale, IOR and solid-colour PBR routing', () => {
  const patched = patchBundleText(makeBundleFixture());
  assert.match(patched, /textureSetCfg\.normalsTextureId = getGLTFTextureId/);
  assert.doesNotMatch(patched, /textureSetCfg\.normalTextureId = material\.normalTexture/);
  assert.match(patched, /textureSetCfg\.normalScale = Number\.isFinite\(material\.normalTexture\.scale\)/);
  assert.match(patched, /textureSetCfg\.dielectricF0 = Math\.pow/);
  assert.match(patched, /hasTexture \|\| material\.pbrMetallicRoughness/);
  assert.match(patched, /mark\(pbr\.metallicRoughnessTexture, LinearEncoding\)/);
  assert.match(patched, /encoding = sRGBEncoding/);
  assert.match(patched, /encoding\n    \}\);/);
  assert.match(patched, /textureSetCfg\.colorTextureId = getGLTFTextureId\(ctx, baseColorTexture, sRGBEncoding\)/);
  assert.match(patched, /mapN\.xy \*= normalScale/);
  assert.match(patched, /uDielectricF0/);
  assert.match(patched, /normalScaleValues\[0\] = scale/);
  assert.match(patched, /self\.destroyed \|\| !self\._state/);
});

test('patch is idempotent', () => {
  const once = patchBundleText(makeBundleFixture());
  const twice = patchBundleText(once);
  assert.equal(twice, once);
});

test('refuses an unexpected xeokit version', () => {
  assert.throws(() => patchBundleText('/* xeokit-sdk v2.6.115 */'), /not version 2\.6\.114/);
});

test('fails safely when an expected upstream anchor is missing', () => {
  const fixture = makeBundleFixture().replace('this.normalsTexture = cfg.normalsTexture;', 'this.normalsTexture = cfg.other;');
  assert.throws(() => patchBundleText(fixture), /SceneModelTextureSet normal scale/);
});

test('IOR to dielectric F0 matches glTF Fresnel values', () => {
  assert.ok(Math.abs(iorToDielectricF0(1.5) - 0.04) < 1e-12);
  assert.ok(Math.abs(iorToDielectricF0(1.45) - 0.033735) < 0.00001);
  assert.equal(iorToDielectricF0(1.5, 0), 0);
});
