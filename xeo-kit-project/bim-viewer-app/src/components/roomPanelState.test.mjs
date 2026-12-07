import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoomPanelView } from './roomPanelState.mjs';

test('keeps the room inventory open while multi-select is active', () => {
  assert.equal(resolveRoomPanelView({
    multiSelectMode: true,
    selectedObject: { id: 'asset-1' },
    selectedElementsLength: 1,
  }), 'room');
});

test('opens the contextual inspector after multi-select is completed', () => {
  assert.equal(resolveRoomPanelView({
    multiSelectMode: false,
    selectedObject: { id: '__multi_selection__' },
    selectedElementsLength: 3,
  }), 'selection');
});

test('opens the inspector when a single object is selected normally', () => {
  assert.equal(resolveRoomPanelView({
    selectedObject: { id: 'ifc-window-1' },
    selectedElementsLength: 1,
  }), 'selection');
});

test('returns to the room when selection is cleared', () => {
  assert.equal(resolveRoomPanelView(), 'room');
});
