const IDENTITY_MATRIX = [
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
];

const isVector3 = (value) => (
  (Array.isArray(value) || ArrayBuffer.isView(value))
  && value.length >= 3
  && Number.isFinite(Number(value[0]))
  && Number.isFinite(Number(value[1]))
  && Number.isFinite(Number(value[2]))
);

const isMatrix4 = (value) => (
  (Array.isArray(value) || ArrayBuffer.isView(value))
  && value.length === 16
  && Array.from(value).every((number) => Number.isFinite(Number(number)))
);

const isIdentityMatrix = (matrix, epsilon = 1e-12) => (
  matrix.every((value, index) => Math.abs(Number(value) - IDENTITY_MATRIX[index]) <= epsilon)
);

export function createRtcOverlayPositionData(worldPositions, worldToRTCPositions) {
  if (!Array.isArray(worldPositions) && !ArrayBuffer.isView(worldPositions)) {
    throw new TypeError('worldPositions must be an array or typed array');
  }
  if (typeof worldToRTCPositions !== 'function') {
    throw new TypeError('worldToRTCPositions must be a function');
  }
  if (worldPositions.length < 9 || worldPositions.length % 3 !== 0) {
    throw new RangeError('worldPositions must contain complete 3D vertices');
  }
  const positions = Float64Array.from(worldPositions);
  const origin = new Float64Array(3);
  const usesRtc = worldToRTCPositions(positions, positions, origin);
  return { positions, origin: usesRtc ? Array.from(origin) : null };
}

export function getTriangleFaceNormal(p0, p1, p2) {
  if (![p0, p1, p2].every(isVector3)) {
    throw new TypeError('Triangle points must be finite 3D vectors');
  }
  const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const normal = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
  const length = Math.hypot(...normal);
  if (!Number.isFinite(length) || length <= 1e-12) return null;
  return normal.map((component) => component / length);
}

export function isNativeIfcFloorTarget({ type = '', name = '', predefinedType = '' } = {}) {
  const normalizedType = String(type || '').toLowerCase();
  const normalizedName = String(name || '').toLowerCase();
  const normalizedPredefinedType = String(predefinedType || '').toLowerCase();
  if (/\bifcfloor\b/.test(normalizedType)) return true;
  if (/\bifccovering\b/.test(normalizedType)) return normalizedPredefinedType.includes('flooring');
  if (/\bifcslab\b/.test(normalizedType)) {
    if (['floor', 'baseslab', 'landing'].includes(normalizedPredefinedType)) return true;
    return !normalizedPredefinedType
      && /\b(main\s+)?floor\b|\blanding\b/.test(normalizedName)
      && !/roof|balcony|deck/.test(normalizedName);
  }
  return /\b(floor|slab)\b/.test(normalizedName) && !/roof|balcony|deck/.test(normalizedName);
}

export function isTopFloorTriangle(points, bounds, minUpNormal = 0.65) {
  if (!Array.isArray(points) || points.length !== 3 || !Array.isArray(bounds) || bounds.length < 6) return false;
  const normal = getTriangleFaceNormal(points[0], points[1], points[2]);
  if (!normal || Math.abs(normal[1]) < minUpNormal) return false;
  const topY = Number(bounds[4]);
  const bottomY = Number(bounds[1]);
  if (!Number.isFinite(topY) || !Number.isFinite(bottomY)) return false;
  const centerY = (Number(points[0][1]) + Number(points[1][1]) + Number(points[2][1])) / 3;
  const thickness = Math.max(0, topY - bottomY);
  const tolerance = Math.max(0.008, Math.min(0.12, thickness * 0.22));
  return centerY >= topY - tolerance;
}

export function createNativeOverlayTransformConfig(sourceModel, geometryOrigin = null) {
  const modelOrigin = isVector3(sourceModel?.origin)
    ? Array.from(sourceModel.origin, Number).slice(0, 3)
    : [0, 0, 0];
  const rtcOrigin = isVector3(geometryOrigin)
    ? Array.from(geometryOrigin, Number).slice(0, 3)
    : [0, 0, 0];
  const origin = modelOrigin.map((value, axis) => value + rtcOrigin[axis]);
  const matrix = isMatrix4(sourceModel?.matrix)
    ? Array.from(sourceModel.matrix, Number)
    : null;
  const transform = matrix && !isIdentityMatrix(matrix)
    ? { matrix }
    : {
      position: isVector3(sourceModel?.position) ? Array.from(sourceModel.position, Number).slice(0, 3) : [0, 0, 0],
      rotation: isVector3(sourceModel?.rotation) ? Array.from(sourceModel.rotation, Number).slice(0, 3) : [0, 0, 0],
      scale: isVector3(sourceModel?.scale) ? Array.from(sourceModel.scale, Number).slice(0, 3) : [1, 1, 1],
    };
  return {
    origin: origin.some((value) => Math.abs(value) > 1e-12) ? origin : null,
    transform,
  };
}

export function getNativeIFCMaterialTint(definition = {}, surface = null) {
  if (surface) return [1, 1, 1];
  const rgb = Array.isArray(definition?.rgb) ? definition.rgb : [1, 1, 1];
  return [0, 1, 2].map((axis) => {
    const value = Number(rgb[axis]);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  });
}
