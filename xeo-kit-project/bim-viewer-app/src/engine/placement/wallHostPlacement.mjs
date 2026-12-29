export const WALL_HOST_SCHEMA_VERSION = 1;

const EPSILON = 1e-8;

const finiteVec3 = (value) => (
  (Array.isArray(value) || ArrayBuffer.isView(value)) && value.length >= 3 &&
  Array.from(value).slice(0, 3).every((entry) => Number.isFinite(Number(entry)))
);

export const normalize3 = (value, fallback = [0, 0, 0]) => {
  if (!finiteVec3(value)) return [...fallback];
  const vector = Array.from(value).slice(0, 3).map(Number);
  const length = Math.hypot(...vector);
  return length > EPSILON ? vector.map((entry) => entry / length) : [...fallback];
};

export const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross3 = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

export const isVerticalWallNormal = (normal, maxVerticalComponent = 0.28) => {
  if (!finiteVec3(normal)) return false;
  const n = normalize3(normal);
  const horizontalLength = Math.hypot(n[0], n[2]);
  return horizontalLength >= 0.94 && Math.abs(n[1]) <= maxVerticalComponent;
};

export const readAabb = (aabb) => {
  if (!aabb || aabb.length < 6) return null;
  const values = Array.from(aabb).slice(0, 6).map(Number);
  if (!values.every(Number.isFinite)) return null;
  const min = [values[0], values[1], values[2]];
  const max = [values[3], values[4], values[5]];
  if (max.some((value, index) => value < min[index])) return null;
  const size = max.map((value, index) => value - min[index]);
  return {
    min,
    max,
    size,
    center: min.map((value, index) => (value + max[index]) / 2),
    horizontalSpan: Math.max(size[0], size[2]),
    horizontalThickness: Math.min(size[0], size[2]),
    height: size[1],
  };
};

const readAttributes = (asset = {}) => {
  const value = asset.attributes ?? asset.catalogAttributes ?? asset.catalog_attributes;
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }
  return {};
};

const normalizedForwardAxis = (value) => {
  const axis = String(value || '-Z').trim().toUpperCase();
  return ['-Z', '+Z', '-X', '+X'].includes(axis) ? axis : '-Z';
};

const normalizeText = (...values) => values
  .filter((value) => value !== undefined && value !== null)
  .map((value) => String(value).trim().toLowerCase())
  .filter(Boolean)
  .join(' ');

const IFC_WALL_TYPES = new Set(['ifcwall', 'ifcwallstandardcase', 'ifccurtainwall']);
const WALL_NAME_PATTERN = /\b(wall|partition|facade|façade|curtain\s*wall|shear\s*wall)\b/i;
const NON_ARCHITECTURAL_ASSET_CATEGORIES = new Set([
  'furniture', 'lighting', 'decor', 'decoration', 'appliance', 'sanitaryware', 'plumbing', 'equipment',
]);

/**
 * Classifies a picked vertical surface as a plausible wall host.
 * IFC class metadata is authoritative. GLB hosts require architectural metadata,
 * a wall-like node name, or a conservative tall/thin geometry signature.
 */
export const classifyWallHost = ({
  entityId,
  entityName,
  entityType,
  modelMeta = null,
  aabb = null,
  allowGeometricFallback = true,
} = {}) => {
  const type = String(entityType || '').replace(/\s+/g, '').toLowerCase();
  const text = normalizeText(entityName, entityId, modelMeta?.name, modelMeta?.assetRole, modelMeta?.assetCategory);
  const bounds = readAabb(aabb);

  if (IFC_WALL_TYPES.has(type)) {
    return { accepted: true, hostType: 'ifc', confidence: 0.99, reason: 'ifc-wall-class', bounds };
  }

  if (WALL_NAME_PATTERN.test(normalizeText(entityName, entityId))) {
    return { accepted: true, hostType: modelMeta?.fileType === 'glb' ? 'glb' : 'named-structural', confidence: 0.91, reason: 'wall-node-name', bounds };
  }

  const role = String(modelMeta?.assetRole || '').toLowerCase();
  const category = String(modelMeta?.assetCategory || '').toLowerCase();
  const explicitlyArchitectural = modelMeta?.isArchitecturalModel === true ||
    modelMeta?.wallHostEligible === true ||
    ['architecture', 'structural-model', 'building-shell'].includes(role) ||
    ['structural', 'architecture', 'building'].includes(category);

  if (explicitlyArchitectural && bounds && bounds.height >= 1.35 && bounds.horizontalSpan >= 0.65) {
    return { accepted: true, hostType: modelMeta?.fileType === 'glb' ? 'glb' : 'structural', confidence: 0.88, reason: 'architectural-model-metadata', bounds };
  }

  const modelIsGLB = String(modelMeta?.fileType || modelMeta?.assetFormat || '').toLowerCase() === 'glb';
  if (allowGeometricFallback && modelIsGLB && !NON_ARCHITECTURAL_ASSET_CATEGORIES.has(category) && bounds) {
    const plausibleWall = bounds.height >= 1.8 &&
      bounds.horizontalSpan >= 1.1 &&
      bounds.horizontalThickness <= 0.85 &&
      bounds.horizontalSpan >= Math.max(0.75, bounds.horizontalThickness * 1.45);
    if (plausibleWall) {
      return { accepted: true, hostType: 'glb', confidence: 0.76, reason: 'glb-wall-geometry-signature', bounds };
    }
  }

  return { accepted: false, hostType: null, confidence: 0, reason: bounds ? 'not-a-verified-wall-host' : 'missing-wall-host-metadata-and-bounds', bounds };
};

