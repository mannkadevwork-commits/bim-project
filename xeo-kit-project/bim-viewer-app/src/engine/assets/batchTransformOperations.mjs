const EPSILON = 1e-8;

const vector3 = (value, fallback = [0, 0, 0]) => (
  (Array.isArray(value) || ArrayBuffer.isView(value)) && value.length === 3
    ? Array.from(value, (entry, index) => Number.isFinite(Number(entry)) ? Number(entry) : fallback[index])
    : [...fallback]
);

const validAabb = (aabb) => (
  (Array.isArray(aabb) || ArrayBuffer.isView(aabb)) && aabb.length >= 6 &&
  Array.from(aabb).slice(0, 6).every(Number.isFinite) &&
  Number(aabb[3]) >= Number(aabb[0]) &&
  Number(aabb[4]) >= Number(aabb[1]) &&
  Number(aabb[5]) >= Number(aabb[2])
);

const boundsFor = (asset) => {
  if (validAabb(asset?.aabb)) return Array.from(asset.aabb).slice(0, 6).map(Number);
  const position = vector3(asset?.position);
  return [position[0], position[1], position[2], position[0], position[1], position[2]];
};

const centerFor = (aabb) => [
  (aabb[0] + aabb[3]) / 2,
  (aabb[1] + aabb[4]) / 2,
  (aabb[2] + aabb[5]) / 2,
];

const groupBounds = (assets) => {
  const bounds = assets.map(boundsFor);
  return [
    Math.min(...bounds.map((item) => item[0])),
    Math.min(...bounds.map((item) => item[1])),
    Math.min(...bounds.map((item) => item[2])),
    Math.max(...bounds.map((item) => item[3])),
    Math.max(...bounds.map((item) => item[4])),
    Math.max(...bounds.map((item) => item[5])),
  ];
};

const groupCenter = (assets) => centerFor(groupBounds(assets));

const rotateVectorY = (vector, radians) => {
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return [
    vector[0] * cosine - vector[2] * sine,
    vector[1],
    vector[0] * sine + vector[2] * cosine,
  ];
};

const withPositionDelta = (asset, delta, extra = {}) => ({
  id: String(asset.id),
  position: vector3(asset.position).map((value, axis) => value + delta[axis]),
  rotation: vector3(asset.rotation),
  scale: vector3(asset.scale, [1, 1, 1]),
  ...extra,
});

export const canBatchTransformAssets = (assets) => (
  Array.isArray(assets) && assets.length >= 2 && assets.every((asset) => (
    asset?.id && validAabb(asset.aabb) &&
    Array.isArray(asset.position) && asset.position.length === 3 && asset.position.every((value) => Number.isFinite(Number(value))) &&
    Array.isArray(asset.rotation) && asset.rotation.length === 3 && asset.rotation.every((value) => Number.isFinite(Number(value))) &&
    Array.isArray(asset.scale) && asset.scale.length === 3 && asset.scale.every((value) => Number.isFinite(Number(value)))
  ))
);

export const buildBatchTranslation = (assets, delta) => {
  if (!canBatchTransformAssets(assets)) return [];
  const offset = vector3(delta);
  if (offset.every((value) => Math.abs(value) <= EPSILON)) return [];
  return assets.map((asset) => withPositionDelta(asset, offset));
};

export const buildBatchRotationY = (assets, degrees, pivot = null) => {
  if (!canBatchTransformAssets(assets)) return [];
  const angle = Number(degrees);
  if (!Number.isFinite(angle) || Math.abs(angle) <= EPSILON) return [];
  const radians = angle * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const origin = Array.isArray(pivot) && pivot.length === 3 ? vector3(pivot) : groupCenter(assets);

  return assets.map((asset) => {
    const center = centerFor(boundsFor(asset));
    const dx = center[0] - origin[0];
    const dz = center[2] - origin[2];
    const rotatedCenter = [
      origin[0] + dx * cosine - dz * sine,
      center[1],
      origin[2] + dx * sine + dz * cosine,
    ];
    const currentPivot = vector3(asset.position);
    const centerFromPivot = center.map((value, axis) => value - currentPivot[axis]);
    const rotatedLocalCenter = rotateVectorY(centerFromPivot, radians);
    const nextPivot = rotatedCenter.map((value, axis) => value - rotatedLocalCenter[axis]);
    const result = withPositionDelta(asset, nextPivot.map((value, axis) => value - currentPivot[axis]));
    result.rotation[1] = ((result.rotation[1] + angle) % 360 + 360) % 360;
    return result;
  });
};

