/**
 * Feature gate for the shared-WebGL-context Three.js furniture renderer.
 * Keep it opt-in until the browser acceptance checks pass on target devices.
 */
export const THREE_GLB_RENDERER_ENV_KEY = 'VITE_HCI_HYBRID_GLB_RENDERER';

let runtimeActive = false;

export const parseThreeGLBRendererEnabled = (value) => (
  ['1', 'true', 'yes', 'on'].includes(String(value ?? '').trim().toLowerCase())
);

export const isThreeGLBFurnitureRendererRequested = (env = import.meta.env || {}) => (
  parseThreeGLBRendererEnabled(env?.[THREE_GLB_RENDERER_ENV_KEY])
);

export const setThreeGLBFurnitureRendererRuntimeActive = (active) => {
  runtimeActive = active === true;
};

/** True only after the shared-context renderer has initialized successfully. */
export const isThreeGLBFurnitureRendererEnabled = () => runtimeActive;

export const isGLBAssetModel = (model) => {
  const meta = model?._assetMeta || {};
  const format = String(meta.assetFormat || meta.fileType || meta.file_type || '').toLowerCase();
  return format === 'glb' || format === 'gltf';
};

export const resolveGLBSourceUrl = (model) => {
  const meta = model?._assetMeta || {};
  const value = meta.srcUrl || meta.src || meta.url || '';
  return typeof value === 'string' ? value.trim() : '';
};

export const normalizeMatrix16 = (value) => {
  if (!value || typeof value.length !== 'number' || value.length !== 16) return null;
  const matrix = Array.from(value, Number);
  return matrix.every(Number.isFinite) ? matrix : null;
};
