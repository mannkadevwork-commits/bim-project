import * as WebIFC from 'web-ifc';
import { initializeWebIFCApi } from './webIfcRuntime';

const finite = (value) => Number.isFinite(Number(value));

function unwrap(value) {
  let current = value;
  for (let index = 0; index < 8; index += 1) {
    if (!current || typeof current !== 'object') return current;
    if (Object.prototype.hasOwnProperty.call(current, 'value')) current = current.value;
    else return current;
  }
  return current;
}

function asId(value) {
  const raw = unwrap(value);
  const number = Number(raw);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function asArray(value) {
  const raw = unwrap(value);
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw.size === 'function' && typeof raw.get === 'function') {
    return Array.from({ length: raw.size() }, (_, index) => raw.get(index));
  }
  if (raw && typeof raw.length === 'number') return Array.from(raw);
  return [];
}

function lineText(line, field) {
  const value = unwrap(line?.[field]);
  return typeof value === 'string' ? value.trim() : '';
}

function direction(api, modelId, expressId, fallback) {
  if (!expressId) return fallback;
  const line = api.GetLine(modelId, expressId);
  const values = asArray(line?.DirectionRatios).map(Number);
  const candidate = [values[0], values[1], values[2] ?? 0];
  const length = Math.hypot(...candidate);
  return length > 1e-9 ? candidate.map((value) => value / length) : fallback;
}

function axisFrame(api, modelId, axisId) {
  if (!axisId) return null;
  const axis = api.GetLine(modelId, axisId);
  const locationId = asId(axis?.Location);
  if (!locationId) return null;
  const location = api.GetLine(modelId, locationId);
  const coordinates = asArray(location?.Coordinates).map(Number);
  const origin = [coordinates[0] || 0, coordinates[1] || 0, coordinates[2] || 0];
  const z = direction(api, modelId, asId(axis?.Axis), [0, 0, 1]);
  const ref = direction(api, modelId, asId(axis?.RefDirection), [1, 0, 0]);
  const dot = ref[0] * z[0] + ref[1] * z[1] + ref[2] * z[2];
  const x0 = [ref[0] - dot * z[0], ref[1] - dot * z[1], ref[2] - dot * z[2]];
  const xLen = Math.hypot(...x0) || 1;
  const x = x0.map((value) => value / xLen);
  const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return { origin, x, y, z };
}

function compose(parent, local) {
  const transform = (v) => [
    parent.x[0] * v[0] + parent.y[0] * v[1] + parent.z[0] * v[2],
    parent.x[1] * v[0] + parent.y[1] * v[1] + parent.z[1] * v[2],
    parent.x[2] * v[0] + parent.y[2] * v[1] + parent.z[2] * v[2],
  ];
  const shifted = transform(local.origin);
  return {
    origin: parent.origin.map((value, index) => value + shifted[index]),
    x: transform(local.x),
    y: transform(local.y),
    z: transform(local.z),
  };
}

function worldPlacement(api, modelId, placementId, depth = 0) {
  if (!placementId || depth > 32) return null;
  const placement = api.GetLine(modelId, placementId);
  const relativeId = asId(placement?.RelativePlacement);
  if (!relativeId) return null;
  const local = axisFrame(api, modelId, relativeId);
  if (!local) return null;
  const parentId = asId(placement?.PlacementRelTo);
  const parent = parentId ? worldPlacement(api, modelId, parentId, depth + 1) : null;
  return parent ? compose(parent, local) : local;
}

function convexHull(points) {
  const sorted = [...new Map(points
    .filter((point) => finite(point.x) && finite(point.y))
    .map((point) => [`${Number(point.x).toFixed(5)}:${Number(point.y).toFixed(5)}`, point]))
    .values()]
    .sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length <= 2) return sorted;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 1e-9) lower.pop();
    lower.push(point);
  }
  const upper = [];
  for (let index = sorted.length - 1; index >= 0; index -= 1) {
    const point = sorted[index];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 1e-9) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function applyMatrix(x, y, z, matrix) {
  if (matrix.length < 16) return { x, y, z };
  return {
    x: x * matrix[0] + y * matrix[4] + z * matrix[8] + matrix[12],
    y: x * matrix[1] + y * matrix[5] + z * matrix[9] + matrix[13],
    z: x * matrix[2] + y * matrix[6] + z * matrix[10] + matrix[14],
  };
}

