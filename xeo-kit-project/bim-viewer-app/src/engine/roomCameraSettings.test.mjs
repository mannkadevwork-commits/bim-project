import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ROOM_CAMERA_SETTINGS,
  ROOM_CAMERA_ANGLE_PRESETS,
  getRoomCameraEyeHeightLabel,
  normalizeRoomCameraSettings,
} from './roomCameraSettings.mjs';

test('uses sensible default room camera settings', () => {
  assert.deepEqual(normalizeRoomCameraSettings(), DEFAULT_ROOM_CAMERA_SETTINGS);
});

test('clamps eye height to the supported range', () => {
  assert.equal(normalizeRoomCameraSettings({ eyeHeight: 0.4 }).eyeHeight, 1.1);
  assert.equal(normalizeRoomCameraSettings({ eyeHeight: 2.2 }).eyeHeight, 1.8);
});

test('keeps valid camera entry direction presets', () => {
  assert.equal(normalizeRoomCameraSettings({ viewPreset: 'front-left' }).viewPreset, 'front-left');
  assert.equal(normalizeRoomCameraSettings({ viewPreset: 'invalid' }).viewPreset, 'auto');
});

test('rounds eye height to centimetre precision', () => {
  assert.equal(normalizeRoomCameraSettings({ eyeHeight: 1.456 }).eyeHeight, 1.46);
});

test('formats eye height in centimetres', () => {
  assert.equal(getRoomCameraEyeHeightLabel(1.45), '145 cm');
});

test('provides all supported camera directions', () => {
  assert.deepEqual(ROOM_CAMERA_ANGLE_PRESETS.map((preset) => preset.id), [
    'auto', 'front', 'right', 'back', 'left', 'front-left', 'front-right', 'back-left', 'back-right',
  ]);
});
