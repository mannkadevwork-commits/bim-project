import test from 'node:test';
import assert from 'node:assert/strict';
import { getEditorChromeInsets } from './editorChromeLayout.mjs';

test('reserves both expanded side panels for canvas toolbars', () => {
  assert.deepEqual(getEditorChromeInsets({ leftPanelOpen: true, rightPanelOpen: true }), {
    left: 336,
    right: 356,
  });
});

test('uses a compact gutter when only one side panel is open', () => {
  assert.deepEqual(getEditorChromeInsets({ leftPanelOpen: false, rightPanelOpen: true }), {
    left: 16,
    right: 356,
  });
});

test('max view ignores panel state and gives the canvas full width', () => {
  assert.deepEqual(getEditorChromeInsets({ leftPanelOpen: true, rightPanelOpen: true, maxView: true }), {
    left: 16,
    right: 16,
  });
});

test('supports custom panel widths and minimum gutters', () => {
  assert.deepEqual(getEditorChromeInsets({ leftPanelOpen: true, rightPanelOpen: false, leftPanelWidth: 280, gutter: 12 }), {
    left: 292,
    right: 12,
  });
});
