import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMiniPreviewTextureSource, resolveRoomMiniPreviewMaterials } from './roomMiniPreviewMaterials.mjs';
const snapshot = {
    materials: {
        'slab-1': { targetId: 'slab-1', targetType: 'IfcSlab', updatedAt: 1, definition: { kind: 'texture', textureSrc: '/assets/granite.jpg', sourceTextureSrc: '/assets/granite.jpg', tilePatternTextureSrc: '/assets/granite-grid.png', tilePatternSourceTextureSrc: '/assets/granite.jpg', tilePatternLayoutKey: 'grid-600-3' } },
        'wall-1': { targetId: 'wall-1', targetType: 'IfcWall', updatedAt: 2, definition: { kind: 'texture', textureSrc: '/assets/paint.jpg' } },
        'wall-2': { targetId: 'wall-2', targetType: 'IfcWall', updatedAt: 3, definition: { surfaceScope: 'scoped', surfaces: { interior: { kind: 'texture', textureSrc: '/assets/inside.jpg' }, exterior: { kind: 'texture', textureSrc: '/assets/outside.jpg' } } } },
    },
};
test('resolves exact floor and room boundary wall finishes', () => {
    const result = resolveRoomMiniPreviewMaterials({
        floorGlobalIds: ['slab-1'],
        boundaryWallGlobalIds: ['wall-1', 'wall-2'],
    }, snapshot);
    assert.equal(result.floor.textureSrc, '/assets/granite.jpg');
    assert.equal(result.walls['wall-1'].textureSrc, '/assets/paint.jpg');
    assert.equal(result.walls['wall-2'].textureSrc, '/assets/inside.jpg');
});
test('falls back to latest finish type when room element ids are missing', () => {
    const result = resolveRoomMiniPreviewMaterials({ id: 'room-1' }, snapshot);
    assert.equal(result.floor.textureSrc, '/assets/granite.jpg');
    assert.equal(result.defaultWall.textureSrc, '/assets/inside.jpg');
});
test('uses generated tile pattern only when its source texture and layout signature exist', () => {
    assert.equal(resolveMiniPreviewTextureSource(snapshot.materials['slab-1'].definition), '/assets/granite-grid.png');
    assert.equal(resolveMiniPreviewTextureSource({ textureSrc: '/assets/marble.jpg', tilePatternTextureSrc: '/assets/old.png', tilePatternSourceTextureSrc: '/assets/other.jpg', tilePatternLayoutKey: 'old' }), '/assets/marble.jpg');
});
