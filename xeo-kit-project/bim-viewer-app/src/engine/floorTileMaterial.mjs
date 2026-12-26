const clamp = (value, min, max, fallback) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback;
};

export function normalizeFloorTileSettings(settings = {}) {
  const repeat = Array.isArray(settings.repeat) ? settings.repeat : [2, 2];
  return {
    repeat: [clamp(repeat[0], 0.25, 64, 2), clamp(repeat[1], 0.25, 64, 2)],
    uvRotation: clamp(settings.uvRotation, -180, 180, 0),
  };
}

/** Rotate normalized UVs around their centre before applying texture repeat. */
export function mapFloorTileUv(u, v, repeat = [2, 2], rotationDeg = 0) {
  const normalizedU = Number.isFinite(Number(u)) ? Number(u) : 0;
  const normalizedV = Number.isFinite(Number(v)) ? Number(v) : 0;
  const normalizedRepeat = normalizeFloorTileSettings({ repeat, uvRotation: rotationDeg }).repeat;
  const angle = normalizeFloorTileSettings({ repeat: normalizedRepeat, uvRotation: rotationDeg }).uvRotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const dx = normalizedU - 0.5;
  const dy = normalizedV - 0.5;
  const rotatedU = 0.5 + dx * cosine - dy * sine;
  const rotatedV = 0.5 + dx * sine + dy * cosine;
  return [rotatedU * normalizedRepeat[0], rotatedV * normalizedRepeat[1]];
}

export function withFloorTileSettings(material, settings) {
  if (!material) return null;
  const normalized = normalizeFloorTileSettings(settings);
  return { ...material, repeat: normalized.repeat, uvRotation: normalized.uvRotation };
}
