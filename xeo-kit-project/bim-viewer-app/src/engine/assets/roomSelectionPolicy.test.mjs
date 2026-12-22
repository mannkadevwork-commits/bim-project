import test from 'node:test';
import assert from 'node:assert/strict';
import { isIFCFloorSurfaceType, isRoomSelectionPickModeEnabled } from './roomSelectionPolicy.mjs';

test('room footprint overlays are not pickable unless room-pick mode is explicitly enabled', () => {
  assert.equal(isRoomSelectionPickModeEnabled(undefined), false);
  assert.equal(isRoomSelectionPickModeEnabled(false), false);
  assert.equal(isRoomSelectionPickModeEnabled(true), true);
  assert.equal(isRoomSelectionPickModeEnabled('room'), false);
});

test('IFC slabs, floors and coverings are recognized as paintable floor surfaces', () => {
  assert.equal(isIFCFloorSurfaceType('IfcSlab'), true);
  assert.equal(isIFCFloorSurfaceType('IFCFLOOR'), true);
  assert.equal(isIFCFloorSurfaceType('IfcCovering'), true);
  assert.equal(isIFCFloorSurfaceType('IFC_SLAB'), true);
  assert.equal(isIFCFloorSurfaceType('Ifc Floor'), true);
  assert.equal(isIFCFloorSurfaceType('IfcWall'), false);
  assert.equal(isIFCFloorSurfaceType('IfcFurnishingElement'), false);
});
