const finite = (value) => Number.isFinite(Number(value));

const pointDistance2 = (a, b) => ((a.x - b.x) ** 2) + ((a.z - b.z) ** 2);

function pointKey(point, tolerance) {
  const scale = 1 / tolerance;
  return `${Math.round(point.x * scale)}:${Math.round(point.z * scale)}`;
}

function uniqueIntersectionPoints(points, tolerance) {
  const result = [];
  const tolerance2 = tolerance * tolerance;
  for (const point of points) {
    if (!result.some((candidate) => pointDistance2(candidate, point) <= tolerance2)) result.push(point);
  }
  return result;
}

function trianglePlaneIntersection(a, b, c, planeY, epsilon) {
  const vertices = [a, b, c];
  const distances = vertices.map((point) => point.y - planeY);
  // A triangle lying entirely on the slicing plane is a coplanar surface, not
  // a boundary line. Adjacent non-coplanar triangles produce its perimeter.
  if (distances.every((distance) => Math.abs(distance) <= epsilon)) return [];

  const intersections = [];
  for (const [startIndex, endIndex] of [[0, 1], [1, 2], [2, 0]]) {
    const start = vertices[startIndex];
    const end = vertices[endIndex];
    const startDistance = distances[startIndex];
    const endDistance = distances[endIndex];
    const startOnPlane = Math.abs(startDistance) <= epsilon;
    const endOnPlane = Math.abs(endDistance) <= epsilon;

    if (startOnPlane && endOnPlane) {
      intersections.push({ x: start.x, z: start.z }, { x: end.x, z: end.z });
    } else if (startOnPlane) {
      intersections.push({ x: start.x, z: start.z });
    } else if (endOnPlane) {
      intersections.push({ x: end.x, z: end.z });
    } else if ((startDistance < 0 && endDistance > 0) || (startDistance > 0 && endDistance < 0)) {
      const ratio = startDistance / (startDistance - endDistance);
      intersections.push({
        x: start.x + ((end.x - start.x) * ratio),
        z: start.z + ((end.z - start.z) * ratio),
      });
    }
  }

  return uniqueIntersectionPoints(intersections, epsilon * 4);
}


