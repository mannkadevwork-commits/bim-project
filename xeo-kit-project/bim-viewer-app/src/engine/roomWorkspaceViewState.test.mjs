import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveRoomWorkspaceView } from './roomWorkspaceViewState.mjs';

test('opens the floor plan whenever the main camera is in plan view', () => {
  assert.equal(resolveRoomWorkspaceView({ isPlanView: true, selectedRoom: { id: 'room-1' } }), 'floor');
  assert.equal(resolveRoomWorkspaceView({ isPlanView: true }), 'floor');
});

test('opens the 3D room workspace when a room is selected outside plan view', () => {
  assert.equal(resolveRoomWorkspaceView({ isPlanView: false, selectedRoom: { id: 'room-1' } }), '3d');
});

test('defaults to the floor map when there is no selectable room', () => {
  assert.equal(resolveRoomWorkspaceView({ isPlanView: false, selectedRoom: null }), 'floor');
});
