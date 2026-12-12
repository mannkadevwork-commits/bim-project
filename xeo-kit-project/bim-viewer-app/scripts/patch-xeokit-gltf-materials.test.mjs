import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { patchGLTFSceneModelLoaderSource } from './patch-xeokit-gltf-materials.mjs';

const vanilla = `
function parseGLTF(plugin, src, gltf, metaModelJSON, options, sceneModel, ok, error) {
    const spinner = plugin.viewer.scene.canvas.spinner;
    (loadersGl ? parse : parse)(gltf, GLTFLoader, {}).then((gltfData) => {
        const ctx = {
            entityPerMesh: options.entityPerMesh,
            nodes: [],
        };
        loadTextures(ctx);
        loadMaterials(ctx);
        loadDefaultScene(ctx);
    });
}
function loadTextures(ctx) {
    const textures = ctx.gltfData.textures;
}
function loadMaterials(ctx) {
    const materials = ctx.gltfData.materials;
    if (materials) {
        for (let i = 0; i < materials.length; i++) {
            const material = materials[i];
            material._textureSetId = loadTextureSet(ctx, material);
            material._attributes = loadMaterialAttributes(ctx, material);
        }
    }
}
function loadTextureSet(ctx, material) {
    const textureSetCfg = {};
    textureSetCfg.normalTextureId = 'normal';
    return textureSetCfg;
}
`;

const previouslyPatched = vanilla
  .replace('        loadTextures(ctx);\n', '        // previous HCI lazy texture loading\n')
  .replace('            material._textureSetId = loadTextureSet(ctx, material);', '            material._textureSetId = loadTextureSet(ctx, material);');

test('adds skipTextures to parser context, skips texture upload and fixes xeokit normal map field', () => {
  const patched = patchGLTFSceneModelLoaderSource(vanilla);
  assert.match(patched, /skipTextures: options\.skipTextures === true/);
  assert.match(patched, /function loadTextures\(ctx\)\s*\{\s*if \(ctx\.skipTextures === true\) return;/);
  assert.match(patched, /sceneModel\._hciGLBTexturesSkipped = true/);
  assert.match(patched, /material\._textureSetId = ctx\.skipTextures === true \? null : loadTextureSet/);
  assert.match(patched, /textureSetCfg\.normalsTextureId =/);
  assert.doesNotMatch(patched, /textureSetCfg\.normalTextureId =/);
});

test('works when a prior HCI version removed the eager loadTextures call', () => {
  const patched = patchGLTFSceneModelLoaderSource(previouslyPatched);
  assert.match(patched, /skipTextures: options\.skipTextures === true/);
  assert.match(patched, /sceneModel\._hciGLBTexturesSkipped = true/);
  assert.match(patched, /material\._textureSetId = ctx\.skipTextures === true \? null : loadTextureSet/);
});

test('is idempotent', () => {
  const once = patchGLTFSceneModelLoaderSource(vanilla);
  const twice = patchGLTFSceneModelLoaderSource(once);
  assert.equal(twice, once);
});

test('fails with a clear error when upstream changes the material assignment', () => {
  const unsupported = vanilla.replace('material._textureSetId = loadTextureSet(ctx, material);', 'material._textureSet = null;');
  assert.throws(() => patchGLTFSceneModelLoaderSource(unsupported), /material texture-set assignment/);
});


test('postinstall patches the pinned SDK and enables the runtime capability marker', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hci-xeokit-postinstall-'));
  const sdkRoot = path.join(root, 'node_modules', '@xeokit', 'xeokit-sdk');
  const loaderPath = path.join(sdkRoot, 'src', 'plugins', 'GLTFLoaderPlugin', 'GLTFSceneModelLoader.js');
  const markerPath = path.join(root, 'src', 'engine', 'assets', 'xeokitGLBTextureProxySupport.generated.mjs');
  const scriptPath = fileURLToPath(new URL('./patch-xeokit-gltf-materials.mjs', import.meta.url));
  try {
    await mkdir(path.dirname(loaderPath), { recursive: true });
    await mkdir(path.dirname(markerPath), { recursive: true });
    await writeFile(path.join(sdkRoot, 'package.json'), JSON.stringify({ version: '2.6.114' }));
    await writeFile(loaderPath, vanilla);

    const result = spawnSync(process.execPath, [scriptPath], { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);

    const patchedLoader = await readFile(loaderPath, 'utf8');
    const marker = await readFile(markerPath, 'utf8');
    assert.match(patchedLoader, /sceneModel\._hciGLBTexturesSkipped = true/);
    assert.match(marker, /XEOKIT_GLB_TEXTURE_PROXY_PATCHED = true/);
    assert.match(marker, /XEOKIT_GLB_TEXTURE_PROXY_SDK_VERSION = "2\.6\.114"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
