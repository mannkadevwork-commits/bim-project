import test from 'node:test';
import assert from 'node:assert/strict';
import { getRoomBoundaryFingerprint } from './roomBoundaryFingerprint.mjs';

const ring = [
  { x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 },
];

test('fingerprint ignores the ring start vertex and winding direction', () => {
  const rotated = [...ring.slice(2), ...ring.slice(0, 2)];
  const reversed = [...ring].reverse();
  assert.equal(getRoomBoundaryFingerprint({ outer: ring }), getRoomBoundaryFingerprint({ outer: rotated }));
  assert.equal(getRoomBoundaryFingerprint({ outer: ring }), getRoomBoundaryFingerprint({ outer: reversed }));
});

test('fingerprint changes when a room vertex or hole changes', () => {
  const changed = ring.map((point, index) => index === 1 ? { ...point, x: 3.8 } : point);
  assert.notEqual(getRoomBoundaryFingerprint({ outer: ring }), getRoomBoundaryFingerprint({ outer: changed }));
  assert.notEqual(
    getRoomBoundaryFingerprint({ outer: ring, holes: [] }),
    getRoomBoundaryFingerprint({ outer: ring, holes: [[{ x: 1, z: 1 }, { x: 2, z: 1 }, { x: 2, z: 2 }]] }),
  );
});

test('returns null for malformed or non-finite boundaries', () => {
  assert.equal(getRoomBoundaryFingerprint({ outer: [{ x: 0, z: 0 }, { x: 1, z: 1 }] }), null);
  assert.equal(getRoomBoundaryFingerprint({ outer: [{ x: 0, z: 0 }, { x: 1, z: 1 }, { x: Infinity, z: 0 }] }), null);
});