function idsWithType(api, modelId, type) {
  if (!Number.isFinite(type)) return [];
  return Array.from(api.GetLineIDsWithType(modelId, type) || []).map(Number);
}

/**
 * Extracts IFC wall/slab footprints for the upload preview and the editable 2D
 * workspace. Geometry is projected into the same unshifted world X/Z frame as
 * the Xeokit IFC loader; room regions remain a separate detection/authoring layer.
 */
async function extractIfcFloorPlanPreview(file) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new TypeError('An IFC File or Blob is required.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let sourceSha256 = null;
  try {
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      sourceSha256 = Array.from(new Uint8Array(digest)).map((value) => value.toString(16).padStart(2, '0')).join('');
    }
  } catch { /* plan extraction still works without Web Crypto */ }
  const api = new WebIFC.IfcAPI();
  await initializeWebIFCApi(api);
  // Match the main Xeokit IFC loader: keep source world coordinates intact.
  const modelId = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });

  try {
    const wallTypes = [WebIFC.IFCWALL, WebIFC.IFCWALLSTANDARDCASE, WebIFC.IFCWALLELEMENTEDCASE, WebIFC.IFCCURTAINWALL].filter(Number.isFinite);
    const slabTypes = [WebIFC.IFCSLAB, WebIFC.IFCBASESLAB].filter(Number.isFinite);
    const wallIds = new Set(wallTypes.flatMap((type) => idsWithType(api, modelId, type)));
    const slabIds = new Set(slabTypes.flatMap((type) => idsWithType(api, modelId, type)));
    const spaces = idsWithType(api, modelId, WebIFC.IFCSPACE).map((expressId) => {
      const line = api.GetLine(modelId, expressId);
      const placement = worldPlacement(api, modelId, asId(line?.ObjectPlacement));
      if (!placement) return null;
      // Space labels are only a preview aid. Wall/slab footprints below use
      // the same [x, y, z] world frame as RoomDetector and Xeokit.
      return {
        id: String(unwrap(line?.GlobalId) || expressId),
        name: lineText(line, 'LongName') || lineText(line, 'Name') || `Space ${expressId}`,
        x: placement.origin[0],
        y: -placement.origin[1],
      };
    }).filter(Boolean);

    const wallPoints = new Map();
    const slabPoints = new Map();
    const targetIds = new Set([...wallIds, ...slabIds]);
    api.StreamAllMeshes(modelId, (flatMesh) => {
      const expressId = Number(flatMesh?.expressID);
      if (!targetIds.has(expressId)) return;
      const bucket = wallIds.has(expressId) ? wallPoints : slabPoints;
      const current = bucket.get(expressId) || {
        points: new Map(),
        vertices: [],
        indices: [],
        minElevationY: Number.POSITIVE_INFINITY,
        maxElevationY: Number.NEGATIVE_INFINITY,
      };
      const geometries = flatMesh.geometries;
      for (let index = 0; index < geometries.size(); index += 1) {
        const placed = geometries.get(index);
        const geometry = api.GetGeometry(modelId, placed.geometryExpressID);
        try {
          const vertices = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
          const matrix = Array.from(placed.flatTransformation || []);
          const firstVertex = current.vertices.length / 3;
          const vertexCount = Math.floor(vertices.length / 6);
          for (let vertex = 0; vertex < vertices.length; vertex += 6) {
            const point = applyMatrix(vertices[vertex], vertices[vertex + 1], vertices[vertex + 2], matrix);
            if (Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)) {
              const pointKey = `${point.x.toFixed(5)}:${point.z.toFixed(5)}`;
              if (!current.points.has(pointKey)) current.points.set(pointKey, { x: point.x, y: point.z });
              current.vertices.push(point.x, point.y, point.z);
              current.minElevationY = Math.min(current.minElevationY, point.y);
              current.maxElevationY = Math.max(current.maxElevationY, point.y);
            } else {
              current.vertices.push(0, 0, 0);
            }
          }

          let sourceIndices = [];
          try {
            const indexData = geometry.GetIndexData?.();
            const indexSize = geometry.GetIndexDataSize?.();
            if (indexData && indexSize > 0) sourceIndices = Array.from(api.GetIndexArray(indexData, indexSize));
          } catch { /* some IFC geometry is emitted as non-indexed triangles */ }
          if (sourceIndices.length >= 3) {
            for (const sourceIndex of sourceIndices) current.indices.push(firstVertex + Number(sourceIndex));
          } else {
            for (let vertex = 0; vertex < vertexCount; vertex += 1) current.indices.push(firstVertex + vertex);
          }
        } finally {
          geometry?.delete?.();
        }
      }
      bucket.set(expressId, current);
    });

    const makeFootprints = (bucket) => Array.from(bucket.entries()).map(([expressId, geometryPoints]) => {
      const points = Array.from(geometryPoints.points.values());
      if (points.length < 3) return null;
      const polygon2d = convexHull(points);
      if (polygon2d.length < 3) return null;
      const line = api.GetLine(modelId, expressId);
      const minElevationY = geometryPoints.minElevationY;
      const maxElevationY = geometryPoints.maxElevationY;
      const polygon = polygon2d.map((point) => ({ x: point.x, z: point.y }));
      return {
        expressId,
        globalId: String(unwrap(line?.GlobalId) || ''),
        name: lineText(line, 'Name') || '',
        ifcType: (() => {
          try { return String(api.GetNameFromTypeCode(api.GetLineType(modelId, expressId)) || '').toUpperCase(); }
          catch { return ''; }
        })(),
        polygon,
        minElevationY,
        maxElevationY,
        // Backwards-compatible aliases used by the level selector utility.
        minY: minElevationY,
        maxY: maxElevationY,
      };
    }).filter(Boolean);

    const wallFootprints = makeFootprints(wallPoints);
    const slabFootprints = makeFootprints(slabPoints);
    const makeMeshRecords = (bucket) => Array.from(bucket.entries()).map(([expressId, geometryData]) => {
      if (!geometryData.vertices.length || !geometryData.indices.length) return null;
      const line = api.GetLine(modelId, expressId);
      let ifcType = '';
      try { ifcType = String(api.GetNameFromTypeCode(api.GetLineType(modelId, expressId)) || '').toUpperCase(); } catch { /* optional metadata */ }
      return {
        expressId,
        globalId: String(unwrap(line?.GlobalId) || ''),
        name: lineText(line, 'Name') || '',
        ifcType,
        vertices: new Float32Array(geometryData.vertices),
        indices: new Uint32Array(geometryData.indices),
        minY: geometryData.minElevationY,
        maxY: geometryData.maxElevationY,
      };
    }).filter(Boolean);
    const wallMeshes = makeMeshRecords(wallPoints);
    const slabMeshes = makeMeshRecords(slabPoints);
    // Keep the existing upload-preview payload stable while exposing the
    // elevation-aware world-space polygons to the editable sketch workspace.
    const wallPolygons = wallFootprints.map((item) => item.polygon.map((point) => ({ x: point.x, y: point.z })));
    const slabPolygons = slabFootprints.map((item) => item.polygon.map((point) => ({ x: point.x, y: point.z })));
    const allWallPoints = wallPolygons.flat();
    const allSlabPoints = slabPolygons.flat();
    const domainPoints = allWallPoints.length ? allWallPoints : allSlabPoints;
    if (domainPoints.length < 3) {
      throw new Error('This IFC did not expose enough wall or slab geometry to build a floor-plan preview. You can still inspect it in the 3D viewer.');
    }

    const xs = domainPoints.map((point) => point.x);
    const ys = domainPoints.map((point) => point.y);
    const bounds = {
      minX: Math.min(...xs), maxX: Math.max(...xs),
      minY: Math.min(...ys), maxY: Math.max(...ys),
    };
    const width = bounds.maxX - bounds.minX;
    const height = bounds.maxY - bounds.minY;
    if (width < 0.1 || height < 0.1) {
      throw new Error('The IFC geometry does not form a horizontal floor-plan extent in the expected X/Z viewer plane.');
    }
    return {
      source: 'web-ifc-world-geometry',
      coordinateSystem: 'hci-y-up-xz-horizontal',
      sourceSha256,
      bounds,
      wallPolygons,
      slabPolygons,
      wallFootprints,
      slabFootprints,
      wallMeshes,
      slabMeshes,
      spaces,
      wallCount: wallFootprints.length,
      spaceCount: spaces.length,
      size: { width, height },
    };
  } finally {
    try { api.CloseModel(modelId); } catch { /* best effort */ }
  }
}

