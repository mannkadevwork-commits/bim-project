import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { patchGLTFSceneModelLoaderSource } from './patch-xeokit-gltf-colorspace.mjs';

const fixture = `
import { sRGBEncoding } from "../../viewer/scene/constants/constants.js";
function parseGLTF() {
        loadTextures(ctx);
        loadMaterials(ctx);
}
function loadTexture(ctx, texture) {
    if (!texture.source || !texture.source.image) {
        return;
    }
    const textureId = \`texture-\${ctx.nextId++}\`;
    ctx.sceneModel.createTexture({
        id: textureId,
        image: texture.source.image,
        flipY: !!texture.flipY,
        minFilter,
        magFilter,
        wrapS,
        wrapT,
        wrapR,
        encoding: sRGBEncoding
    });
    texture._textureId = textureId;
}
function loadMaterials(ctx) {}
function loadTextureSet(ctx, material) {
    const textureSetCfg = {};
    if (material.normalTexture) {
        textureSetCfg.normalTextureId = material.normalTexture.texture._textureId;
    }
    const metallicPBR = material.pbrMetallicRoughness;
    if (metallicPBR && metallicPBR.baseColorTexture) {
        textureSetCfg.colorTextureId = metallicPBR.baseColorTexture.texture._textureId;
    }
    return textureSetCfg;
}
function loadMaterialAttributes(ctx, material) {}
`;

test('xeokit patch assigns sRGB to color maps and linear encoding to data maps', () => {
  const patched = patchGLTFSceneModelLoaderSource(fixture);
  assert.match(patched, /LinearEncoding, sRGBEncoding/);
  assert.doesNotMatch(patched, /loadTextures\(ctx\);/);
  assert.match(patched, /getMaterialTextureId\(ctx, material\.normalTexture, LinearEncoding\)/);
  assert.match(patched, /getMaterialTextureId\(ctx, baseColorTexture, sRGBEncoding\)/);
  assert.match(patched, /getMaterialTextureId\(ctx, metallicPBR\.metallicRoughnessTexture, LinearEncoding\)/);
});

test('xeokit patch is idempotent', () => {
  const once = patchGLTFSceneModelLoaderSource(fixture);
  assert.equal(patchGLTFSceneModelLoaderSource(once), once);
});

test('xeokit patch fails clearly when upstream source changes unexpectedly', () => {
  assert.throws(() => patchGLTFSceneModelLoaderSource('export const unrelated = true;'), /Unsupported xeokit/);
});

test('postinstall applies the patch to the pinned xeokit package source', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const root = mkdtempSync(path.join(tmpdir(), 'hci-xeokit-patch-'));
  const sdkRoot = path.join(root, 'node_modules', '@xeokit', 'xeokit-sdk');
  const loaderPath = path.join(sdkRoot, 'src', 'plugins', 'GLTFLoaderPlugin', 'GLTFSceneModelLoader.js');
  const packagePath = path.join(sdkRoot, 'package.json');
  const scriptPath = fileURLToPath(new URL('./patch-xeokit-gltf-colorspace.mjs', import.meta.url));

  try {
    mkdirSync(path.dirname(loaderPath), { recursive: true });
    writeFileSync(packagePath, JSON.stringify({ version: '2.6.114' }));
    writeFileSync(loaderPath, fixture);
    execFileSync(process.execPath, [scriptPath], { cwd: root, stdio: 'pipe' });
    const patched = readFileSync(loaderPath, 'utf8');
    assert.match(patched, /HCI GLTF texture color-space correction/);
    assert.match(patched, /LinearEncoding, sRGBEncoding/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