export const buildBatchUniformScale = (assets, factor, pivot = null) => {
  if (!canBatchTransformAssets(assets)) return [];
  const multiplier = Number(factor);
  if (!Number.isFinite(multiplier) || multiplier < 0.1 || multiplier > 10 || Math.abs(multiplier - 1) <= EPSILON) return [];
  const origin = Array.isArray(pivot) && pivot.length === 3 ? vector3(pivot) : groupCenter(assets);

  return assets.map((asset) => {
    const center = centerFor(boundsFor(asset));
    const desiredCenter = center.map((value, axis) => origin[axis] + (value - origin[axis]) * multiplier);
    const currentPivot = vector3(asset.position);
    const centerFromPivot = center.map((value, axis) => value - currentPivot[axis]);
    const scaledLocalCenter = centerFromPivot.map((value) => value * multiplier);
    const nextPivot = desiredCenter.map((value, axis) => value - scaledLocalCenter[axis]);
    const result = withPositionDelta(asset, nextPivot.map((value, axis) => value - currentPivot[axis]));
    result.scale = result.scale.map((value) => Math.max(0.001, value * multiplier));
    return result;
  });
};

export const buildBatchAlignment = (assets, axis, alignment = 'center') => {
  if (!canBatchTransformAssets(assets) || ![0, 1, 2].includes(Number(axis))) return [];
  const dimension = Number(axis);
  const bounds = assets.map(boundsFor);
  const minimum = Math.min(...bounds.map((item) => item[dimension]));
  const maximum = Math.max(...bounds.map((item) => item[dimension + 3]));
  const target = alignment === 'min'
    ? minimum
    : alignment === 'max'
      ? maximum
      : (minimum + maximum) / 2;

  return assets.map((asset, index) => {
    const itemBounds = bounds[index];
    const current = alignment === 'min'
      ? itemBounds[dimension]
      : alignment === 'max'
        ? itemBounds[dimension + 3]
        : (itemBounds[dimension] + itemBounds[dimension + 3]) / 2;
    const delta = [0, 0, 0];
    delta[dimension] = target - current;
    return withPositionDelta(asset, delta);
  });
};

export const buildBatchDistribution = (assets, axis) => {
  if (!canBatchTransformAssets(assets) || ![0, 2].includes(Number(axis))) return [];
  const dimension = Number(axis);
  const sorted = assets.map((asset) => ({ asset, bounds: boundsFor(asset) }))
    .sort((a, b) => (
      ((a.bounds[dimension] + a.bounds[dimension + 3]) / 2) -
      ((b.bounds[dimension] + b.bounds[dimension + 3]) / 2)
    ));
  if (sorted.length < 3) return [];

  const firstCenter = (sorted[0].bounds[dimension] + sorted[0].bounds[dimension + 3]) / 2;
  const last = sorted[sorted.length - 1].bounds;
  const lastCenter = (last[dimension] + last[dimension + 3]) / 2;
  const interval = (lastCenter - firstCenter) / (sorted.length - 1);

  return sorted.map(({ asset, bounds }, index) => {
    const currentCenter = (bounds[dimension] + bounds[dimension + 3]) / 2;
    const delta = [0, 0, 0];
    delta[dimension] = firstCenter + interval * index - currentCenter;
    return withPositionDelta(asset, delta);
  });
};

export const getBatchGroupCenter = (assets) => (
  canBatchTransformAssets(assets) ? groupCenter(assets) : null
);