export const forwardYawDegrees = (normal, forwardAxis = '-Z') => {
  const n = normalize3([normal[0], 0, normal[2]], [0, 0, 1]);
  const axis = normalizedForwardAxis(forwardAxis);
  let radians;
  if (axis === '+Z') radians = Math.atan2(n[0], n[2]);
  else if (axis === '+X') radians = Math.atan2(-n[2], n[0]);
  else if (axis === '-X') radians = Math.atan2(n[2], -n[0]);
  else radians = Math.atan2(-n[0], -n[2]);
  return radians * (180 / Math.PI);
};

/**
 * Creates a serializable attachment frame. `position` is the asset centre,
 * not its floor-contact point; loaders must use a centre pivot for wall assets.
 */
export const createWallHostPlacement = ({
  position,
  normal,
  entityId,
  modelId = null,
  globalId = null,
  hostType = 'glb',
  bounds = null,
  confidence = 1,
  reason = 'verified-wall-host',
  forwardAxis = '-Z',
  standoff = 0.06,
  mountDepth = 0,
  mountGap = 0.012,
} = {}) => {
  if (!finiteVec3(position) || !isVerticalWallNormal(normal)) return null;
  const hitPoint = Array.from(position).slice(0, 3).map(Number);
  const horizontalNormal = normalize3([Number(normal[0]), 0, Number(normal[2])], [0, 0, 1]);
  const up = [0, 1, 0];
  const tangent = normalize3(cross3(up, horizontalNormal), [1, 0, 0]);
  const safeStandoff = Math.max(0.005, Math.min(0.35, Number(standoff) || 0.06));
  const worldPosition = hitPoint.map((value, index) => value + horizontalNormal[index] * safeStandoff);
  const safeBounds = bounds ? {
    min: [...bounds.min],
    max: [...bounds.max],
  } : null;
  const anchorCenter = bounds?.center || hitPoint;
  const localU = dot3(hitPoint.map((value, index) => value - anchorCenter[index]), tangent);
  const localV = bounds ? hitPoint[1] - bounds.min[1] : 0;

  return {
    position: worldPosition,
    rotation: [0, forwardYawDegrees(horizontalNormal, forwardAxis), 0],
    wallHost: {
      schemaVersion: WALL_HOST_SCHEMA_VERSION,
      hostType,
      hostEntityId: entityId ? String(entityId) : null,
      hostModelId: modelId ? String(modelId) : null,
      hostGlobalId: globalId ? String(globalId) : null,
      hitPoint,
      normal: horizontalNormal,
      tangent,
      up,
      localAnchor: { u: localU, v: localV },
      bounds: safeBounds,
      anchorMode: 'center',
      forwardAxis: normalizedForwardAxis(forwardAxis),
      standoff: safeStandoff,
      mountDepth: Number.isFinite(Number(mountDepth)) && Number(mountDepth) > 0 ? Number(mountDepth) : 0,
      mountGap: Number.isFinite(Number(mountGap)) && Number(mountGap) >= 0 ? Number(mountGap) : 0.012,
      confidence: Math.max(0, Math.min(1, Number(confidence) || 0)),
      classification: String(reason || 'verified-wall-host'),
    },
  };
};

const textOf = (...values) => normalizeText(...values);
const WINDOW_PATTERN = /\b(window|glazing|glazed\s*panel|skylight)\b/i;
const DOOR_PATTERN = /\b(door|doorframe|door\s*leaf)\b/i;
const WINDOW_ACCESSORY_PATTERN = /\b(blind|curtain|drape|shade|valance)\b/i;
const WALL_ART_PATTERN = /\b(wall\s*art|artwork|painting|paintings|canvas|canvases|picture\s*frame|poster|photograph|photo\s*frame)\b/i;
const WALL_MOUNT_PATTERN = /\b(wall\s*lamp|wall\s*light|wall\s*mounted\s*(lamp|light|tv|television|monitor|tube\s*light|led\s*light)|wall\s*(tv|television|monitor|tube\s*light)|tv\s*wall\s*mount|television\s*wall\s*mount|flat\s*screen\s*wall\s*mount|sconce|wall\s*washer|mirror|wall\s*shelf|floating\s*shelf|picture|artwork|wall\s*art|wall\s*clock|wall\s*panel)\b/i;

