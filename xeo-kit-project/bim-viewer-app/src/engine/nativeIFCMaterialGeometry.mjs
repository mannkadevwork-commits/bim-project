/**
 * Geometry helpers used by NativeIFCMaterialController.
 *
 * These helpers are kept free of xeokit imports so their coordinate and
 * transform behaviour can be regression-tested in Node without WebGL.
 */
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

/**
 * Prepares IFC overlay vertices using the same relative-to-center (RTC)
 * representation used by xeokit's WebIFCLoaderPlugin.
 *
 * The converter is injected so this helper can be tested without constructing
 * a Viewer or importing WebGL components.
 */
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

  // Xeokit's IFC loader passes Float64Array buffers to worldToRTCPositions and
  // uses the returned origin on SceneModel.createMesh. Keep that exact contract
  // for our render-only Mesh overlays as well.
  const positions = Float64Array.from(worldPositions);
  const origin = new Float64Array(3);
  const usesRtc = worldToRTCPositions(positions, positions, origin);

  return {
    positions,
    origin: usesRtc ? Array.from(origin) : null,
  };
}

/**
 * Computes a unit face normal from the same triangle winding used by the
 * WebIFC loader. Returns null for degenerate triangles.
 */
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

/**
 * Mirrors a WebIFCLoaderPlugin SceneModel's current local transform on a
 * standalone overlay Mesh. Geometry RTC origin is relative to model.origin in
 * VBOSceneModel, whereas Mesh.origin is world-space, so combine the origins.
 *
 * Xeokit matrix overrides position/rotation/scale. When the source matrix is
 * still identity, copy TRS instead; this is important because calibration uses
 * model.position/model.scale while the resize tool can author model.matrix.
 */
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


/**
 * Returns the base-color factor used by the native IFC editor overlay.
 * Whole-element IFC texture overrides mirror compiler/geometry.ts, which
 * multiplies the image texture by the saved RGB tint. Scoped wall surfaces use
 * a neutral factor because the backend's scoped-wall primitive does the same.
 */
export function getNativeIFCMaterialTint(definition = {}, surface = null) {
  if (surface) return [1, 1, 1];
  const rgb = Array.isArray(definition?.rgb) ? definition.rgb : [1, 1, 1];
  return [0, 1, 2].map((axis) => {
    const value = Number(rgb[axis]);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  });
}
