const finite = (value, fallback = NaN) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const normalizePoint = (point) => ({
  x: finite(point?.x),
  z: finite(point?.z),
});

const signedArea = (ring) => ring.reduce((area, point, index) => {
  const next = ring[(index + 1) % ring.length];
  return area + point.x * next.z - next.x * point.z;
}, 0) / 2;

/** Resolve stable world bounds and wall segments for the lightweight room preview. */
export const buildRoomMiniPreviewGeometry = (room, previewCameraPosition = null) => {
  const outer = Array.isArray(room?.boundary?.outer)
    ? room.boundary.outer.map(normalizePoint).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z))
    : [];
  if (outer.length < 3) return null;

  const minX = Math.min(...outer.map((point) => point.x));
  const maxX = Math.max(...outer.map((point) => point.x));
  const minZ = Math.min(...outer.map((point) => point.z));
  const maxZ = Math.max(...outer.map((point) => point.z));
  const spanX = Math.max(maxX - minX, 0.25);
  const spanZ = Math.max(maxZ - minZ, 0.25);
  const span = Math.max(spanX, spanZ, 0.5);
  const center = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
  const floorY = finite(room?.floorY, 0);
  const requestedCeilingY = finite(room?.recommendedCeilingY, floorY + 2.8);
  const height = requestedCeilingY - floorY;
  const wallHeight = height >= 1.8 && height <= 6.5 ? height : 2.8;
  const camera = previewCameraPosition && Number.isFinite(finite(previewCameraPosition.x)) && Number.isFinite(finite(previewCameraPosition.z))
    ? normalizePoint(previewCameraPosition)
    : { x: center.x + span * 1.2, z: center.z + span * 1.35 };
  const isCounterClockwise = signedArea(outer) >= 0;

  const walls = outer.map((a, index) => {
    const b = outer[(index + 1) % outer.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const midpoint = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    // For a counter-clockwise X/Z ring the right-hand normal points outward.
    const outward = isCounterClockwise
      ? { x: dz / Math.max(length, 1e-8), z: -dx / Math.max(length, 1e-8) }
      : { x: -dz / Math.max(length, 1e-8), z: dx / Math.max(length, 1e-8) };
    const toCamera = { x: camera.x - midpoint.x, z: camera.z - midpoint.z };
    const toCameraLength = Math.max(Math.hypot(toCamera.x, toCamera.z), 1e-8);
    const facingCamera = (outward.x * toCamera.x + outward.z * toCamera.z) / toCameraLength > 0.16;
    return {
      id: `wall-${index}`,
      a,
      b,
      midpoint,
      dx,
      dz,
      length,
      angle: -Math.atan2(dz, dx),
      hidden: facingCamera,
    };
  }).filter((wall) => wall.length > 0.08);

  // Always leave a minimum of two walls visible for spatial orientation.
  const visibleCount = walls.filter((wall) => !wall.hidden).length;
  if (visibleCount < Math.min(2, walls.length)) {
    walls
      .slice()
      .sort((left, right) => {
        const distanceLeft = Math.hypot(camera.x - left.midpoint.x, camera.z - left.midpoint.z);
        const distanceRight = Math.hypot(camera.x - right.midpoint.x, camera.z - right.midpoint.z);
        return distanceRight - distanceLeft;
      })
      .slice(0, Math.min(2, walls.length))
      .forEach((wall) => { wall.hidden = false; });
  }

  return {
    outer,
    bounds: { minX, maxX, minZ, maxZ },
    center,
    floorY,
    wallHeight,
    span,
    walls,
  };
};