/** Infer catalog placement intent without hijacking the existing door path. */
export const resolveWallPlacementIntent = (asset = {}) => {
  const attributes = readAttributes(asset);
  const categoryPath = Array.isArray(asset.categoryPath)
    ? asset.categoryPath.join(' ')
    : String(asset.categoryPath || asset.categoryName || '');
  const tags = Array.isArray(attributes.tags) ? attributes.tags.join(' ') : attributes.tags;
  const text = textOf(
    asset.id, asset.catalogId, asset.name, asset.type, asset.category, categoryPath,
    asset.assetCategory, asset.asset_category, tags, attributes.category, attributes.assetCategory,
    attributes.asset_category, attributes.mountingType, attributes.mounting_type,
  );
  const normalizedType = String(asset.type || asset.ifcClass || asset.ifc_class || '').toLowerCase().replace(/[^a-z]/g, '');
  if (DOOR_PATTERN.test(text) || normalizedType === 'door' || normalizedType === 'ifcdoor') return null;

  const explicitSurface = String(
    asset.placementSurface || asset.placement_surface || attributes.placementSurface || attributes.placement_surface || ''
  ).toLowerCase();
  const explicitMount = String(
    asset.mountingType || asset.mounting_type || asset.wallMountType || asset.wall_mount_type ||
    attributes.mountingType || attributes.mounting_type || attributes.wallMountType || attributes.wall_mount_type || ''
  ).toLowerCase();
  const explicitHostSurface = String(
    asset.mountingSurface || asset.mounting_surface || attributes.mountingSurface || attributes.mounting_surface || ''
  ).toLowerCase();
  const isWindow = asset.isWindow === true || normalizedType === 'window' || normalizedType === 'ifcwindow' ||
    ['window', 'windows', 'glazing'].includes(String(asset.category || attributes.category || '').toLowerCase()) ||
    (!WINDOW_ACCESSORY_PATTERN.test(text) && WINDOW_PATTERN.test(text));

  if (isWindow) {
    return {
      placementSurface: 'wall',
      wallPlacementKind: 'opening',
      label: 'Window',
    };
  }

  const assetCategory = String(asset.assetCategory || asset.asset_category || attributes.assetCategory || attributes.asset_category || '').toLowerCase();
  const categorySaysWallArt = assetCategory === 'wall-art' || assetCategory === 'painting' ||
    WALL_ART_PATTERN.test(`${categoryPath} ${asset.category || ''} ${attributes.category || ''} ${assetCategory}`);
  const isWallArt = asset.isWallArt === true || asset.is_wall_art === true ||
    attributes.isWallArt === true || attributes.is_wall_art === true || categorySaysWallArt ||
    WALL_ART_PATTERN.test(`${asset.name || ''} ${asset.type || ''} ${tags || ''}`);
  const explicitWallMount = explicitSurface === 'wall' || explicitMount === 'wall' || explicitHostSurface === 'wall' ||
    asset.wallMounted === true || asset.wall_mounted === true ||
    attributes.wallMounted === true || attributes.wall_mounted === true;
  const inferredWallMount = WALL_MOUNT_PATTERN.test(text);
  if (isWallArt || explicitWallMount || inferredWallMount) {
    const configuredForwardAxis = asset.wallMountForwardAxis || asset.wall_mount_forward_axis ||
      attributes.wallMountForwardAxis || attributes.wall_mount_forward_axis;
    // Legacy wall-art entries inherited the generic GLB -Z default. Both
    // uploaded Stormy Sea assets were inspected: their canvas front normal is
    // local +Z. Keep +Z as the wall-art default unless an admin explicitly
    // selected a different local front axis.
    const explicitFlagPresent = Object.prototype.hasOwnProperty.call(asset, 'wallMountForwardAxisExplicit') ||
      Object.prototype.hasOwnProperty.call(asset, 'wall_mount_forward_axis_explicit') ||
      Object.prototype.hasOwnProperty.call(attributes, 'wallMountForwardAxisExplicit') ||
      Object.prototype.hasOwnProperty.call(attributes, 'wall_mount_forward_axis_explicit');
    const explicitFlagValue = asset.wallMountForwardAxisExplicit ?? asset.wall_mount_forward_axis_explicit ??
      attributes.wallMountForwardAxisExplicit ?? attributes.wall_mount_forward_axis_explicit;
    const storedAxis = String(configuredForwardAxis || '').trim().toUpperCase();
    const forwardAxisWasExplicit = explicitFlagPresent
      ? explicitFlagValue === true
      : Boolean(storedAxis && storedAxis !== '-Z');
    const forwardAxis = isWallArt && !forwardAxisWasExplicit
      ? '+Z'
      : normalizedForwardAxis(configuredForwardAxis, isWallArt ? '+Z' : '-Z');
    const explicitOffset = Number(
      asset.wallMountOffset ?? asset.wall_mount_offset ?? attributes.wallMountOffset ?? attributes.wall_mount_offset
    );
    const depth = Number(
      asset.wallMountDepth ?? asset.wall_mount_depth ?? attributes.wallMountDepth ?? attributes.wall_mount_depth ??
      asset.depth ?? attributes.depth ?? asset.dimensions?.depth ?? attributes.dimensions?.depth
    );
    const width = Number(
      asset.wallMountWidth ?? asset.wall_mount_width ?? attributes.wallMountWidth ?? attributes.wall_mount_width ??
      asset.dimensions?.width ?? attributes.dimensions?.width
    );
    const height = Number(
      asset.wallMountHeight ?? asset.wall_mount_height ?? attributes.wallMountHeight ?? attributes.wall_mount_height ??
      asset.dimensions?.height ?? attributes.dimensions?.height
    );
    return {
      placementSurface: 'wall',
      wallPlacementKind: 'surface',
      label: isWallArt ? 'Wall art' : 'Wall-mounted item',
      pivotMode: 'center',
      ...(isWallArt ? { isWallArt: true, assetCategory: 'wall-art' } : {}),
      wallMountForwardAxis: forwardAxis,
      wallMountForwardAxisExplicit: forwardAxisWasExplicit,
      ...(Number.isFinite(explicitOffset) && explicitOffset > 0 ? { wallMountOffset: Math.min(0.35, explicitOffset) } : {}),
      ...(Number.isFinite(depth) && depth > 0 ? { wallMountDepth: depth } : {}),
      ...(Number.isFinite(width) && width > 0 ? { wallMountWidth: width } : {}),
      ...(Number.isFinite(height) && height > 0 ? { wallMountHeight: height } : {}),
    };
  }
  return null;
};

