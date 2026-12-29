import { buildFloorTileLayout, buildFloorTilePatternSvg, normalizeFloorTileSettings, normalizeFloorBoundary, getFloorBoundaryBounds, getFloorTileSettingsKey, isFloorTilePatternCurrent } from '../../../shared/floorTileLayout.mjs';
import { API_BASE_URL } from './utils/constants';

export { buildFloorTileLayout, buildFloorTilePatternSvg, normalizeFloorTileSettings, normalizeFloorBoundary, getFloorBoundaryBounds, getFloorTileSettingsKey, isFloorTilePatternCurrent };

const FLOOR_PATTERN_PREFIX = 'HCI Floor Pattern ';

export function resolveFloorTileTextureUrl(source) {
  const value = String(source || '');
  if (!value) return '';
  if (/^https?:\/\//i.test(value) || value.startsWith('data:') || value.startsWith('blob:')) return value;
  return `${API_BASE_URL.replace(/\/$/, '')}/${value.replace(/^\/+/, '')}`;
}

function shortHash(value) {
  let hash = 2166136261;
  const source = String(value);
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read the selected tile texture.'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Unable to generate the floor tile preview image.'));
    image.src = source;
  });
}

export async function buildFloorTilePatternDataUrl(textureSrc, settingsInput = {}, options = {}) {
  if (!textureSrc) throw new TypeError('Choose a tile texture before generating a floor pattern.');
  const settings = normalizeFloorTileSettings(settingsInput);
  const response = await fetch(resolveFloorTileTextureUrl(textureSrc), { mode: 'cors', credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error(`Tile texture request failed (${response.status}).`);
  const textureBlob = await response.blob();
  if (!textureBlob.type.startsWith('image/')) throw new Error('The selected material is not a valid image texture.');
  const textureDataUrl = await readAsDataUrl(textureBlob);
  const pattern = buildFloorTilePatternSvg(textureDataUrl, settings, Number(options.maxDimension) || 1024);
  const svgBlob = new Blob([pattern.svg], { type: 'image/svg+xml' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const image = await loadImage(svgUrl);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Canvas rendering is unavailable.');
    let width = pattern.width;
    let height = pattern.height;
    let dataUrl = '';
    while (true) {
      canvas.width = width;
      canvas.height = height;
      context.fillStyle = settings.groutColor;
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL('image/png');
      if (dataUrl.length <= 2300000) return dataUrl;
      const scale = 0.75;
      const nextWidth = Math.max(256, Math.round(width * scale));
      const nextHeight = Math.max(256, Math.round(height * scale));
      if (nextWidth === width && nextHeight === height) break;
      width = nextWidth;
      height = nextHeight;
    }
    throw new Error('The generated tile preview is too large to save. Use a smaller source texture.');
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}


export async function uploadFloorTilePatternDataUrl(dataUrl, settingsInput = {}) {
  if (!/^data:image\/png;base64,/i.test(String(dataUrl || ''))) throw new TypeError('A generated PNG floor pattern is required.');
  const settings = normalizeFloorTileSettings(settingsInput);
  const settingsKey = getFloorTileSettingsKey(settings);
  const blobResponse = await fetch(dataUrl);
  const blob = await blobResponse.blob();
  if (!blob.type.startsWith('image/')) throw new Error('The generated floor pattern is not a valid image.');
  const form = new FormData();
  form.append('texture', blob, 'floor-pattern.png');
  form.append('name', `${FLOOR_PATTERN_PREFIX}${shortHash(settingsKey)}`);
  form.append('kind', 'texture');
  const response = await fetch(`${API_BASE_URL.replace(/\/$/, '')}/api/materials/upload`, {
    method: 'POST',
    body: form,
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Floor pattern upload failed (${response.status}).`);
  const texturePath = payload?.material?.texturePath;
  if (typeof texturePath !== 'string' || !texturePath.startsWith('/assets/')) {
    throw new Error('The floor pattern upload did not return a valid asset path.');
  }
  return texturePath;
}
