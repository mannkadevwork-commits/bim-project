/**
 * Version-scoped lifecycle guard for xeokit 2.6.114 CubeTexture.
 * React StrictMode can destroy a Viewer while cubemap Image requests are still
 * in flight. The upstream Image.onload callback can then upload into a deleted
 * WebGLTexture, producing INVALID_OPERATION and 'no texture bound' errors.
 */
export function patchXeokitCubeTextureLifecycle(source) {
  if (typeof source !== 'string') {
    throw new TypeError('xeokit CubeTexture source must be a string.');
  }

  if (source.includes('this._hciDestroyed = true;')
    && source.includes('if (self._hciDestroyed) return;')
    && source.includes('this._hciPendingImages')) {
    return { source, changed: false, alreadyPatched: true };
  }

  const constructorAnchor = '        this._src = cfg.src;\n        this._images = [];';
  const imageCreateAnchor = '            const image = new Image();';
  const loadCallbackAnchor = '                return function () {\n                    if (loadFailed) {';
  const errorCallbackAnchor = '            image.onerror = function () {\n                loadFailed = true;\n            };';
  const destroyAnchor = '    destroy() {\n        super.destroy();';

  for (const [label, anchor] of [
    ['constructor', constructorAnchor],
    ['image creation', imageCreateAnchor],
    ['image onload', loadCallbackAnchor],
    ['image onerror', errorCallbackAnchor],
    ['destroy', destroyAnchor],
  ]) {
    if (!source.includes(anchor)) {
      throw new Error(`Unsupported xeokit 2.6.114 CubeTexture.js: ${label} anchor not found; no source was changed.`);
    }
  }

  let patched = source
    .replace(
      constructorAnchor,
      '        this._src = cfg.src;\n        this._images = [];\n        this._hciDestroyed = false;\n        this._hciPendingImages = [];',
    )
    .replace(
      imageCreateAnchor,
      '            const image = new Image();\n            self._hciPendingImages.push(image);',
    )
    .replace(
      loadCallbackAnchor,
      '                return function () {\n                    if (self._hciDestroyed) return;\n                    if (loadFailed) {',
    )
    .replace(
      errorCallbackAnchor,
      '            image.onerror = function () {\n                if (self._hciDestroyed) return;\n                loadFailed = true;\n            };',
    )
    .replace(
      destroyAnchor,
      '    destroy() {\n        this._hciDestroyed = true;\n        for (const image of this._hciPendingImages || []) {\n            image.onload = null;\n            image.onerror = null;\n            try { image.src = ""; } catch (_) {}\n        }\n        this._hciPendingImages = [];\n        super.destroy();',
    );

  return { source: patched, changed: true, alreadyPatched: false };
}