/** Move a centred wall-mounted item within its host plane and return the new semantic target. */
export const offsetWallHostPlacement = (wallHost, { offsetU = 0, offsetV = 0, standoff = null } = {}) => {
  if (!wallHost || !Array.isArray(wallHost.hitPoint) || wallHost.hitPoint.length !== 3) return null;
  const tangent = normalize3(wallHost.tangent, [1, 0, 0]);
  const up = normalize3(wallHost.up, [0, 1, 0]);
  const normal = normalize3(wallHost.normal, [0, 0, 1]);
  const du = Number.isFinite(Number(offsetU)) ? Number(offsetU) : 0;
  const dv = Number.isFinite(Number(offsetV)) ? Number(offsetV) : 0;
  const nextHitPoint = wallHost.hitPoint.map((value, index) => Number(value) + tangent[index] * du + up[index] * dv);
  const hasExplicitStandoff = standoff !== null && standoff !== undefined && Number.isFinite(Number(standoff));
  const nextStandoff = hasExplicitStandoff
    ? Math.max(0.005, Math.min(0.35, Number(standoff)))
    : Math.max(0.005, Math.min(0.35, Number(wallHost.standoff) || 0.06));
  const position = nextHitPoint.map((value, index) => value + normal[index] * nextStandoff);
  return {
    position,
    wallHost: {
      ...wallHost,
      hitPoint: nextHitPoint,
      localAnchor: {
        u: Number(wallHost.localAnchor?.u || 0) + du,
        v: Number(wallHost.localAnchor?.v || 0) + dv,
      },
      standoff: nextStandoff,
    },
  };
};

/** Validate known painting dimensions against a wall's projected width and height. */
export const validateWallMountedFootprint = ({ wallHost, width, height, margin = 0.025 } = {}) => {
  const bounds = readAabb(wallHost?.bounds && [...wallHost.bounds.min, ...wallHost.bounds.max]);
  const safeWidth = Number(width);
  const safeHeight = Number(height);
  if (!bounds || !Number.isFinite(safeWidth) || safeWidth <= 0 || !Number.isFinite(safeHeight) || safeHeight <= 0) {
    return { valid: true, checked: false, reason: null };
  }
  const tangent = normalize3(wallHost?.tangent, [1, 0, 0]);
  const halfSpan = Math.abs(tangent[0]) * bounds.size[0] / 2 + Math.abs(tangent[2]) * bounds.size[2] / 2;
  const centerU = Number(wallHost?.localAnchor?.u || 0);
  const centerV = Number(wallHost?.localAnchor?.v || 0);
  if (Math.abs(centerU) + safeWidth / 2 > halfSpan - margin) {
    return { valid: false, checked: true, reason: 'This painting is too wide for the wall at that position. Move closer to the wall centre or use a smaller size.' };
  }
  if (centerV - safeHeight / 2 < margin || centerV + safeHeight / 2 > bounds.height - margin) {
    return { valid: false, checked: true, reason: 'This painting does not fit vertically on the wall at that height.' };
  }
  return { valid: true, checked: true, reason: null };
};

