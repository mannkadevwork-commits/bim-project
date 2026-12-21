/**
 * GLB asset transform normalization.
 *
 * GLB/GLTF files can arrive with arbitrary exporter origins, baked node
 * transforms, units and local offsets. The editor should not use that source
 * origin as its interaction pivot.
 *
 * This module establishes one contract for independently loaded GLB assets:
 *   - authored position = world-space location of the normalized pivot
 *   - authored rotation/scale are independent of the source exporter origin
 *   - pivotLocal is calculated once in the model's local/root coordinate space
 *   - runtime model.position is derived from the semantic pivot target
 *
 * NOTE: This is intentionally isolated from the existing IFC/native transform
 * path. GLB-001 only changes the independently loaded GLB path.
 */

export const GLB_TRANSFORM_VERSION = 3;
export const GLB_DEFAULT_PIVOT_MODE = 'bottom-center';

const EPSILON = 1e-8;

const finite = (value, fallback = 0) => (
  Number.isFinite(Number(value)) ? Number(value) : fallback
);

const vector3 = (value, fallback) => {
  if (!Array.isArray(value) && !ArrayBuffer.isView(value)) return [...fallback];
  if (value.length !== 3) return [...fallback];
  return Array.from(value, (entry, index) => finite(entry, fallback[index]));
};

const matrix16 = (value) => {
  if (!Array.isArray(value) && !ArrayBuffer.isView(value)) return null;
  if (value.length !== 16) return null;
  const result = Array.from(value, Number);
  return result.every(Number.isFinite) ? result : null;
};

export const sanitizePosition = (value) => vector3(value, [0, 0, 0]);
export const sanitizeRotation = (value) => vector3(value, [0, 0, 0]);

export const sanitizeScale = (value) => {
  const scale = vector3(value, [1, 1, 1]);
  return scale.map(entry => Math.max(0.000001, entry));
};

export const isValidMatrix16 = (matrix) => Boolean(matrix16(matrix));

/**
 * Generic column-major 4x4 inverse.
 * Returns null for a singular matrix. Kept local to avoid coupling the GLB
 * normalization contract to a particular renderer math helper.
 */
export const invertMatrix4 = (matrix) => {
  const m = matrix16(matrix);
  if (!m) return null;

  const a00 = m[0], a01 = m[4], a02 = m[8], a03 = m[12];
  const a10 = m[1], a11 = m[5], a12 = m[9], a13 = m[13];
  const a20 = m[2], a21 = m[6], a22 = m[10], a23 = m[14];
  const a30 = m[3], a31 = m[7], a32 = m[11], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  const det = (
    b00 * b11 - b01 * b10 + b02 * b09 +
    b03 * b08 - b04 * b07 + b05 * b06
  );

  if (!Number.isFinite(det) || Math.abs(det) <= EPSILON) return null;

  const invDet = 1 / det;

  return [
    ( a11 * b11 - a12 * b10 + a13 * b09) * invDet,
    (-a10 * b11 + a12 * b08 - a13 * b07) * invDet,
    ( a10 * b10 - a11 * b08 + a13 * b06) * invDet,
    (-a10 * b09 + a11 * b07 - a12 * b06) * invDet,

    (-a01 * b11 + a02 * b10 - a03 * b09) * invDet,
    ( a00 * b11 - a02 * b08 + a03 * b07) * invDet,
    (-a00 * b10 + a01 * b08 - a03 * b06) * invDet,
    ( a00 * b09 - a01 * b07 + a02 * b06) * invDet,

    ( a31 * b05 - a32 * b04 + a33 * b03) * invDet,
    (-a30 * b05 + a32 * b02 - a33 * b01) * invDet,
    ( a30 * b04 - a31 * b02 + a33 * b00) * invDet,
    (-a30 * b03 + a31 * b01 - a32 * b00) * invDet,

    (-a21 * b05 + a22 * b04 - a23 * b03) * invDet,
    ( a20 * b05 - a22 * b02 + a23 * b01) * invDet,
    (-a20 * b04 + a21 * b02 - a23 * b00) * invDet,
    ( a20 * b03 - a21 * b01 + a22 * b00) * invDet,
  ];
};

