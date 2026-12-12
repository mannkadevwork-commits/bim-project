import test from 'node:test';
import assert from 'node:assert/strict';
import { patchGLTFSceneModelLoaderSource } from './patch-xeokit-solid-pbr-materials.mjs';

const loaderFixture = ({ normalField = 'normalTextureId', eol = '\n' } = {}) => [
  'function parseGLTF(plugin, src, gltf, metaModelJSON, options, sceneModel, ok, error) {',
  '    const ctx = {',
  '        entityPerMesh: options.entityPerMesh,',
  '        gltfData: gltf,',
  '        sceneModel: sceneModel,',
  '    };',
  '}',
  '',
  'function loadTextureSet(ctx, material) {',
  '    const textureSetCfg = {};',
  `    if (textureSetCfg.${normalField} !== undefined ||`,
  '        textureSetCfg.occlusionTextureId !== undefined ||',
  '        textureSetCfg.emissiveTextureId !== undefined ||',
  '        textureSetCfg.colorTextureId !== undefined ||',
  '        textureSetCfg.metallicRoughnessTextureId !== undefined) {',
  '        textureSetCfg.id = `textureSet-${ctx.nextId++}`;',
  '        ctx.sceneModel.createTextureSet(textureSetCfg);',
  '        return textureSetCfg.id;',
  '    }',
  '    return null;',
  '}',
  '',
  'function loadMaterialAttributes(ctx, material) {',
  '    return material;',
  '}',
].join(eol);

test('passes the catalogue GLB preservation option into parseGLTF context', () => {
  const result = patchGLTFSceneModelLoaderSource(loaderFixture());
  assert.match(result, /preservePbrMaterials: options\.preservePbrMaterials === true,/);
});

test('creates a default texture set for solid-colour PBR materials when opted in', () => {
  const result = patchGLTFSceneModelLoaderSource(loaderFixture());
  assert.match(result, /\|\| \(ctx\.preservePbrMaterials && !!material\.pbrMetallicRoughness\)\) \{/);
  assert.match(result, /ctx\.sceneModel\.createTextureSet\(textureSetCfg\)/);
});

test('does not force non-PBR materials onto the VBO path', () => {
  const result = patchGLTFSceneModelLoaderSource(loaderFixture());
  assert.match(result, /ctx\.preservePbrMaterials && !!material\.pbrMetallicRoughness/);
  assert.doesNotMatch(result, /ctx\.preservePbrMaterials && \(material\.pbrMetallicRoughness \|\| true\)/);
});

test('preserves existing textured-material conditions and normal field names', () => {
  for (const normalField of ['normalTextureId', 'normalsTextureId']) {
    const result = patchGLTFSceneModelLoaderSource(loaderFixture({ normalField }));
    assert.match(result, new RegExp(`textureSetCfg\\.${normalField} !== undefined`));
    assert.match(result, /textureSetCfg\.colorTextureId !== undefined/);
  }
});

test('is idempotent', () => {
  const once = patchGLTFSceneModelLoaderSource(loaderFixture());
  const twice = patchGLTFSceneModelLoaderSource(once);
  assert.equal(twice, once);
});

test('supports CRLF line endings', () => {
  const source = loaderFixture({ eol: '\r\n' });
  const result = patchGLTFSceneModelLoaderSource(source);
  assert.match(result, /preservePbrMaterials: options\.preservePbrMaterials === true,/);
  assert.match(result, /ctx\.preservePbrMaterials && !!material\.pbrMetallicRoughness/);
});

test('fails with a useful message when xeokit loader structure changes', () => {
  assert.throws(
    () => patchGLTFSceneModelLoaderSource('export function unrelated() {}'),
    /parseGLTF context anchor not found/,
  );
});
