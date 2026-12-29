import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ROOM_EDIT_CAMERA_SETTINGS, ROOM_CAMERA_CORNERS, buildRoomEditCameraPose, normalizeRoomEditCameraSettings, } from './roomEditCamera.mjs';
const room = { id: 'room-1' };
const bounds = [0, 0, 0, 4.8, 2.8, 3.6];
const basePose = { look: [2.4, 0.42, 1.8], aabb: bounds };
test('defaults to a 220 cm auto-fit room edit camera', () => {
    const settings = normalizeRoomEditCameraSettings();
    assert.equal(settings.heightCm, 220);
    assert.equal(settings.fov, 'auto');
    const pose = buildRoomEditCameraPose(room, { basePose, bounds, settings });
    assert.ok(pose);
    assert.equal(pose.actualHeightCm, 220);
    assert.ok(pose.fov >= 45 && pose.fov <= 90);
    assert.ok(pose.distance > 0);
});
test('clamps height, tilt and field of view to supported ranges', () => {
    const settings = normalizeRoomEditCameraSettings({ heightCm: 400, pitchDegrees: 80, fov: 120 });
    assert.equal(settings.heightCm, 280);
    assert.equal(settings.pitchDegrees, 55);
    assert.equal(settings.fov, 90);
    const low = normalizeRoomEditCameraSettings({ heightCm: 10, pitchDegrees: -10, fov: 20 });
    assert.equal(low.heightCm, 160);
    assert.equal(low.pitchDegrees, 10);
    assert.equal(low.fov, 45);
});
test('keeps the requested camera height below the room ceiling', () => {
    const pose = buildRoomEditCameraPose(room, {
        basePose,
        bounds,
        settings: { heightCm: 280 },
    });
    assert.equal(pose.actualHeightCm, 268);
    assert.ok(pose.eye[1] < bounds[4]);
});
test('supports all four room corners', () => {
    assert.deepEqual(ROOM_CAMERA_CORNERS, ['front-right', 'front-left', 'back-left', 'back-right']);
    const headings = ROOM_CAMERA_CORNERS.map((corner) => {
        const pose = buildRoomEditCameraPose(room, { basePose, bounds, settings: { corner } });
        return [pose.eye[0] > basePose.look[0], pose.eye[2] > basePose.look[2]];
    });
    assert.deepEqual(headings, [[true, true], [false, true], [false, false], [true, false]]);
});
test('manual FOV changes lens coverage without changing the selected camera angle', () => {
    const narrow = buildRoomEditCameraPose(room, { basePose, bounds, settings: { fov: 45, pitchDegrees: 30 } });
    const wide = buildRoomEditCameraPose(room, { basePose, bounds, settings: { fov: 90, pitchDegrees: 30 } });
    assert.equal(narrow.distance, wide.distance);
    assert.equal(narrow.fov, 45);
    assert.equal(wide.fov, 90);
    assert.ok(Math.abs(narrow.actualPitchDegrees - 30) < 0.2);
    assert.ok(Math.abs(wide.actualPitchDegrees - 30) < 0.2);
});
test('preserves custom heading and lock state', () => {
    const settings = normalizeRoomEditCameraSettings({ headingDegrees: 212, locked: true });
    assert.equal(settings.corner, 'custom');
    assert.equal(settings.headingDegrees, 212);
    assert.equal(settings.locked, true);
});
test('normalizes a missing or invalid bounds payload safely', () => {
    assert.equal(buildRoomEditCameraPose(room, { basePose: null, bounds: null }), null);
    assert.equal(normalizeRoomEditCameraSettings(null).heightCm, DEFAULT_ROOM_EDIT_CAMERA_SETTINGS.heightCm);
});