// The upload review and 2D sketch editor share the same File object. Cache the
// expensive WebIFC parse in-memory so opening the editor does not parse the
// IFC a second time during the same project session.
const previewCache = new WeakMap();

export function buildIfcFloorPlanPreview(file) {
  if (!file || (typeof file !== 'object' && typeof file !== 'function')) {
    return Promise.reject(new TypeError('An IFC File or Blob is required.'));
  }
  const cached = previewCache.get(file);
  if (cached) return cached;

  const pending = extractIfcFloorPlanPreview(file);
  previewCache.set(file, pending);
  pending.catch(() => {
    if (previewCache.get(file) === pending) previewCache.delete(file);
  });
  return pending;
}


// Reuse a canonical server-side IFC revision across the main 2D editor and the
// compact Floor Map. The ETag/Last-Modified token prevents stale browser-upload
// files from replacing the calibrated project IFC in either view.
const canonicalPreviewCache = new Map();

function assertExpectedIfcRevision(plan, expectedSourceSha256) {
  const expected = String(expectedSourceSha256 || '').replace(/^sha256:/i, '').trim().toLowerCase();
  const actual = String(plan?.sourceSha256 || '').trim().toLowerCase();
  if (expected && actual && expected !== actual) {
    throw new Error('The floor map and room analysis refer to different IFC revisions. Refresh room analysis and reopen the floor map.');
  }
  return plan;
}

