import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoomContentItems,
  classifyRoomContent,
  filterRoomContentItems,
  getRoomContentSelectionSummary,
} from './roomContentsModel.mjs';

test('classifies placed assets and native IFC elements into contextual room groups', () => {
  assert.equal(classifyRoomContent({ name: 'Modern Sofa', assetCategory: 'Seating' }), 'furniture');
  assert.equal(classifyRoomContent({ name: 'Bathroom Window', fileType: 'GLB' }), 'openings');
  assert.equal(classifyRoomContent({ name: 'East Wall', ifcType: 'IfcWall' }, 'native'), 'structure');
  assert.equal(classifyRoomContent({ name: 'Ceiling Light', assetCategory: 'Lighting' }), 'lighting');
  assert.equal(classifyRoomContent({ name: 'Wash Basin', ifcType: 'IfcSanitaryTerminal' }, 'native'), 'fixtures');
});

test('builds one unified room list and deduplicates an isolated native source', () => {
  const items = buildRoomContentItems(
    [
      { instanceId: 'asset-bed-1', name: 'Bed', assetCategory: 'Bedroom', fileType: 'GLB' },
      { instanceId: 'ifc-isolation-1', name: 'Native cabinet copy', isNativeIsolation: true, nativeSourceId: 'native-cabinet-1' },
    ],
    [
      { globalId: 'native-cabinet-1', name: 'Cabinet', ifcType: 'IfcFurnishingElement' },
      { globalId: 'native-wall-1', name: 'North Wall', ifcType: 'IfcWall' },
    ],
  );

  assert.equal(items.length, 3);
  assert.ok(items.some((item) => item.id === 'asset-bed-1' && item.kind === 'asset'));
  assert.ok(items.some((item) => item.id === 'ifc-isolation-1' && item.kind === 'asset'));
  assert.ok(!items.some((item) => item.id === 'native-cabinet-1'));
  assert.ok(items.some((item) => item.id === 'native-wall-1' && item.category === 'structure'));
});

test('protects hosted and structural items from contextual batch deletion', () => {
  const items = buildRoomContentItems(
    [
      { instanceId: 'plain-bed', name: 'Bed', assetCategory: 'Furniture' },
      { instanceId: 'hosted-window', name: 'Window', windowHostWallId: 'wall-1' },
    ],
    [{ globalId: 'wall-1', name: 'Wall', ifcType: 'IfcWall' }],
  );
  const summary = getRoomContentSelectionSummary(items, ['plain-bed', 'hosted-window']);
  assert.equal(summary.count, 2);
  assert.equal(summary.allRoomItems, true);
  assert.equal(summary.canDelete, false);
  assert.equal(items.find((item) => item.id === 'wall-1').canDelete, false);
});

test('protects structural and opening GLB catalogue assets as well as hosted assets', () => {
  const items = buildRoomContentItems([
    { instanceId: 'glb-wall', name: 'Wall Panel', assetCategory: 'Structural' },
    { instanceId: 'glb-window', name: 'Window Assembly', assetCategory: 'Windows' },
    { instanceId: 'glb-sofa', name: 'Sofa', assetCategory: 'Furniture' },
  ]);
  assert.equal(items.find((item) => item.id === 'glb-wall').canDelete, false);
  assert.equal(items.find((item) => item.id === 'glb-window').canDelete, false);
  assert.equal(items.find((item) => item.id === 'glb-sofa').canDelete, true);
});

test('filters the list by category and case-insensitive search', () => {
  const items = buildRoomContentItems(
    [
      { instanceId: 'sofa-1', name: 'Blue Sofa', assetCategory: 'Seating' },
      { instanceId: 'lamp-1', name: 'Ceiling Lamp', assetCategory: 'Lighting' },
    ],
    [{ globalId: 'wall-1', name: 'East Wall', ifcType: 'IfcWall' }],
  );
  assert.deepEqual(filterRoomContentItems(items, { category: 'furniture' }).map((item) => item.id), ['sofa-1']);
  assert.deepEqual(filterRoomContentItems(items, { query: 'EAST' }).map((item) => item.id), ['wall-1']);
  assert.equal(filterRoomContentItems(items, { category: 'lighting', query: 'sofa' }).length, 0);
});

test('allows batch deletion only when the complete selection belongs to deletable room items', () => {
  const items = buildRoomContentItems(
    [{ instanceId: 'chair-1', name: 'Chair', assetCategory: 'Furniture' }],
    [{ globalId: 'wall-1', name: 'Wall', ifcType: 'IfcWall' }],
  );
  assert.equal(getRoomContentSelectionSummary(items, ['chair-1']).canDelete, true);
  assert.equal(getRoomContentSelectionSummary(items, ['chair-1', 'outside-selection']).allRoomItems, false);
});
