import test from 'node:test';
import assert from 'node:assert/strict';
import { clearRoomMaterialPreview, getRoomMaterialPreviewSnapshot, publishRoomMaterialPreview, resetRoomMaterialPreviewStore, subscribeRoomMaterialPreview, } from './roomMaterialPreviewStore.mjs';
test('publishes material definitions with target type metadata', () => {
    resetRoomMaterialPreviewStore();
    publishRoomMaterialPreview('wall-1', { kind: 'texture', textureSrc: '/assets/wall.jpg' }, 'IfcWall');
    const snapshot = getRoomMaterialPreviewSnapshot();
    assert.equal(snapshot.materials['wall-1'].targetType, 'IfcWall');
    assert.equal(snapshot.materials['wall-1'].definition.textureSrc, '/assets/wall.jpg');
});
test('notifies subscribers and removes cleared definitions', () => {
    resetRoomMaterialPreviewStore();
    const seen = [];
    const unsubscribe = subscribeRoomMaterialPreview((snapshot) => seen.push(snapshot.revision));
    publishRoomMaterialPreview('floor-1', { kind: 'texture' }, 'IfcSlab');
    clearRoomMaterialPreview('floor-1');
    unsubscribe();
    assert.equal(seen.length, 2);
    assert.equal(Object.keys(getRoomMaterialPreviewSnapshot().materials).length, 0);
});
