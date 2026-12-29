import {
  normalizeFloorTileSettings,
  getFloorTilePatternPeriodMm,
  getFloorTileRepeatForBounds,
  getFloorTileSettingsKey,
  isFloorTilePatternCurrent,
  mapFloorTileWorldUv,
} from '../../../shared/floorTileLayout.mjs';

export {
  normalizeFloorTileSettings,
  getFloorTilePatternPeriodMm,
  getFloorTileRepeatForBounds,
  getFloorTileSettingsKey,
  isFloorTilePatternCurrent,
  mapFloorTileWorldUv,
};

export function mapFloorTileUv(u, v, repeat = [2, 2], rotationDeg = 0) {
  const normalizedU = Number.isFinite(Number(u)) ? Number(u) : 0;
  const normalizedV = Number.isFinite(Number(v)) ? Number(v) : 0;
  const normalized = normalizeFloorTileSettings({ repeat, uvRotation: rotationDeg });
  const angle = normalized.uvRotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const dx = normalizedU - 0.5;
  const dy = normalizedV - 0.5;
  const rotatedU = 0.5 + dx * cosine - dy * sine;
  const rotatedV = 0.5 + dx * sine + dy * cosine;
  return [rotatedU * normalized.repeat[0], rotatedV * normalized.repeat[1]];
}

export function resolveFloorTileSourceTexture(material) {
  return material?.sourceTextureSrc
    || material?.texture?.sourceSrc
    || material?.tilePatternSourceTextureSrc
    || material?.texture?.src
    || material?.textureSrc
    || null;
}

export function withFloorTileSettings(material, settings) {
  if (!material) return null;
  const normalized = normalizeFloorTileSettings(settings);
  const sourceTextureSrc = resolveFloorTileSourceTexture(material);
  const patternCurrent = isFloorTilePatternCurrent(normalized, sourceTextureSrc);
  const patternTextureSrc = patternCurrent ? normalized.tilePatternTextureSrc : null;
  const patternSourceTextureSrc = patternCurrent ? normalized.tilePatternSourceTextureSrc : sourceTextureSrc;
  const patternLayoutKey = patternCurrent ? normalized.tilePatternLayoutKey : null;
  const persistedSettings = {
    ...normalized,
    tilePatternTextureSrc: patternTextureSrc,
    tilePatternSourceTextureSrc: patternSourceTextureSrc,
    tilePatternLayoutKey: patternLayoutKey,
  };
  const next = {
    ...material,
    ...persistedSettings,
    sourceTextureSrc,
    repeat: normalized.repeat,
    uvRotation: normalized.uvRotation,
    floorTileSettings: persistedSettings,
    tilePatternTextureSrc: patternTextureSrc,
    tilePatternSourceTextureSrc: patternSourceTextureSrc,
    tilePatternLayoutKey: patternLayoutKey,
  };
  if (material.texture && typeof material.texture === 'object') {
    next.texture = {
      ...material.texture,
      src: sourceTextureSrc || material.texture.src,
      sourceSrc: sourceTextureSrc || material.texture.sourceSrc || null,
      repeat: [...normalized.repeat],
    };
  }
  if (sourceTextureSrc) next.textureSrc = sourceTextureSrc;
  return next;
}
