import { getRoomFloorCenter } from './roomCameraCenter.mjs';

const CORNER_HEADINGS = Object.freeze({
  'front-right': 45,
  'front-left': 135,
  'back-left': 225,
  'back-right': 315,
});

const finite = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
const normalizeHeading = (value) => ((finite(value, 45) % 360) + 360) % 360;

export const DEFAULT_ROOM_EDIT_CAMERA_SETTINGS = Object.freeze({
  heightCm: 220,
  pitchDegrees: 30,
  fov: 'auto',
  corner: 'front-right',
  headingDegrees: 45,
  locked: false,
});

export const ROOM_CAMERA_CORNERS = Object.freeze(Object.keys(CORNER_HEADINGS));

export function normalizeRoomEditCameraSettings(source = {}) {
  const corner = Object.prototype.hasOwnProperty.call(CORNER_HEADINGS, source?.corner)
    ? source.corner
    : 'custom';
  const hasHeading = source?.headingDegrees !== undefined && source?.headingDegrees !== null;
  const headingDegrees = normalizeHeading(hasHeading ? source.headingDegrees : CORNER_HEADINGS[corner] ?? 45);
  const rawFov = source?.fov;
  const fov = rawFov === 'auto' || rawFov === null || rawFov === undefined || Number(rawFov) === 0
    ? 'auto'
    : Math.round(clamp(finite(rawFov, 75), 45, 90));
  return {
    heightCm: Math.round(clamp(finite(source?.heightCm, DEFAULT_ROOM_EDIT_CAMERA_SETTINGS.heightCm), 160, 280)),
    pitchDegrees: Math.round(clamp(finite(source?.pitchDegrees, DEFAULT_ROOM_EDIT_CAMERA_SETTINGS.pitchDegrees), 10, 55)),
    fov,
    corner,
    headingDegrees,
    locked: source?.locked === true,
  };
}

export function buildRoomEditCameraPose(room, {
  basePose = null,
  bounds = null,
  settings = DEFAULT_ROOM_EDIT_CAMERA_SETTINGS,
  aspectRatio = 1.1,
  padding = 1.22,
} = {}) {
  const normalized = normalizeRoomEditCameraSettings(settings);
  const aabb = Array.isArray(bounds) && bounds.length >= 6
    ? Array.from(bounds).slice(0, 6).map(Number)
    : Array.isArray(basePose?.aabb) && basePose.aabb.length >= 6
      ? Array.from(basePose.aabb).slice(0, 6).map(Number)
      : null;
  const roomCenter = getRoomFloorCenter(room);
  const fallbackLook = Array.isArray(basePose?.look) && basePose.look.length >= 3
    ? Array.from(basePose.look).slice(0, 3).map(Number)
    : null;
  if (!aabb || !aabb.every(Number.isFinite) || (!roomCenter && (!fallbackLook || !fallbackLook.every(Number.isFinite)))) return null;

  const [minX, minY, minZ, maxX, maxY, maxZ] = aabb;
  const floorY = roomCenter?.floorY ?? finite(room?.floorY, minY);
  const ceilingY = Math.max(finite(room?.recommendedCeilingY, maxY), maxY, floorY + 2);
  const spanX = Math.max(maxX - minX, 0.5);
  const spanY = Math.max(ceilingY - floorY, 2);
  const spanZ = Math.max(maxZ - minZ, 0.5);
  const centerX = roomCenter?.x ?? fallbackLook[0];
  const centerZ = roomCenter?.z ?? fallbackLook[2];
  const targetY = floorY + clamp(spanY * 0.055, 0.1, 0.22);
  const actualHeight = clamp(normalized.heightCm / 100, 1.3, Math.max(1.3, ceilingY - floorY - 0.12));
  const eyeY = floorY + actualHeight;
  const requestedPitch = normalized.pitchDegrees * Math.PI / 180;
  const distanceForPitch = Math.max(0.35, eyeY - targetY) / Math.tan(requestedPitch);
  const roomTargetRadius = Math.hypot(spanX / 2, spanZ / 2, spanY * 0.24);
  const safePadding = clamp(finite(padding, 1.25), 1.08, 1.7);
  const fitRadius = roomTargetRadius * safePadding;
  const aspect = clamp(finite(aspectRatio, 1.1), 0.32, 3.5);
  const selectedManualFov = normalized.fov === 'auto' ? 75 : normalized.fov;
  const halfFov = selectedManualFov * Math.PI / 360;
  const distanceForFit = fitRadius / Math.max(0.18, Math.tan(halfFov)) / Math.max(0.72, Math.sqrt(aspect));
  let distance = Math.max(distanceForPitch, distanceForFit, 1.35);
  let selectedFov = normalized.fov;
  if (selectedFov === 'auto') {
    selectedFov = clamp((2 * Math.atan(fitRadius / (distance * Math.max(0.72, Math.sqrt(aspect))))) * 180 / Math.PI, 45, 88);
    if (selectedFov >= 87.9) {
      const fitAtMaxFov = fitRadius / Math.max(0.18, Math.tan(44 * Math.PI / 180)) / Math.max(0.72, Math.sqrt(aspect));
      distance = Math.max(distance, fitAtMaxFov);
    }
  }

  const headingRadians = normalized.headingDegrees * Math.PI / 180;
  const directionX = Math.cos(headingRadians);
  const directionZ = Math.sin(headingRadians);
  const eye = [centerX + directionX * distance, eyeY, centerZ + directionZ * distance];
  const look = [centerX, targetY, centerZ];
  const actualPitchDegrees = Math.atan2(eyeY - targetY, distance) * 180 / Math.PI;

  return {
    roomId: room?.id ? String(room.id) : null,
    eye,
    look,
    center: [...look],
    up: [0, 1, 0],
    aabb,
    radius: Math.max(roomTargetRadius, 0.5),
    distance,
    fov: selectedFov,
    aspectRatio: aspect,
    projection: 'perspective',
    settings: normalized,
    actualHeightCm: Math.round(actualHeight * 100),
    actualPitchDegrees: Math.round(actualPitchDegrees * 10) / 10,
    autoFit: normalized.fov === 'auto',
  };
}