export const sanitizeWallHostRecord = (value) => {
  if (!value || Number(value.schemaVersion) !== WALL_HOST_SCHEMA_VERSION) return null;
  const finiteArray = (items, length = 3) => Array.isArray(items) && items.length === length && items.every((item) => Number.isFinite(Number(item)))
    ? items.map(Number)
    : null;
  const hitPoint = finiteArray(value.hitPoint);
  const normal = finiteArray(value.normal);
  const tangent = finiteArray(value.tangent);
  const up = finiteArray(value.up);
  if (!hitPoint || !normal || !tangent || !up || !value.hostEntityId) return null;
  return {
    schemaVersion: WALL_HOST_SCHEMA_VERSION,
    hostType: ['ifc', 'glb', 'structural', 'named-structural'].includes(value.hostType) ? value.hostType : 'glb',
    hostEntityId: String(value.hostEntityId),
    hostModelId: value.hostModelId ? String(value.hostModelId) : null,
    hostGlobalId: value.hostGlobalId ? String(value.hostGlobalId) : null,
    hitPoint,
    normal,
    tangent,
    up,
    localAnchor: {
      u: Number.isFinite(Number(value.localAnchor?.u)) ? Number(value.localAnchor.u) : 0,
      v: Number.isFinite(Number(value.localAnchor?.v)) ? Number(value.localAnchor.v) : 0,
    },
    bounds: value.bounds && finiteArray(value.bounds.min) && finiteArray(value.bounds.max)
      ? { min: finiteArray(value.bounds.min), max: finiteArray(value.bounds.max) }
      : null,
    anchorMode: 'center',
    forwardAxis: normalizedForwardAxis(value.forwardAxis),
    standoff: Math.max(0.005, Math.min(0.35, Number(value.standoff) || 0.06)),
    mountDepth: Number.isFinite(Number(value.mountDepth)) && Number(value.mountDepth) > 0 ? Number(value.mountDepth) : 0,
    mountGap: Number.isFinite(Number(value.mountGap)) && Number(value.mountGap) >= 0 ? Number(value.mountGap) : 0.012,
    confidence: Math.max(0, Math.min(1, Number(value.confidence) || 0)),
    classification: String(value.classification || 'verified-wall-host').slice(0, 64),
  };
};

// -----------------------------------------------------------------------------
// Generic GLB mounting intent and ceiling-surface attachment support.
// Wall art and other wall-mounted assets continue to use the v1 wallHost record
// for backwards compatibility. Ceiling fixtures use a parallel surfaceHost
// record so their mounting plane survives reload, calibration and compilation.
// -----------------------------------------------------------------------------

const MOUNT_AXIS_VECTORS = Object.freeze({
  '+X': [1, 0, 0], '-X': [-1, 0, 0],
  '+Y': [0, 1, 0], '-Y': [0, -1, 0],
  '+Z': [0, 0, 1], '-Z': [0, 0, -1],
});

export const normalizeMountAxis = (value, fallback = '+Y') => {
  const key = String(value || fallback).trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(MOUNT_AXIS_VECTORS, key) ? key : fallback;
};

const projectOntoPlane = (value, normal) => {
  const v = normalize3(value, [1, 0, 0]);
  const n = normalize3(normal, [0, 1, 0]);
  return normalize3(v.map((component, index) => component - dot3(v, n) * n[index]), [0, 0, 1]);
};

const makeOrthonormalBasis = (primary, secondary) => {
  const a = normalize3(primary, [0, 1, 0]);
  let b = secondary.map((component, index) => component - dot3(secondary, a) * a[index]);
  b = normalize3(b, Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 0, 1]);
  const c = normalize3(cross3(a, b), [0, 0, 1]);
  // Recompute B to remove accumulated numerical skew and guarantee a right-handed frame.
  b = normalize3(cross3(c, a), b);
  return [a, b, c];
};

const eulerXYZFromMatrix = (matrix) => {
  const clamp = (value) => Math.max(-1, Math.min(1, value));
  const y = Math.asin(clamp(-matrix[2][0]));
  const cosY = Math.cos(y);
  let x;
  let z;
  if (Math.abs(cosY) > 1e-7) {
    x = Math.atan2(matrix[2][1], matrix[2][2]);
    z = Math.atan2(matrix[1][0], matrix[0][0]);
  } else {
    x = Math.atan2(-matrix[1][2], matrix[1][1]);
    z = 0;
  }
  return [x, y, z].map((angle) => {
    const degrees = angle * 180 / Math.PI;
    return Math.abs(degrees) < 1e-10 ? 0 : degrees;
  });
};

/**
 * Build an XYZ Euler rotation which maps an asset-local mounting axis to the
 * direction from the fixture toward its host, while aligning its long axis to
 * a stable direction in the host plane. This supports tube lights and panels
 * without hard-coded per-model rotations.
 */