function simplifySectionPath(path, tolerance) {
  const points = [...(path?.points || [])];
  const closed = Boolean(path?.closed);
  if (closed && points.length > 2 && pointDistance2(points[0], points[points.length - 1]) <= tolerance * tolerance) points.pop();
  let changed = true;
  while (changed && points.length > (closed ? 3 : 2)) {
    changed = false;
    for (let index = 0; index < points.length; index += 1) {
      if (!closed && (index === 0 || index === points.length - 1)) continue;
      const previous = points[(index - 1 + points.length) % points.length];
      const current = points[index];
      const next = points[(index + 1) % points.length];
      const dx = next.x - previous.x;
      const dz = next.z - previous.z;
      const length = Math.hypot(dx, dz);
      if (length <= tolerance) continue;
      const perpendicularDistance = Math.abs((dx * (current.z - previous.z)) - (dz * (current.x - previous.x))) / length;
      const projection = (((current.x - previous.x) * dx) + ((current.z - previous.z) * dz)) / (length * length);
      if (perpendicularDistance <= tolerance && projection >= -0.001 && projection <= 1.001) {
        points.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  return { points, closed };
}

function stitchSegments(segments, tolerance) {
  const nodes = new Map();
  const edges = [];
  const edgeKeys = new Set();
  const getNode = (point) => {
    const key = pointKey(point, tolerance);
    if (!nodes.has(key)) nodes.set(key, { key, point: { x: point.x, z: point.z }, edges: [] });
    return nodes.get(key);
  };

  for (const segment of segments) {
    const a = getNode(segment.a);
    const b = getNode(segment.b);
    if (a.key === b.key || pointDistance2(a.point, b.point) <= tolerance * tolerance) continue;
    const edgeKey = a.key < b.key ? `${a.key}|${b.key}` : `${b.key}|${a.key}`;
    if (edgeKeys.has(edgeKey)) continue;
    edgeKeys.add(edgeKey);
    const edge = { a: a.key, b: b.key };
    const edgeIndex = edges.push(edge) - 1;
    a.edges.push(edgeIndex);
    b.edges.push(edgeIndex);
  }

  const visited = new Set();
  const paths = [];
  const trace = (startKey, firstEdgeIndex) => {
    const keys = [startKey];
    let currentKey = startKey;
    let edgeIndex = firstEdgeIndex;
    let closed = false;
    let guard = 0;
    while (edgeIndex !== undefined && !visited.has(edgeIndex) && guard <= edges.length + 1) {
      guard += 1;
      visited.add(edgeIndex);
      const edge = edges[edgeIndex];
      const nextKey = edge.a === currentKey ? edge.b : edge.a;
      keys.push(nextKey);
      if (nextKey === startKey) {
        closed = true;
        break;
      }
      const nextNode = nodes.get(nextKey);
      const nextEdge = nextNode?.edges.find((candidate) => !visited.has(candidate));
      if (nextEdge === undefined) break;
      currentKey = nextKey;
      edgeIndex = nextEdge;
    }
    if (keys.length >= 2) {
      const points = keys.map((key) => nodes.get(key)?.point).filter(Boolean);
      paths.push(simplifySectionPath({ points, closed }, Math.max(1e-6, tolerance * 0.25)));
    }
  };

  // Start open chains and branch chains first; then trace remaining closed loops.
  for (const node of nodes.values()) {
    if (node.edges.length === 2) continue;
    for (const edgeIndex of node.edges) {
      if (!visited.has(edgeIndex)) trace(node.key, edgeIndex);
    }
  }
  for (const node of nodes.values()) {
    for (const edgeIndex of node.edges) {
      if (!visited.has(edgeIndex)) trace(node.key, edgeIndex);
    }
  }

  const stitchedSegments = edges.map((edge) => ({
    a: nodes.get(edge.a).point,
    b: nodes.get(edge.b).point,
  }));
  return { paths, segments: stitchedSegments };
}

/**
 * Intersects a world-space, indexed triangle mesh with a horizontal Y plane.
 * The output preserves actual mesh section edges; it does not use a convex hull.
 * Vertices are packed as XYZ triples and indices address those triples.
 */
export function sectionIfcMeshAtY(mesh, planeY, { tolerance = 0.001, epsilon = 1e-6 } = {}) {
  if (!mesh || !finite(planeY)) return { paths: [], segments: [] };
  const vertices = mesh.vertices;
  const indices = mesh.indices;
  if (!vertices || vertices.length < 9) return { paths: [], segments: [] };

  const vertexCount = Math.floor(vertices.length / 3);
  const triangleIndices = indices && indices.length >= 3
    ? indices
    : Array.from({ length: vertexCount }, (_, index) => index);
  const rawSegments = [];

  for (let index = 0; index + 2 < triangleIndices.length; index += 3) {
    const ia = Number(triangleIndices[index]);
    const ib = Number(triangleIndices[index + 1]);
    const ic = Number(triangleIndices[index + 2]);
    if ([ia, ib, ic].some((vertexIndex) => !Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= vertexCount)) continue;

    const a = { x: Number(vertices[ia * 3]), y: Number(vertices[(ia * 3) + 1]), z: Number(vertices[(ia * 3) + 2]) };
    const b = { x: Number(vertices[ib * 3]), y: Number(vertices[(ib * 3) + 1]), z: Number(vertices[(ib * 3) + 2]) };
    const c = { x: Number(vertices[ic * 3]), y: Number(vertices[(ic * 3) + 1]), z: Number(vertices[(ic * 3) + 2]) };
    if (![a, b, c].every((point) => finite(point.x) && finite(point.y) && finite(point.z))) continue;
    const intersection = trianglePlaneIntersection(a, b, c, Number(planeY), epsilon);
    if (intersection.length < 2) continue;

    // Degenerate/coplanar edge cases can leave more than two unique points.
    // Use the farthest pair, which is the actual segment through this triangle.
    let farthest = null;
    let farthestDistance = -1;
    for (let first = 0; first < intersection.length; first += 1) {
      for (let second = first + 1; second < intersection.length; second += 1) {
        const distance = pointDistance2(intersection[first], intersection[second]);
        if (distance > farthestDistance) {
          farthestDistance = distance;
          farthest = [intersection[first], intersection[second]];
        }
      }
    }
    if (farthest && farthestDistance > tolerance * tolerance) rawSegments.push({ a: farthest[0], b: farthest[1] });
  }

  return stitchSegments(rawSegments, tolerance);
}

export function sectionIfcMeshesAtY(meshes = [], planeY, options = {}) {
  const sections = [];
  const segments = [];
  for (const mesh of Array.isArray(meshes) ? meshes : []) {
    const minY = Number(mesh.minY ?? mesh.minElevationY);
    const maxY = Number(mesh.maxY ?? mesh.maxElevationY);
    if (finite(minY) && finite(maxY) && (Number(planeY) < minY - 0.01 || Number(planeY) > maxY + 0.01)) continue;
    const section = sectionIfcMeshAtY(mesh, planeY, options);
    if (!section.paths.length) continue;
    sections.push({
      expressId: mesh.expressId,
      globalId: mesh.globalId || '',
      name: mesh.name || '',
      ifcType: mesh.ifcType || '',
      paths: section.paths,
      segments: section.segments,
    });
    for (const segment of section.segments) {
      segments.push({ ...segment, expressId: mesh.expressId, globalId: mesh.globalId || '' });
    }
  }
  return { sections, segments };
}

export function toIfcSectionPath(paths = []) {
  return (Array.isArray(paths) ? paths : []).map((path) => {
    const points = Array.isArray(path?.points) ? path.points : [];
    if (points.length < 2) return '';
    const commands = points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${formatIfcPathNumber(point.x)} ${formatIfcPathNumber(point.z)}`).join(' ');
    return path.closed ? `${commands} Z` : commands;
  }).filter(Boolean).join(' ');
}


// SVG path number tokens must not be emitted in scientific notation. The
// floor-map transformer parses whitespace-separated decimal coordinate pairs;
// exponent strings such as `-2.1e-8` break that parser and can concatenate into
// invalid SVG commands. Six decimal places are well below visible plan precision.
export function formatIfcPathNumber(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '0';
  if (Math.abs(numeric) < 0.0000005) return '0';
  return String(Number(numeric.toFixed(6)));
}
