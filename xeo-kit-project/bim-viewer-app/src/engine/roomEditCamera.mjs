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
export function buildRoomEditCameraPose(room, { basePose = null, bounds = null, settings = DEFAULT_ROOM_EDIT_CAMERA_SETTINGS, aspectRatio = 1.1, padding = 1.22, } = {}) {
    const normalized = normalizeRoomEditCameraSettings(settings);
    const aabb = Array.isArray(bounds) && bounds.length >= 6
        ? Array.from(bounds).slice(0, 6).map(Number)
        : Array.isArray(basePose?.aabb) && basePose.aabb.length >= 6
            ? Array.from(basePose.aabb).slice(0, 6).map(Number)
            : null;
    const center = Array.isArray(basePose?.look) && basePose.look.length >= 3
        ? Array.from(basePose.look).slice(0, 3).map(Number)
        : null;
    if (!aabb || !aabb.every(Number.isFinite) || !center || !center.every(Number.isFinite))
        return null;
    const [minX, minY, minZ, maxX, maxY, maxZ] = aabb;
    const spanX = Math.max(maxX - minX, 0.5);
    const spanY = Math.max(maxY - minY, 2.0);
    const spanZ = Math.max(maxZ - minZ, 0.5);
    const ceilingY = Math.max(maxY, minY + 2.0);
    const requestedHeight = normalized.heightCm / 100;
    const actualHeight = clamp(requestedHeight, 1.2, Math.max(1.2, ceilingY - minY - 0.12));
    const eyeY = minY + actualHeight;
    const roomTargetRadius = Math.hypot(spanX / 2, spanZ / 2, spanY * 0.36);
    const verticalDelta = Math.max(0.12, eyeY - (minY + Math.max(0.08, Math.min(0.35, spanY * 0.12))));
    const requestedPitchRadians = normalized.pitchDegrees * Math.PI / 180;
    const distanceForRequestedPitch = verticalDelta / Math.tan(requestedPitchRadians);
    const safePadding = clamp(finite(padding, 1.32), 1.12, 1.65);
    const fitRadius = roomTargetRadius * safePadding;
    const distance = Math.max(distanceForRequestedPitch, 1.35);
    const autoFov = clamp((2 * Math.atan(fitRadius / distance) * 180) / Math.PI, 45, 90);
    const selectedFov = normalized.fov === 'auto' ? autoFov : normalized.fov;
    const targetY = clamp(eyeY - distance * Math.tan(requestedPitchRadians), minY + 0.06, ceilingY - 0.08);
    const headingRadians = normalized.headingDegrees * Math.PI / 180;
    const directionX = Math.cos(headingRadians);
    const directionZ = Math.sin(headingRadians);
    const eye = [center[0] + directionX * distance, eyeY, center[2] + directionZ * distance];
    const look = [center[0], targetY, center[2]];
    const actualPitchDegrees = (Math.atan2(eyeY - targetY, distance) * 180) / Math.PI;
    const aspect = clamp(finite(aspectRatio, 1.1), 0.32, 3.5);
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