export const resolveSurfaceMountRotation = ({
  hostNormal,
  mountingAxis = '+Y',
  lengthAxis = '+X',
  worldLengthDirection = [1, 0, 0],
} = {}) => {
  if (!finiteVec3(hostNormal)) return [0, 0, 0];
  const hostNormalUnit = normalize3(hostNormal, [0, -1, 0]);
  const targetMountDirection = hostNormalUnit.map((value) => -value);
  const localPrimary = MOUNT_AXIS_VECTORS[normalizeMountAxis(mountingAxis, '+Y')];
  const localSecondary = MOUNT_AXIS_VECTORS[normalizeMountAxis(lengthAxis, '+X')];
  const worldSecondary = projectOntoPlane(worldLengthDirection, targetMountDirection);
  const localBasis = makeOrthonormalBasis(localPrimary, localSecondary);
  const worldBasis = makeOrthonormalBasis(targetMountDirection, worldSecondary);

  // R = W * transpose(L), with basis vectors stored as columns.
  const matrix = Array.from({ length: 3 }, (_, row) => Array.from({ length: 3 }, (_, column) => (
    worldBasis.reduce((sum, worldAxis, basisIndex) => (
      sum + worldAxis[row] * localBasis[basisIndex][column]
    ), 0)
  )));
  return eulerXYZFromMatrix(matrix);
};

const ceilingHostIfcTypes = new Set([
  'ifcslab', 'ifccovering', 'ifcroof', 'ifcceiling', 'ifcplate', 'ifcmember',
]);

export const classifyCeilingHost = ({ entityId, entityName, entityType, modelMeta = null, aabb = null } = {}) => {
  const type = String(entityType || '').replace(/\s+/g, '').toLowerCase();
  const bounds = readAabb(aabb);
  if (ceilingHostIfcTypes.has(type)) {
    return { accepted: true, hostType: 'ifc', confidence: 0.98, reason: 'ifc-ceiling-host', bounds };
  }

  const role = String(modelMeta?.assetRole || '').toLowerCase();
  const category = String(modelMeta?.assetCategory || '').toLowerCase();
  const name = normalizeText(entityName, entityId, modelMeta?.name);
  const explicitlyArchitectural = modelMeta?.isArchitecturalModel === true ||
    modelMeta?.ceilingHostEligible === true ||
    ['architecture', 'structural-model', 'building-shell'].includes(role) ||
    ['structural', 'architecture', 'building'].includes(category);
  const thinHorizontalHost = bounds && Math.min(bounds.size[0], bounds.size[2]) >= 0.8 &&
    bounds.size[1] <= 0.9 && Math.max(bounds.size[0], bounds.size[2]) >= 1.2;
  if (explicitlyArchitectural && (thinHorizontalHost || /ceiling|soffit|roof|slab/i.test(name))) {
    return { accepted: true, hostType: modelMeta?.fileType === 'glb' ? 'glb' : 'structural', confidence: 0.86, reason: 'architectural-ceiling-metadata', bounds };
  }
  return { accepted: false, hostType: null, confidence: 0, reason: bounds ? 'not-a-verified-ceiling-host' : 'missing-ceiling-host-bounds', bounds };
};

/** Resolve explicit or obvious catalogue mounting intent for walls and ceilings. */
export const resolveAssetMountingIntent = (asset = {}) => {
  const wallIntent = resolveWallPlacementIntent(asset);
  if (wallIntent) {
    return {
      ...wallIntent,
      mountingSurface: 'wall',
      mountingType: wallIntent.wallPlacementKind === 'opening' ? 'opening' : 'surface',
      pivotMode: wallIntent.pivotMode || 'center',
    };
  }

  const attributes = readAttributes(asset);
  const categoryPath = Array.isArray(asset.categoryPath) ? asset.categoryPath.join(' ') : String(asset.categoryPath || asset.categoryName || '');
  const tags = Array.isArray(attributes.tags) ? attributes.tags.join(' ') : String(attributes.tags || '');
  const text = normalizeText(
    asset.id, asset.catalogId, asset.name, asset.type, asset.category, categoryPath,
    asset.assetCategory, asset.asset_category, tags, attributes.category,
    attributes.assetCategory, attributes.asset_category, attributes.mountingType, attributes.mounting_type,
  );
  const explicitSurface = String(asset.placementSurface || asset.placement_surface || attributes.placementSurface || attributes.placement_surface || '').toLowerCase();
  const explicitMountingSurface = String(asset.mountingSurface || asset.mounting_surface || attributes.mountingSurface || attributes.mounting_surface || '').toLowerCase();
  const explicitMountingType = String(asset.mountingType || asset.mounting_type || attributes.mountingType || attributes.mounting_type || '').toLowerCase();
  const ceilingPattern = /\b(ceiling\s*(light|lamp|fixture|fan|tube|panel)|tube\s*light|led\s*batten|linear\s*(led\s*)?light|pendant|chandelier|downlight|recessed\s*(light|spot)|flush\s*mount\s*light|ceiling\s*mounted)\b/i;
  const isCeilingMount = ['surface', 'ceiling', 'ceiling-surface'].includes(explicitSurface) ||
    ['ceiling', 'ceiling-surface'].includes(explicitMountingSurface) ||
    ['ceiling', 'ceiling-surface', 'surface-ceiling'].includes(explicitMountingType) ||
    ceilingPattern.test(text);
  if (!isCeilingMount) return null;

  const mountAxis = normalizeMountAxis(
    asset.ceilingMountAxis || asset.ceiling_mount_axis || attributes.ceilingMountAxis || attributes.ceiling_mount_axis || '+Y',
    '+Y',
  );
  const lengthAxis = normalizeMountAxis(
    asset.ceilingLengthAxis || asset.ceiling_length_axis || attributes.ceilingLengthAxis || attributes.ceiling_length_axis || '+X',
    '+X',
  );
  const offsetValue = Number(asset.ceilingMountOffset ?? asset.ceiling_mount_offset ?? attributes.ceilingMountOffset ?? attributes.ceiling_mount_offset);
  const depthValue = Number(asset.ceilingMountDepth ?? asset.ceiling_mount_depth ?? attributes.ceilingMountDepth ?? attributes.ceiling_mount_depth ?? asset.depth ?? attributes.depth);
  const isLighting = /lighting|light|lamp|tube|pendant|chandelier|downlight|luminaire|led/i.test(text) ||
    String(asset.assetCategory || attributes.assetCategory || '').toLowerCase() === 'lighting';

  return {
    placementSurface: 'surface',
    mountingSurface: 'ceiling',
    mountingType: 'surface',
    label: 'Ceiling-mounted item',
    pivotMode: 'center',
    ceilingMountAxis: mountAxis,
    ceilingLengthAxis: lengthAxis,
    ...(Number.isFinite(offsetValue) && offsetValue >= 0 ? { ceilingMountOffset: Math.min(0.35, offsetValue) } : {}),
    ...(Number.isFinite(depthValue) && depthValue > 0 ? { ceilingMountDepth: depthValue } : {}),
    ...(isLighting ? { assetCategory: 'lighting', isLightFixture: true } : {}),
  };
};

