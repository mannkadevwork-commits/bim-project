import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNativeOverlayTransformConfig,
  createRtcOverlayPositionData,
  getTriangleFaceNormal,
  getNativeIFCMaterialTint,
} from './nativeIFCMaterialGeometry.mjs';

// Mirrors the xeokit RTC conversion contract: write centered positions into
// the output buffer and return the world-space origin separately.
function fakeWorldToRTCPositions(worldPositions, rtcPositions, rtcOrigin) {
  const mins = [Infinity, Infinity, Infinity];
  const maxs = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < worldPositions.length; i += 3) {
    for (let axis = 0; axis < 3; axis += 1) {
      mins[axis] = Math.min(mins[axis], worldPositions[i + axis]);
      maxs[axis] = Math.max(maxs[axis], worldPositions[i + axis]);
    }
  }
  const center = mins.map((min, axis) => (min + maxs[axis]) / 2);
  const origin = center.map(value => Math.round(value / 1000) * 1000);
  origin.forEach((value, axis) => { rtcOrigin[axis] = value; });
  const usesRtc = origin.some(value => value !== 0);
  if (usesRtc) {
    for (let i = 0; i < worldPositions.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        rtcPositions[i + axis] = worldPositions[i + axis] - origin[axis];
      }
    }
  }
  return usesRtc;
}

test('rebases high-coordinate IFC overlay vertices and returns the matching mesh origin', () => {
  const worldPositions = [
    12504.25, 240.1, 8301.5,
    12508.25, 240.1, 8301.5,
    12504.25, 240.1, 8305.5,
  ];
  const result = createRtcOverlayPositionData(worldPositions, fakeWorldToRTCPositions);

  assert.ok(result.positions instanceof Float64Array);
  assert.deepEqual(result.origin, [13000, 0, 8000]);
  assert.deepEqual(Array.from(result.positions), [
    -495.75, 240.1, 301.5,
    -491.75, 240.1, 301.5,
    -495.75, 240.1, 305.5,
  ]);
});

test('keeps local IFC overlay positions unchanged when RTC is not required', () => {
  const worldPositions = [
    2.25, 0.1, 3.5,
    6.25, 0.1, 3.5,
    2.25, 0.1, 7.5,
  ];
  const result = createRtcOverlayPositionData(worldPositions, fakeWorldToRTCPositions);

  assert.equal(result.origin, null);
  assert.deepEqual(Array.from(result.positions), worldPositions);
});

test('rejects malformed geometry instead of creating a broken Xeokit overlay', () => {
  assert.throws(() => createRtcOverlayPositionData([0, 1, 2], fakeWorldToRTCPositions), /complete 3D vertices/);
  assert.throws(() => createRtcOverlayPositionData([0, 1, 2, 3], fakeWorldToRTCPositions), /complete 3D vertices/);
});

test('uses geometry winding for face normals rather than IFC vertex normals', () => {
  assert.deepEqual(getTriangleFaceNormal([0, 0, 0], [1, 0, 0], [0, 0, 1]), [0, -1, 0]);
  assert.equal(getTriangleFaceNormal([0, 0, 0], [1, 1, 1], [2, 2, 2]), null);
});

test('combines model and RTC origins and copies calibration TRS when matrix is identity', () => {
  const config = createNativeOverlayTransformConfig({
    origin: [1000, 0, 2000],
    matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    position: [2, 3, 4],
    rotation: [0, 90, 0],
    scale: [2, 1, 2],
  }, [500, 0, -500]);

  assert.deepEqual(config.origin, [1500, 0, 1500]);
  assert.deepEqual(config.transform, {
    position: [2, 3, 4],
    rotation: [0, 90, 0],
    scale: [2, 1, 2],
  });
});

test('uses an authored model matrix instead of stale TRS values', () => {
  const matrix = [
    0, 0, 2, 0,
    0, 3, 0, 0,
    -4, 0, 0, 0,
    10, 20, 30, 1,
  ];
  const config = createNativeOverlayTransformConfig({
    origin: [0, 0, 0],
    matrix,
    position: [999, 999, 999],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  }, null);

  assert.equal(config.origin, null);
  assert.deepEqual(config.transform, { matrix });
});


test('whole-element IFC texture overlays use the saved RGB tint used by final GLB export', () => {
  assert.deepEqual(getNativeIFCMaterialTint({ rgb: [0.12, 0.16, 0.2] }), [0.12, 0.16, 0.2]);
});

test('scoped IFC wall-side texture overlays keep the neutral tint used by scoped GLB export', () => {
  assert.deepEqual(getNativeIFCMaterialTint({ rgb: [0.12, 0.16, 0.2] }, 'interior'), [1, 1, 1]);
});

test('invalid IFC tint channels fall back safely and clamp to the material range', () => {
  assert.deepEqual(getNativeIFCMaterialTint({ rgb: [-2, 0.5, 4] }), [0, 0.5, 1]);
  assert.deepEqual(getNativeIFCMaterialTint({ rgb: [Number.NaN, 0.3, null] }), [1, 0.3, 0]);
});
