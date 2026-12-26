const clamp = (value, min, max, fallback) => {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.min(max, Math.max(min, numeric)) : fallback;
};

export function normalizeFloorTileUvSettings(repeat = [2, 2], uvRotation = 0) {
  const source = Array.isArray(repeat) ? repeat : [2, 2];
  return {
    repeat: [
      clamp(source[0], 0.25, 64, 2),
      clamp(source[1], 0.25, 64, 2),
    ],
    uvRotation: clamp(uvRotation, -180, 180, 0),
  };
}

/**
 * Mirrors src/engine/floorTileMaterial.mjs#mapFloorTileUv.
 * Rotation occurs around the centre of normalized surface UV space, before
 * repeat is applied. Keep this identical to the live Xeokit editor preview.
 */
export function mapFloorTileUv(u, v, repeat = [2, 2], rotationDeg = 0) {
  const normalizedU = Number.isFinite(Number(u)) ? Number(u) : 0;
  const normalizedV = Number.isFinite(Number(v)) ? Number(v) : 0;
  const settings = normalizeFloorTileUvSettings(repeat, rotationDeg);
  const angle = settings.uvRotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const dx = normalizedU - 0.5;
  const dy = normalizedV - 0.5;
  const rotatedU = 0.5 + dx * cosine - dy * sine;
  const rotatedV = 0.5 + dx * sine + dy * cosine;
  return [rotatedU * settings.repeat[0], rotatedV * settings.repeat[1]];
}

export function getBoundsFromPositions(positions) {
  if (!positions || positions.length < 9 || positions.length % 3 !== 0) return null;
  const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      const value = Number(positions[i + axis]);
      if (!Number.isFinite(value)) return null;
      bounds[axis] = Math.min(bounds[axis], value);
      bounds[axis + 3] = Math.max(bounds[axis + 3], value);
    }
  }
  return bounds;
}

function chooseProjectionAxes(nx, ny, nz) {
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ay >= ax && ay >= az) return [0, 2];
  if (ax >= az) return [2, 1];
  return [0, 1];
}

/**
 * Generates per-triangle planar UVs using the IFC product's overall bounds.
 * Passing the overall IfcProduct bounds is important: WebIFC may split one
 * slab into several placed geometries, and each piece must share one seamless
 * UV frame rather than restarting the texture repeat independently.
 */
export function buildFaceProjectedSurfaceUVs(
  positions,
  indices,
  projectionBounds = null,
  repeat = [2, 2],
  uvRotation = 0,
) {
  const bounds = projectionBounds || getBoundsFromPositions(positions);
  if (!bounds || !positions || !indices || indices.length % 3 !== 0) {
    throw new TypeError('Valid positions, triangle indices and projection bounds are required');
  }
  const settings = normalizeFloorTileUvSettings(repeat, uvRotation);
  const sizes = [0, 1, 2].map((axis) => Math.max(Number(bounds[axis + 3]) - Number(bounds[axis]), 1e-5));
  const uv = new Float32Array((positions.length / 3) * 2);

  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const ia = Number(indices[triangle]);
    const ib = Number(indices[triangle + 1]);
    const ic = Number(indices[triangle + 2]);
    const a = ia * 3;
    const b = ib * 3;
    const c = ic * 3;
    const p0 = [Number(positions[a]), Number(positions[a + 1]), Number(positions[a + 2])];
    const p1 = [Number(positions[b]), Number(positions[b + 1]), Number(positions[b + 2])];
    const p2 = [Number(positions[c]), Number(positions[c + 1]), Number(positions[c + 2])];
    const e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    const e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    const nx = e1[1] * e2[2] - e1[2] * e2[1];
    const ny = e1[2] * e2[0] - e1[0] * e2[2];
    const nz = e1[0] * e2[1] - e1[1] * e2[0];
    const length = Math.hypot(nx, ny, nz);
    const [axisU, axisV] = length > 1e-12 ? chooseProjectionAxes(nx / length, ny / length, nz / length) : [0, 2];

    for (const [vertexIndex, point] of [[ia, p0], [ib, p1], [ic, p2]]) {
      const u = (point[axisU] - Number(bounds[axisU])) / sizes[axisU];
      const v = 1 - (point[axisV] - Number(bounds[axisV])) / sizes[axisV];
      const mapped = mapFloorTileUv(u, v, settings.repeat, settings.uvRotation);
      uv[vertexIndex * 2] = mapped[0];
      uv[vertexIndex * 2 + 1] = mapped[1];
    }
  }
  return uv;
}

/**
 * Base-colour factor for whole-element IFC image finishes. The active IFC
 * compiler multiplies the image by the saved RGB factor; the native editor
 * overlay must use the same value. Scoped wall-side primitives are handled by
 * their separate material path and intentionally use a neutral factor.
 */
export function getIfcTextureBaseColorFactor(rgb = [1, 1, 1]) {
  const source = Array.isArray(rgb) ? rgb : [1, 1, 1];
  return [0, 1, 2].map((axis) => {
    const value = Number(source[axis]);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
  });
}
