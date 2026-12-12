import test from 'node:test';
import assert from 'node:assert/strict';
import { patchXeokitNormalTextureField } from '../src/engine/assets/xeokitNormalTexturePatch.mjs';

test('fixes the upstream normalTextureId field in the original xeokit loader', () => {
  const source = 'textureSetCfg.normalTextureId = material.normalTexture.texture._textureId;';
  const result = patchXeokitNormalTextureField(source);
  assert.equal(result.changed, true);
  assert.equal(result.replacements, 1);
  assert.match(result.source, /textureSetCfg\.normalsTextureId/);
});

test('fixes the normal map field in the existing HCI texture helper path', () => {
  const source = 'textureSetCfg.normalTextureId = getMaterialTextureId(ctx, material.normalTexture, LinearEncoding);';
  const result = patchXeokitNormalTextureField(source);
  assert.equal(result.changed, true);
  assert.match(result.source, /normalsTextureId = getMaterialTextureId/);
});

test('is idempotent when the plural field is already present', () => {
  const source = 'textureSetCfg.normalsTextureId = textureId;';
  const result = patchXeokitNormalTextureField(source);
  assert.equal(result.changed, false);
  assert.equal(result.alreadyPatched, true);
  assert.equal(result.source, source);
});

test('fails safely when the installed loader shape is unknown', () => {
  assert.throws(
    () => patchXeokitNormalTextureField('function loadTextureSet(ctx, material) {}'),
    /not a supported 2\.6\.114 layout/,
  );
});

import { patchXeokitCubeTextureLifecycle } from '../src/engine/assets/xeokitCubeTextureLifecyclePatch.mjs';

const cubeTextureFixture = `
class CubeTexture {
    constructor(owner, cfg = {}) {
        this._src = cfg.src;
        this._images = [];
        this._loadSrc(cfg.src);
    }
    _loadSrc(src) {
        const self = this;
        let loadFailed = false;
        for (let i = 0; i < src.length; i++) {
            const image = new Image();
            image.onload = (function () {
                let _image = image;
                const index = i;
                return function () {
                    if (loadFailed) {
                        return;
                    }
                    self._images[index] = _image;
                };
            })();
            image.onerror = function () {
                loadFailed = true;
            };
            image.src = src[i];
        }
    }
    destroy() {
        super.destroy();
        if (this._state.texture) {
            this._state.texture.destroy();
        }
    }
}`;

test('guards late cubemap image callbacks after CubeTexture destruction', () => {
  const result = patchXeokitCubeTextureLifecycle(cubeTextureFixture);
  assert.equal(result.changed, true);
  assert.match(result.source, /this\._hciDestroyed = false/);
  assert.match(result.source, /self\._hciPendingImages\.push\(image\)/);
  assert.match(result.source, /if \(self\._hciDestroyed\) return/);
  assert.match(result.source, /this\._hciDestroyed = true/);
  assert.match(result.source, /image\.onload = null/);
});

test('CubeTexture lifecycle patch is idempotent', () => {
  const once = patchXeokitCubeTextureLifecycle(cubeTextureFixture);
  const twice = patchXeokitCubeTextureLifecycle(once.source);
  assert.equal(twice.changed, false);
  assert.equal(twice.alreadyPatched, true);
  assert.equal(twice.source, once.source);
});

test('CubeTexture lifecycle patch fails safely on unexpected SDK source', () => {
  assert.throws(
    () => patchXeokitCubeTextureLifecycle('class CubeTexture { destroy() {} }'),
    /anchor not found/,
  );
});