export const transformLocalPoint = (point, rotation, scale) => {
  const p = vector3(point, [0, 0, 0]);
  const r = sanitizeRotation(rotation);
  const s = sanitizeScale(scale);

  let x = p[0] * s[0];
  let y = p[1] * s[1];
  let z = p[2] * s[2];

  const rx = r[0] * Math.PI / 180;
  const ry = r[1] * Math.PI / 180;
  const rz = r[2] * Math.PI / 180;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);

  // R = Rz * Ry * Rx.
  const y1 = y * cx - z * sx;
  const z1 = y * sx + z * cx;
  const x1 = x;

  const x2 = x1 * cy + z1 * sy;
  const z2 = -x1 * sy + z1 * cy;
  const y2 = y1;

  const x3 = x2 * cz - y2 * sz;
  const y3 = x2 * sz + y2 * cz;
  const z3 = z2;

  return [x3, y3, z3];
};

export const transformPointByMatrix = (point, matrix) => {
  const m = matrix16(matrix);
  if (!m) return vector3(point, [0, 0, 0]);
  const p = vector3(point, [0, 0, 0]);
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
};

/**
 * Compose the one authoritative GLB local-to-world matrix.
 *
 * `targetPosition` is the world position of the normalized semantic pivot,
 * not the imported SceneModel origin. The root translation is therefore
 * derived from the same pivot/rotation/scale contract used by placement.
 *
 * Matrix layout is column-major (Xeokit + Three.js compatible), and rotation
 * order matches transformLocalPoint(): scale, then Rx, Ry, and Rz.
 */
export const composeGLBTransformMatrix = (targetPosition, rotation, scale, pivotLocal = [0, 0, 0]) => {
  const target = sanitizePosition(targetPosition);
  const r = sanitizeRotation(rotation);
  const s = sanitizeScale(scale);
  const pivot = vector3(pivotLocal, [0, 0, 0]);

  const rx = r[0] * Math.PI / 180;
  const ry = r[1] * Math.PI / 180;
  const rz = r[2] * Math.PI / 180;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);

  // R = Rz * Ry * Rx. Keep these row/column terms aligned with
  // transformLocalPoint() so an arbitrary non-zero pivot maps exactly to target.
  const r00 = cz * cy;
  const r01 = cz * sy * sx - sz * cx;
  const r02 = cz * sy * cx + sz * sx;
  const r10 = sz * cy;
  const r11 = sz * sy * sx + cz * cx;
  const r12 = sz * sy * cx - cz * sx;
  const r20 = -sy;
  const r21 = cy * sx;
  const r22 = cy * cx;

  const transformedPivot = transformLocalPoint(pivot, r, s);
  const rootPosition = [
    target[0] - transformedPivot[0],
    target[1] - transformedPivot[1],
    target[2] - transformedPivot[2],
  ];

  return [
    r00 * s[0], r10 * s[0], r20 * s[0], 0,
    r01 * s[1], r11 * s[1], r21 * s[1], 0,
    r02 * s[2], r12 * s[2], r22 * s[2], 0,
    rootPosition[0], rootPosition[1], rootPosition[2], 1,
  ];
};

/**
 * Fallback only: once an asset has been loaded without a source descriptor,
 * xeokit's initial AABB is already expressed in the GLB scene coordinate frame.
 * Do not invert model.matrix here: model.matrix represents the external runtime
 * placement, while the GLB's internal node/root matrices have already been
 * resolved inside the loaded model.
 */