/** Create a centred attachment frame for assets mounted to a ceiling underside. */
export const createCeilingHostPlacement = ({
  position,
  normal,
  entityId,
  modelId = null,
  globalId = null,
  hostType = 'ifc',
  bounds = null,
  confidence = 1,
  reason = 'verified-ceiling-host',
  mountingAxis = '+Y',
  lengthAxis = '+X',
  mountDepth = 0,
  offset = 0.012,
  worldLengthDirection = [1, 0, 0],
} = {}) => {
  if (!finiteVec3(position) || !finiteVec3(normal) || Number(normal[1]) > -0.65) return null;
  const hitPoint = Array.from(position).slice(0, 3).map(Number);
  const inwardNormal = normalize3(normal, [0, -1, 0]);
  const depth = Number.isFinite(Number(mountDepth)) && Number(mountDepth) > 0 ? Number(mountDepth) : 0;
  const safeOffset = Math.max(0, Math.min(0.35, Number(offset) || 0));
  const standoff = Math.max(0.005, depth / 2 + safeOffset);
  const worldPosition = hitPoint.map((value, index) => value + inwardNormal[index] * standoff);
  const tangent = projectOntoPlane(worldLengthDirection, inwardNormal);
  const bitangent = normalize3(cross3(inwardNormal, tangent), [0, 0, 1]);
  const safeBounds = bounds ? { min: [...bounds.min], max: [...bounds.max] } : null;
  const anchorCenter = bounds?.center || hitPoint;
  const delta = hitPoint.map((value, index) => value - anchorCenter[index]);
  const localU = dot3(delta, tangent);
  const localV = dot3(delta, bitangent);
  const rotation = resolveSurfaceMountRotation({ hostNormal: inwardNormal, mountingAxis, lengthAxis, worldLengthDirection: tangent });

  return {
    position: worldPosition,
    rotation,
    surfaceHost: {
      schemaVersion: 1,
      hostSurface: 'ceiling',
      hostType,
      hostEntityId: entityId ? String(entityId) : null,
      hostModelId: modelId ? String(modelId) : null,
      hostGlobalId: globalId ? String(globalId) : null,
      hitPoint,
      normal: inwardNormal,
      tangent,
      bitangent,
      localAnchor: { u: localU, v: localV },
      bounds: safeBounds,
      anchorMode: 'center',
      mountingAxis: normalizeMountAxis(mountingAxis),
      lengthAxis: normalizeMountAxis(lengthAxis),
      worldLengthDirection: tangent,
      standoff,
      mountDepth: depth,
      mountGap: safeOffset,
      confidence: Math.max(0, Math.min(1, Number(confidence) || 0)),
      classification: String(reason || 'verified-ceiling-host'),
    },
  };
};

/** Rotate a world-space direction around a host normal (Rodrigues' formula). */
export const rotateVectorAroundAxis = (vector, axis, degrees = 0) => {
  if (!finiteVec3(vector) || !finiteVec3(axis) || !Number.isFinite(Number(degrees))) return null;
  const v = normalize3(vector, [1, 0, 0]);
  const n = normalize3(axis, [0, 1, 0]);
  const angle = Number(degrees) * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const cross = cross3(n, v);
  const projection = dot3(n, v);
  return normalize3(v.map((value, index) => (
    value * cosine + cross[index] * sine + n[index] * projection * (1 - cosine)
  )), v);
};