export async function loadCanonicalIfcFloorPlanPreview({
  jobId,
  apiBaseUrl,
  expectedSourceSha256 = null,
  signal,
} = {}) {
  if (!jobId) throw new TypeError('A project jobId is required to load the canonical IFC floor plan.');
  const baseUrl = String(apiBaseUrl || '').replace(/\/$/, '');
  const url = `${baseUrl}/jobs/${encodeURIComponent(jobId)}/input.ifc?v=${Date.now()}`;
  const response = await fetch(url, { cache: 'no-store', signal });
  if (!response.ok) {
    throw new Error(`Could not load the current project IFC (${response.status}). The floor map will not show reconstructed room geometry as a fallback.`);
  }

  const revisionToken = response.headers.get('etag') || response.headers.get('last-modified');
  const expectedHash = String(expectedSourceSha256 || '').replace(/^sha256:/i, '').trim().toLowerCase();
  const cacheKey = revisionToken ? `${jobId}:${revisionToken}:${expectedHash}` : null;
  if (cacheKey && canonicalPreviewCache.has(cacheKey)) {
    try { await response.body?.cancel(); } catch { /* response is no longer needed */ }
    return assertExpectedIfcRevision(await canonicalPreviewCache.get(cacheKey), expectedSourceSha256);
  }

  const blob = await response.blob();
  if (signal?.aborted) throw new DOMException('The IFC floor plan request was aborted.', 'AbortError');
  const sourceFile = new File([blob], 'input.ifc', { type: 'application/octet-stream' });
  const pending = buildIfcFloorPlanPreview(sourceFile).then((plan) => assertExpectedIfcRevision(plan, expectedSourceSha256));
  if (cacheKey) {
    canonicalPreviewCache.set(cacheKey, pending);
    while (canonicalPreviewCache.size > 4) {
      canonicalPreviewCache.delete(canonicalPreviewCache.keys().next().value);
    }
    pending.catch(() => {
      if (canonicalPreviewCache.get(cacheKey) === pending) canonicalPreviewCache.delete(cacheKey);
    });
  }
  return pending;
}