export const computeGLBLocalPivot = (model, pivotMode = GLB_DEFAULT_PIVOT_MODE, customPivot = null, runtimeAabbSnapshot = null) => {
  // Xeokit exposes SceneModel.aabb as a typed array in supported releases.
  // Accept both plain arrays and typed arrays. Hosted-window placement passes
  // an immutable snapshot captured synchronously in the model's `loaded` event,
  // before any asynchronous descriptor work or scene reconciliation can move
  // the model. This prevents a world-space AABB from absorbing a premature
  // placement translation and shifting the first live placement vertically.
  const sourceAabb = runtimeAabbSnapshot || model?.aabb;
  const aabb = (Array.isArray(sourceAabb) || ArrayBuffer.isView(sourceAabb)) && sourceAabb.length >= 6
    ? Array.from(sourceAabb, Number).slice(0, 6)
    : null;

  if (!aabb || !aabb.every(Number.isFinite)) {
    return { pivotLocal: [0, 0, 0], dimensions: [0, 0, 0], pivotMode, pivotSource: 'origin-fallback' };
  }

  if (pivotMode === 'custom' && (Array.isArray(customPivot) || ArrayBuffer.isView(customPivot)) && customPivot.length === 3) {
    return {
      pivotLocal: vector3(customPivot, [0, 0, 0]),
      dimensions: [
        Math.max(0, aabb[3] - aabb[0]),
        Math.max(0, aabb[4] - aabb[1]),
        Math.max(0, aabb[5] - aabb[2]),
      ],
      pivotMode,
      pivotSource: 'custom-local-pivot',
    };
  }

  const center = [
    (aabb[0] + aabb[3]) / 2,
    (aabb[1] + aabb[4]) / 2,
    (aabb[2] + aabb[5]) / 2,
  ];

  const safePivotMode = ['center', 'top-center'].includes(pivotMode)
    ? pivotMode
    : GLB_DEFAULT_PIVOT_MODE;
  const pivotLocal = safePivotMode === 'center'
    ? center
    : safePivotMode === 'top-center'
      ? [center[0], aabb[4], center[2]]
      : [center[0], aabb[1], center[2]];

  return {
    pivotLocal,
    dimensions: [
      Math.max(0, aabb[3] - aabb[0]),
      Math.max(0, aabb[4] - aabb[1]),
      Math.max(0, aabb[5] - aabb[2]),
    ],
    pivotMode: safePivotMode,
    pivotSource: 'xeokit-runtime-aabb',
  };
};

export const buildGLBNormalization = (model, options = {}) => {
  const pivotMode = options.pivotMode || GLB_DEFAULT_PIVOT_MODE;
  const descriptor = options.descriptor;

  const safePivotMode = ['center', 'top-center'].includes(pivotMode)
    ? pivotMode
    : GLB_DEFAULT_PIVOT_MODE;
  const descriptorPivot = safePivotMode === 'center'
    ? descriptor?.pivotModes?.center
    : safePivotMode === 'top-center'
      ? descriptor?.pivotModes?.topCenter
      : descriptor?.pivotModes?.bottomCenter;

  const runtimeResult = options.preferRuntimeBounds === true
    ? computeGLBLocalPivot(model, safePivotMode, options.pivotLocal, options.runtimeAabb)
    : null;
  const hasUsableRuntimeBounds = Boolean(
    runtimeResult &&
    runtimeResult.pivotSource === 'xeokit-runtime-aabb' &&
    runtimeResult.dimensions.every((value) => Number.isFinite(value) && value > EPSILON)
  );

  // Hosted windows must align to the geometry as Xeokit has imported it. Its
  // runtime AABB is captured before model.position/rotation/scale are applied.
  // Generic catalog assets continue to use the source GLTF descriptor, keeping
  // the existing furniture placement contract unchanged.
  const result = hasUsableRuntimeBounds
    ? runtimeResult
    : descriptor?.coordinateSpace === 'gltf-scene' && Array.isArray(descriptorPivot)
      ? {
          pivotLocal: vector3(options.pivotLocal || descriptorPivot, [0, 0, 0]),
          dimensions: vector3(descriptor.dimensions, [0, 0, 0]),
          pivotMode: safePivotMode,
          pivotSource: 'gltf-scene-descriptor',
        }
      : computeGLBLocalPivot(model, safePivotMode, options.pivotLocal);

  return {
    version: GLB_TRANSFORM_VERSION,
    pivotMode: result.pivotMode,
    pivotLocal: [...result.pivotLocal],
    dimensions: [...result.dimensions],
    pivotSource: result.pivotSource || (descriptor ? 'gltf-scene-descriptor' : 'origin-fallback'),
    coordinateSystem: {
      upAxis: descriptor?.upAxis || 'Y',
      forwardAxis: '-Z',
      units: descriptor?.units || 'meters',
      unitScale: Number.isFinite(Number(options.unitScale)) && Number(options.unitScale) > 0
        ? Number(options.unitScale)
        : 1,
    },
    source: descriptor
      ? {
          coordinateSpace: descriptor.coordinateSpace || 'gltf-scene',
          nodeCount: Number(descriptor.nodeCount) || 0,
          meshCount: Number(descriptor.meshCount) || 0,
        }
      : undefined,
  };
};

