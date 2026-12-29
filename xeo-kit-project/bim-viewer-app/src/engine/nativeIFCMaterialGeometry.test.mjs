import test from 'node:test';
import assert from 'node:assert/strict';
import { isTopFloorTriangle, isNativeIfcFloorTarget } from './nativeIFCMaterialGeometry.mjs';

const bounds = [0, 0, 0, 4, 0.2, 3];

test('accepts upward or reversed-winding triangles on the top floor surface', () => {
  const upward = [[0, 0.2, 0], [1, 0.2, 0], [1, 0.2, 1]];
  const reversed = [[0, 0.2, 0], [1, 0.2, 1], [1, 0.2, 0]];
  assert.equal(isTopFloorTriangle(upward, bounds), true);
  assert.equal(isTopFloorTriangle(reversed, bounds), true);
});

test('rejects slab underside and vertical edge triangles', () => {
  const underside = [[0, 0, 0], [1, 0, 0], [1, 0, 1]];
  const edge = [[0, 0, 0], [0, 0.2, 0], [1, 0.2, 0]];
  assert.equal(isTopFloorTriangle(underside, bounds), false);
  assert.equal(isTopFloorTriangle(edge, bounds), false);
});

test('rejects degenerate triangles and invalid bounds', () => {
  assert.equal(isTopFloorTriangle([[0, 0.2, 0], [0, 0.2, 0], [0, 0.2, 0]], bounds), false);
  assert.equal(isTopFloorTriangle([[0, 0.2, 0], [1, 0.2, 0], [1, 0.2, 1]], [0, 1]), false);
});

test('identifies IFC floors from class, floor-covering type and semantic name', () => {
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcSlab', predefinedType: 'FLOOR' }), true);
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcSlab', name: 'Ground floor slab' }), true);
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcSlab', predefinedType: 'ROOF', name: 'Roof slab' }), false);
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcFloor' }), true);
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcCovering', predefinedType: 'FLOORING' }), true);
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcBuildingElementProxy', name: 'Ground floor slab' }), true);
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcWall', name: 'Living room wall' }), false);
  assert.equal(isNativeIfcFloorTarget({ type: 'IfcCovering', predefinedType: 'CLADDING' }), false);
});
