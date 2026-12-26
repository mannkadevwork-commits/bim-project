import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyEditorSelection, getSelectionContextCopy } from './selectionContext.mjs';

test('classifies IFC floor/slab before generic building elements', () => {
  assert.equal(classifyEditorSelection({ selectedObject: { type: 'IfcSlab', name: 'Ground Floor' } }), 'floor');
});

test('classifies walls, doors, windows and ceilings contextually', () => {
  assert.equal(classifyEditorSelection({ selectedObject: { type: 'IfcWallStandardCase' } }), 'wall');
  assert.equal(classifyEditorSelection({ selectedObject: { type: 'IfcDoor' } }), 'door');
  assert.equal(classifyEditorSelection({ selectedObject: { type: 'IfcWindow' } }), 'window');
  assert.equal(classifyEditorSelection({ selectedObject: { type: 'IfcCovering', name: 'Ceiling finish' } }), 'ceiling');
});

test('catalogue assets classify from asset metadata and user-facing item names', () => {
  assert.equal(classifyEditorSelection({ activeAsset: { _assetMeta: { assetType: 'Furniture' } }, furnitureItem: { name: 'Fur Sofa' } }), 'furniture');
  assert.equal(classifyEditorSelection({ furnitureItem: { category: 'Lighting', name: 'Pendant lamp' } }), 'light');
  assert.equal(classifyEditorSelection({ furnitureItem: { type: 'door', name: 'Flush Door' } }), 'door');
});

test('returns useful contextual copy for the compact inspector', () => {
  assert.match(getSelectionContextCopy('floor').description, /floor finish/i);
  assert.match(getSelectionContextCopy('furniture').description, /move, rotate, resize/i);
});