export const getGLBNormalization = (model) => {
  const meta = model?._assetMeta;
  const normalization = meta?.glbNormalization;
  if (!normalization || normalization.version !== GLB_TRANSFORM_VERSION) return null;
  if (!Array.isArray(normalization.pivotLocal) || normalization.pivotLocal.length !== 3) return null;
  return normalization;
};

/**
 * Whether persisted normalization can be reused for a particular load path.
 * Hosted windows require a pivot measured from Xeokit's imported AABB; older
 * records created from the source GLTF descriptor must be recomputed in-editor.
 */
export const isGLBNormalizationCompatible = (normalization, options = {}) => (
  normalization?.version === GLB_TRANSFORM_VERSION &&
  Array.isArray(normalization.pivotLocal) &&
  normalization.pivotLocal.length === 3 &&
  normalization.pivotLocal.every(Number.isFinite) &&
  (options.requireRuntimeBounds !== true || normalization.pivotSource === 'xeokit-runtime-aabb')
);

export const getGLBLocalPivot = (model, fallbackMode = GLB_DEFAULT_PIVOT_MODE) => {
  const existing = getGLBNormalization(model);
  if (existing) return [...existing.pivotLocal];
  return computeGLBLocalPivot(model, fallbackMode).pivotLocal;
};

const readCanonicalTransform = (model) => {
  const state = model?._glbTransformState;
  const target = state?.target;
  const rotation = state?.rotation;
  const scale = state?.scale;

  return {
    target: Array.isArray(target) && target.length === 3 ? sanitizePosition(target) : null,
    rotation: Array.isArray(rotation) && rotation.length === 3 ? sanitizeRotation(rotation) : null,
    scale: Array.isArray(scale) && scale.length === 3 ? sanitizeScale(scale) : null,
  };
};

export const getGLBRotation = (model) => {
  const canonical = readCanonicalTransform(model);
  return canonical.rotation || sanitizeRotation(model?.rotation);
};

export const getGLBScale = (model) => {
  const canonical = readCanonicalTransform(model);
  return canonical.scale || sanitizeScale(model?.scale);
};

export const getGLBPlacementTarget = (model) => {
  if (!model) return [0, 0, 0];

  const canonical = readCanonicalTransform(model);
  if (canonical.target) return [...canonical.target];

  const pivot = getGLBLocalPivot(model);
  const transformedPivot = transformLocalPoint(
    pivot,
    canonical.rotation || model.rotation || [0, 0, 0],
    canonical.scale || model.scale || [1, 1, 1],
  );

  const position = vector3(model.position, [0, 0, 0]);
  return [
    position[0] + transformedPivot[0],
    position[1] + transformedPivot[1],
    position[2] + transformedPivot[2],
  ];
};

