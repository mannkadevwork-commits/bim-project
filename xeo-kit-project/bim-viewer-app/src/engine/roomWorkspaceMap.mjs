const finite = (value, fallback = NaN) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

export const getRoomMapPoints = (rooms = []) => (Array.isArray(rooms) ? rooms : [])
  .flatMap((room) => [
    ...(Array.isArray(room?.boundary?.outer) ? room.boundary.outer : []),
    ...(Array.isArray(room?.boundary?.holes) ? room.boundary.holes.flat() : []),
  ])
  .map((point) => ({ x: finite(point?.x), z: finite(point?.z) }))
  .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));

/** Creates a stable X/Z to SVG transform for a floor map. */
export const createRoomMapTransform = (rooms, width = 280, height = 176, padding = 18, extraPoints = [], worldPaddingFactor = 0.17) => {
  const points = [
    ...getRoomMapPoints(rooms),
    ...(Array.isArray(extraPoints) ? extraPoints : [])
      .map((point) => ({ x: finite(point?.x), z: finite(point?.z) }))
      .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z)),
  ];
  if (points.length < 3) return null;

  let minX = Math.min(...points.map((point) => point.x));
  let maxX = Math.max(...points.map((point) => point.x));
  let minZ = Math.min(...points.map((point) => point.z));
  let maxZ = Math.max(...points.map((point) => point.z));
  const spanX = Math.max(maxX - minX, 0.5);
  const spanZ = Math.max(maxZ - minZ, 0.5);
  const worldPadding = Math.max(0.65, Math.max(spanX, spanZ) * Math.max(0.05, Number(worldPaddingFactor) || 0.17));
  minX -= worldPadding;
  maxX += worldPadding;
  minZ -= worldPadding;
  maxZ += worldPadding;

  const innerWidth = Math.max(20, width - padding * 2);
  const innerHeight = Math.max(20, height - padding * 2);
  const scale = Math.min(innerWidth / (maxX - minX), innerHeight / (maxZ - minZ));
  const drawnWidth = (maxX - minX) * scale;
  const drawnHeight = (maxZ - minZ) * scale;
  const offsetX = (width - drawnWidth) / 2;
  const offsetY = (height - drawnHeight) / 2;

  return {
    width,
    height,
    minX,
    maxX,
    minZ,
    maxZ,
    scale,
    offsetX,
    offsetY,
    project(point) {
      const x = finite(point?.x);
      const z = finite(point?.z);
      if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
      return {
        x: offsetX + (x - minX) * scale,
        y: height - (offsetY + (z - minZ) * scale),
      };
    },
    unproject(point) {
      const x = finite(point?.x);
      const y = finite(point?.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return {
        x: Math.max(minX, Math.min(maxX, minX + (x - offsetX) / scale)),
        z: Math.max(minZ, Math.min(maxZ, minZ + ((height - y) - offsetY) / scale)),
      };
    },
  };
};

export const getCameraMapDirection = (cameraPose) => {
  const eye = cameraPose?.eye;
  const look = cameraPose?.look;
  if (!Array.isArray(eye) || !Array.isArray(look) || eye.length < 3 || look.length < 3) return null;
  const dx = finite(look[0]) - finite(eye[0]);
  const dz = finite(look[2]) - finite(eye[2]);
  const length = Math.hypot(dx, dz);
  if (!Number.isFinite(length) || length < 1e-5) return null;
  return { x: dx / length, z: dz / length, length };
};

export const getCameraFrustumMapPoints = (cameraPose, mapTransform, maxLength = 3.5, halfAngle = Math.PI / 7) => {
  const eye = cameraPose?.eye;
  const direction = getCameraMapDirection(cameraPose);
  if (!Array.isArray(eye) || !direction || !mapTransform) return null;
  const length = Math.max(0.8, Math.min(maxLength, direction.length * 0.72));
  const leftAngle = Math.atan2(direction.z, direction.x) + halfAngle;
  const rightAngle = Math.atan2(direction.z, direction.x) - halfAngle;
  const worldPoints = [
    { x: finite(eye[0]), z: finite(eye[2]) },
    { x: finite(eye[0]) + Math.cos(leftAngle) * length, z: finite(eye[2]) + Math.sin(leftAngle) * length },
    { x: finite(eye[0]) + Math.cos(rightAngle) * length, z: finite(eye[2]) + Math.sin(rightAngle) * length },
  ];
  return worldPoints.map((point) => mapTransform.project(point));
};

export const getCameraMapHeadingDegrees = (cameraPose) => {
  const direction = getCameraMapDirection(cameraPose);
  if (!direction) return 0;
  // SVG Y grows downwards, while world Z grows forwards on the floor plane.
  const degrees = (Math.atan2(-direction.z, direction.x) * 180) / Math.PI;
  return Math.abs(degrees) < 1e-10 ? 0 : degrees;
};