/** Move a ceiling-mounted item in its saved host-plane frame. */
export const offsetSurfaceHostPlacement = (surfaceHost, { offsetU = 0, offsetV = 0, standoff = null } = {}) => {
  if (!surfaceHost || !Array.isArray(surfaceHost.hitPoint) || surfaceHost.hitPoint.length !== 3) return null;
  const tangent = normalize3(surfaceHost.tangent, [1, 0, 0]);
  const bitangent = normalize3(surfaceHost.bitangent, [0, 0, 1]);
  const normal = normalize3(surfaceHost.normal, [0, -1, 0]);
  const du = Number.isFinite(Number(offsetU)) ? Number(offsetU) : 0;
  const dv = Number.isFinite(Number(offsetV)) ? Number(offsetV) : 0;
  const nextHitPoint = surfaceHost.hitPoint.map((value, index) => Number(value) + tangent[index] * du + bitangent[index] * dv);
  const nextStandoff = standoff !== null && standoff !== undefined && Number.isFinite(Number(standoff))
    ? Math.max(0.005, Math.min(0.35, Number(standoff)))
    : Math.max(0.005, Math.min(0.35, Number(surfaceHost.standoff) || 0.012));
  return {
    position: nextHitPoint.map((value, index) => value + normal[index] * nextStandoff),
    surfaceHost: {
      ...surfaceHost,
      hitPoint: nextHitPoint,
      localAnchor: {
        u: Number(surfaceHost.localAnchor?.u || 0) + du,
        v: Number(surfaceHost.localAnchor?.v || 0) + dv,
      },
      standoff: nextStandoff,
    },
  };
};

/** Resolve the required centre-to-host clearance from loaded GLB dimensions.
 * `axis` is the local axis pointing from the asset toward its host surface.
 */
export const resolveLoadedMountStandoff = ({
  dimensions, scale = [1, 1, 1], axis = '+Y', gap = 0.012, fallbackStandoff = 0.06,
} = {}) => {
  const axisText = normalizeMountAxis(axis, '+Y');
  const axisIndex = axisText.endsWith('X') ? 0 : axisText.endsWith('Y') ? 1 : 2;
  const measured = Number(dimensions?.[axisIndex]);
  const scaleValue = Math.abs(Number(scale?.[axisIndex]));
  const depth = Number.isFinite(measured) && measured > 0 && Number.isFinite(scaleValue) && scaleValue > 0
    ? measured * scaleValue
    : 0;
  const safeGap = Number.isFinite(Number(gap)) && Number(gap) >= 0 ? Math.min(0.35, Number(gap)) : 0.012;
  const fallback = Number.isFinite(Number(fallbackStandoff)) ? Math.max(0.005, Math.min(0.35, Number(fallbackStandoff))) : 0.06;
  return {
    axis: axisText,
    axisIndex,
    measuredDepth: depth,
    mountGap: safeGap,
    standoff: depth > 0 ? Math.max(0.005, Math.min(0.35, depth / 2 + safeGap)) : fallback,
    usedMeasuredDimensions: depth > 0,
  };
};

export const sanitizeSurfaceHostRecord = (value) => {
  if (!value || Number(value.schemaVersion) !== 1 || value.hostSurface !== 'ceiling') return null;
  const finiteArray = (items) => Array.isArray(items) && items.length === 3 && items.every((item) => Number.isFinite(Number(item)))
    ? items.map(Number)
    : null;
  const hitPoint = finiteArray(value.hitPoint);
  const normal = finiteArray(value.normal);
  const tangent = finiteArray(value.tangent);
  const bitangent = finiteArray(value.bitangent);
  if (!hitPoint || !normal || !tangent || !bitangent || !value.hostEntityId) return null;
  return {
    ...value,
    hostSurface: 'ceiling',
    hitPoint,
    normal: normalize3(normal, [0, -1, 0]),
    tangent: normalize3(tangent, [1, 0, 0]),
    bitangent: normalize3(bitangent, [0, 0, 1]),
    mountingAxis: normalizeMountAxis(value.mountingAxis, '+Y'),
    lengthAxis: normalizeMountAxis(value.lengthAxis, '+X'),
    worldLengthDirection: finiteArray(value.worldLengthDirection)
      ? normalize3(value.worldLengthDirection, [1, 0, 0])
      : normalize3(value.tangent, [1, 0, 0]),
    standoff: Math.max(0.005, Math.min(0.35, Number(value.standoff) || 0.012)),
    mountDepth: Number.isFinite(Number(value.mountDepth)) && Number(value.mountDepth) > 0 ? Number(value.mountDepth) : 0,
    mountGap: Number.isFinite(Number(value.mountGap)) && Number(value.mountGap) >= 0 ? Number(value.mountGap) : 0.012,
    localAnchor: {
      u: Number(value.localAnchor?.u) || 0,
      v: Number(value.localAnchor?.v) || 0,
    },
  };
};
