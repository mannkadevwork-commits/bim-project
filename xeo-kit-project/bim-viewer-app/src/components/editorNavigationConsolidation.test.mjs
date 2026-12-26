import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readSource = (relativePath) => readFile(new URL(relativePath, import.meta.url), 'utf8');

test('right inspector no longer mounts a second room floor-map navigator', async () => {
  const source = await readSource('./RightPanel.jsx');
  assert.doesNotMatch(source, /RoomMapNavigator/);
  assert.doesNotMatch(source, /Room navigation/);
  assert.doesNotMatch(source, /IFC floor map/);
});

test('floating camera navigator owns room search, pick and visibility controls', async () => {
  const source = await readSource('./RoomWorkspaceNavigator.jsx');
  assert.match(source, /Browse rooms/);
  assert.match(source, /Search rooms/);
  assert.match(source, /RoomVisibilityControls/);
  assert.match(source, /Pick room/);
});

test('advanced placement settings are collapsed by default', async () => {
  const source = await readSource('./ObjectEditingControls.jsx');
  assert.match(source, /useState\(false\)/);
  assert.match(source, /aria-expanded=\{showAdvanced\}/);
  assert.match(source, /Align to wall/);
  assert.match(source, /Align to item/);
});
