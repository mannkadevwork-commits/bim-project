import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isEditorCameraPoseWithinBounds,
  normalizeEditorCameraPose,
  parseEditorCameraPose,
} from './editorCameraPose.mjs';

const pose = {
  eye: [2.5, 2.2, 4.5],
  look: [2.5, 0.9, 2.5],
  up: [0, 1, 0],
  fov: 62,
  projection: 'perspective',
  roomId: 'living-room',
  roomLabel: 'Living Room',
};

test('normalizes an editor camera pose without changing its position or target', () => {
  const result = normalizeEditorCameraPose(pose);
  assert.deepEqual(result.eye, pose.eye);
  assert.deepEqual(result.look, pose.look);
  assert.equal(result.fov, 62);
  assert.equal(result.roomId, 'living-room');
});

test('accepts typed camera vectors and normalizes the up vector', () => {
  const result = normalizeEditorCameraPose({ ...pose, eye: new Float32Array(pose.eye), up: [0, 4, 0] });
  result.eye.forEach((value, index) => assert.ok(Math.abs(value - pose.eye[index]) < 1e-5));
  assert.deepEqual(result.up, [0, 1, 0]);
});

test('rejects missing, non-finite and coincident camera vectors', () => {
  assert.equal(normalizeEditorCameraPose(null), null);
  assert.equal(normalizeEditorCameraPose({ ...pose, eye: [NaN, 0, 0] }), null);
  assert.equal(normalizeEditorCameraPose({ ...pose, look: pose.eye }), null);
});

test('parses the initial camera pose from the walkthrough URL', () => {
  const search = `?editorCamera=${encodeURIComponent(JSON.stringify(pose))}`;
  assert.deepEqual(parseEditorCameraPose(search), normalizeEditorCameraPose(pose));
});

test('rejects malformed or oversized camera URL payloads', () => {
  assert.equal(parseEditorCameraPose('?editorCamera=%7Bbad'), null);
  assert.equal(parseEditorCameraPose(`?editorCamera=${'x'.repeat(12001)}`), null);
});

test('checks that an editor camera pose is reasonably close to the rendered model bounds', () => {
  assert.equal(isEditorCameraPoseWithinBounds(pose, [0, 0, 0, 5, 3, 5]), true);
  assert.equal(isEditorCameraPoseWithinBounds({ ...pose, eye: [10000, 10000, 10000] }, [0, 0, 0, 5, 3, 5]), false);
});
