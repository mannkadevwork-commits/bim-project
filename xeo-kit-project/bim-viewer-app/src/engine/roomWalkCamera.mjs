import { getRoomFloorCenter } from './roomCameraCenter.mjs';

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
const finite = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;

export const ROOM_WALK_CAMERA_CORNERS = Object.freeze(['front-right', 'front-left', 'back-left', 'back-right']);

export const DEFAULT_ROOM_WALK_CAMERA_SETTINGS = Object.freeze({
  heightCm: 220,
  pitchDegrees: 30,
  fov: 75,
  viewPreset: 'front-right',
  movementSpeed: 100,
});

const CORNER_DIRECTIONS = Object.freeze({
  'front-right': [1, 1],
  'front-left': [-1, 1],
  'back-left': [-1, -1],
  'back-right': [1, -1],
  front: [0, 1],
  back: [0, -1],
  left: [-1, 0],
  right: [1, 0],
});

const normalizeDirection = (direction) => {
  const x = Number(direction?.[0]);
  const z = Number(direction?.[1]);
  const length = Math.hypot(x, z);
  return Number.isFinite(length) && length > 1e-8 ? [x / length, z / length] : null;
};

const pointInRing = (point, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (((a.z > point.z) !== (b.z > point.z))
      && point.x < ((b.x - a.x) * (point.z - a.z)) / ((b.z - a.z) || Number.EPSILON) + a.x) inside = !inside;
  }
  return inside;
};

const pointInRoom = (point, outer, holes) => pointInRing(point, outer)
  && !holes.some((hole) => pointInRing(point, hole));

const distanceToSegment = (point, a, b) => {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared <= 1e-12) return Math.hypot(point.x - a.x, point.z - a.z);
  const t = clamp(((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSquared, 0, 1);
  return Math.hypot(point.x - a.x - dx * t, point.z - a.z - dz * t);
};

const pointClearance = (point, rings) => {
  let clearance = Infinity;
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 1) {
      clearance = Math.min(clearance, distanceToSegment(point, ring[index], ring[(index + 1) % ring.length]));
    }
  }
  return clearance;
};

const rayDistanceToRing = (origin, direction, ring) => {
  let nearest = Infinity;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const sx = b.x - a.x;
    const sz = b.z - a.z;
    const denominator = direction[0] * sz - direction[1] * sx;
    if (Math.abs(denominator) < 1e-10) continue;
    const ax = a.x - origin.x;
    const az = a.z - origin.z;
    const t = (ax * sz - az * sx) / denominator;
    const u = (ax * direction[1] - az * direction[0]) / denominator;
    if (t > 0.04 && u >= -1e-8 && u <= 1 + 1e-8) nearest = Math.min(nearest, t);
  }
  return nearest;
};

export const normalizeRoomWalkCameraSettings = (source = {}) => ({
  heightCm: Math.round(clamp(finite(source.heightCm, DEFAULT_ROOM_WALK_CAMERA_SETTINGS.heightCm), 130, 250)),
  pitchDegrees: Math.round(clamp(finite(source.pitchDegrees, DEFAULT_ROOM_WALK_CAMERA_SETTINGS.pitchDegrees), 10, 55)),
  fov: Math.round(clamp(finite(source.fov, DEFAULT_ROOM_WALK_CAMERA_SETTINGS.fov), 45, 90)),
  viewPreset: Object.prototype.hasOwnProperty.call(CORNER_DIRECTIONS, source.viewPreset)
    ? source.viewPreset
    : DEFAULT_ROOM_WALK_CAMERA_SETTINGS.viewPreset,
  movementSpeed: Math.round(clamp(finite(source.movementSpeed, DEFAULT_ROOM_WALK_CAMERA_SETTINGS.movementSpeed), 50, 150)),
});

