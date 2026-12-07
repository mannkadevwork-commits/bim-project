import test from 'node:test';
import assert from 'node:assert/strict';
import { cloneProjectState, resolveProjectStateSaveArgument, isUiEventOrDomElement } from './projectHistory.js';

const validState = { materials: {}, furniture: [], roomProperties: {}, sketchDocument: { rooms: [] } };

test('ignores a React-like click event accidentally passed as the save state override', () => {
  const clickEvent = {
    type: 'click',
    target: { tagName: 'BUTTON', nodeName: 'BUTTON', nodeType: 1 },
    currentTarget: { tagName: 'BUTTON', nodeName: 'BUTTON', nodeType: 1 },
    preventDefault() {},
    stopPropagation() {},
  };
  assert.equal(isUiEventOrDomElement(clickEvent), true);
  assert.equal(resolveProjectStateSaveArgument(clickEvent, validState), validState);
});

test('ignores a DOM button passed directly to saveNow', () => {
  const button = { tagName: 'BUTTON', nodeName: 'BUTTON', nodeType: 1, ownerDocument: {} };
  assert.equal(isUiEventOrDomElement(button), true);
  assert.equal(resolveProjectStateSaveArgument(button, validState), validState);
});

test('clones real project data and rejects a DOM element with an actionable error', () => {
  assert.deepEqual(cloneProjectState(validState), validState);
  assert.throws(() => cloneProjectState({ button: { nodeType: 1, tagName: 'BUTTON' } }), /DOM element or UI event/);
});