/**
 * Apply the canonical GLB placement contract.
 * `targetPosition` is the semantic world position of the normalized pivot.
 */
export const applyGLBPlacementTransform = (model, targetPosition, rotation, scale) => {
  if (!model) return null;

  const target = sanitizePosition(targetPosition);
  const nextRotation = sanitizeRotation(rotation);
  const nextScale = sanitizeScale(scale);
  const pivot = getGLBLocalPivot(model);
  const transformedPivot = transformLocalPoint(pivot, nextRotation, nextScale);
  const rootPosition = [
    target[0] - transformedPivot[0],
    target[1] - transformedPivot[1],
    target[2] - transformedPivot[2],
  ];
  const canonicalMatrix = composeGLBTransformMatrix(target, nextRotation, nextScale, pivot);

  // Keep TRS available to existing editor/property-panel code, but also write
  // the exact same canonical transform to SceneModel.matrix. Xeokit's matrix
  // override takes precedence over TRS; leaving a previous resize matrix or
  // importer matrix in place makes a live edit look correct while reload uses
  // a different transform.
  model.rotation = [...nextRotation];
  model.scale = [...nextScale];
  model.position = [...rootPosition];
  model.matrix = [...canonicalMatrix];

  model._glbTransformState = {
    target: [...target],
    rotation: [...nextRotation],
    scale: [...nextScale],
    version: GLB_TRANSFORM_VERSION,
  };

  model._transformPivot = {
    local: [...pivot],
    world: [...target],
    version: GLB_TRANSFORM_VERSION,
  };

  return model;
};

/**
 * Resize is the same canonical transform contract as placement. Keeping this
 * named entry point preserves existing call sites while ensuring a resize and
 * a subsequent reload produce byte-for-byte equivalent local matrices.
 */
export const applyGLBResizeTransform = (model, targetPosition, rotation, scale) => (
  applyGLBPlacementTransform(model, targetPosition, rotation, scale)
);

/**
 * Return a fresh renderer matrix from the saved canonical GLB transform.
 * This intentionally takes priority over model.worldMatrix/model.matrix in
 * the hybrid renderer because those SDK values may represent a stale matrix
 * override while the semantic transform has already been reconciled.
 */
export const getGLBTransformMatrix = (model) => {
  const state = model?._glbTransformState;
  const normalization = getGLBNormalization(model);
  if (
    state?.version !== GLB_TRANSFORM_VERSION ||
    !normalization ||
    !Array.isArray(state.target) || state.target.length !== 3 ||
    !Array.isArray(state.rotation) || state.rotation.length !== 3 ||
    !Array.isArray(state.scale) || state.scale.length !== 3
  ) return null;

  return composeGLBTransformMatrix(
    state.target,
    state.rotation,
    state.scale,
    normalization.pivotLocal,
  );
};

/**
 * Migrate a legacy persisted matrix while preserving the same visible pivot.
 * The supplied pivot is now guaranteed to be in model-local/root space.
 */
export const migrateLegacyGLBTransform = (model, legacyMatrix, rotation, scale) => {
  const pivot = getGLBLocalPivot(model);
  if (!isValidMatrix16(legacyMatrix)) return null;

  const legacyTarget = transformPointByMatrix(pivot, legacyMatrix);
  const nextRotation = sanitizeRotation(rotation);
  const nextScale = sanitizeScale(scale);
  applyGLBPlacementTransform(model, legacyTarget, nextRotation, nextScale);

  return legacyTarget;
};

export const isNormalizedGLBModel = (model) => (
  model?._assetMeta?.assetFormat === 'glb' &&
  model?._assetMeta?.glbNormalization?.version === GLB_TRANSFORM_VERSION
);

export const isGLBModel = (model) => model?._assetMeta?.assetFormat === 'glb';