export const getRoomWalkLook = (eye, direction, clearance, pitchDegrees = 30) => {
  const values = Array.isArray(eye) ? eye.slice(0, 3).map(Number) : [];
  const dx = Number(direction?.[0]);
  const dz = Number(direction?.[1]);
  if (values.length !== 3 || !values.every(Number.isFinite) || !Number.isFinite(dx) || !Number.isFinite(dz)) return null;
  const directionLength = Math.hypot(dx, dz);
  if (directionLength < 1e-6) return null;
  const horizontalDistance = clamp(Math.max(0.25, finite(clearance, 1.2) * 0.72), 0.25, 4.5);
  const pitch = clamp(finite(pitchDegrees, 30), -10, 55) * Math.PI / 180;
  return [
    values[0] + (dx / directionLength) * horizontalDistance,
    values[1] - Math.tan(pitch) * horizontalDistance,
    values[2] + (dz / directionLength) * horizontalDistance,
  ];
};

export const getRoomWalkCameraPose = (room, sourceSettings = {}) => {
  if (!room?.id) return null;
  const settings = normalizeRoomWalkCameraSettings(sourceSettings);
  const center = getRoomFloorCenter(room);
  const outer = (Array.isArray(room?.boundary?.outer) ? room.boundary.outer : [])
    .map((point) => ({ x: finite(point?.x, NaN), z: finite(point?.z, NaN) }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));
  const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
    .map((ring) => ring.map((point) => ({ x: finite(point?.x, NaN), z: finite(point?.z, NaN) })).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z)))
    .filter((ring) => ring.length >= 3);
  if (!center || outer.length < 3) return null;

  const direction = normalizeDirection(CORNER_DIRECTIONS[settings.viewPreset] || CORNER_DIRECTIONS['front-right']);
  if (!direction) return null;
  const boundaryDistance = rayDistanceToRing(center, direction, outer);
  const holeDistance = holes.reduce((nearest, hole) => Math.min(nearest, rayDistanceToRing(center, direction, hole)), Infinity);
  const rayDistance = Math.min(boundaryDistance, holeDistance);
  if (!Number.isFinite(rayDistance) || rayDistance <= 0.45) return null;

  const roomSpan = Math.max(
    Math.max(...outer.map((point) => point.x)) - Math.min(...outer.map((point) => point.x)),
    Math.max(...outer.map((point) => point.z)) - Math.min(...outer.map((point) => point.z)),
    0.5,
  );
  const margin = clamp(roomSpan * 0.07, 0.22, 0.42);
  const roomHeight = Math.max(2, center.ceilingY - center.floorY);
  const eyeHeight = Math.min(settings.heightCm / 100, roomHeight - 0.14);
  const eyeY = center.floorY + Math.max(1.25, eyeHeight);
  const targetY = center.floorY + 0.16;
  const requestedPitch = settings.pitchDegrees * Math.PI / 180;
  const requestedDistance = Math.max(0.35, (eyeY - targetY) / Math.tan(requestedPitch));
  const maximumDistance = Math.min(rayDistance - margin, rayDistance * 0.82);
  let distance = Math.max(0.35, Math.min(maximumDistance, requestedDistance));
  let eyePoint = null;
  while (distance >= Math.min(0.35, rayDistance * 0.35)) {
    const candidate = { x: center.x + direction[0] * distance, z: center.z + direction[1] * distance };
    if (pointInRoom(candidate, outer, holes) && pointClearance(candidate, [outer, ...holes]) >= Math.min(0.18, margin * 0.7)) {
      eyePoint = candidate;
      break;
    }
    distance *= 0.88;
  }
  if (!eyePoint) eyePoint = { x: center.x, z: center.z };
  const actualDistance = Math.hypot(eyePoint.x - center.x, eyePoint.z - center.z);
  const actualPitchDegrees = Math.atan2(eyeY - targetY, Math.max(actualDistance, 0.01)) * 180 / Math.PI;
  const eye = [eyePoint.x, eyeY, eyePoint.z];
  const look = [center.x, targetY, center.z];
  return {
    roomId: String(room.id),
    eye,
    look,
    center: [center.x, center.floorY + 0.12, center.z],
    up: [0, 1, 0],
    projection: 'perspective',
    fov: settings.fov,
    viewPreset: settings.viewPreset,
    heightCm: Math.round((eyeY - center.floorY) * 100),
    pitchDegrees: settings.pitchDegrees,
    actualPitchDegrees,
    movementSpeed: settings.movementSpeed,
    roomCenter: center,
  };
};
