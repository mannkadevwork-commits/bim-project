import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRoomMiniPreviewGeometry } from './roomMiniPreviewGeometry.mjs';
const rectangle = (width = 5, depth = 4) => [
    { x: 0, z: 0 },
    { x: width, z: 0 },
    { x: width, z: depth },
    { x: 0, z: depth },
];
const baseRoom = {
    id: 'room-1',
    floorY: 0,
    recommendedCeilingY: 2.8,
    boundary: { outer: rectangle() },
};
test('builds room shell bounds, walls and a usable wall height', () => {
    const model = buildRoomMiniPreviewGeometry(baseRoom);
    assert.ok(model);
    assert.equal(model.walls.length, 4);
    assert.equal(model.wallHeight, 2.8);
    assert.equal(model.span, 5);
    assert.ok(model.walls.filter((wall) => !wall.hidden).length >= 2);
});
test('preserves irregular floor outlines and internal holes', () => {
    const model = buildRoomMiniPreviewGeometry({
        ...baseRoom,
        boundary: {
            outer: [
                { x: 0, z: 0 },
                { x: 5, z: 0 },
                { x: 5, z: 2 },
                { x: 3, z: 2 },
                { x: 3, z: 4 },
                { x: 0, z: 4 },
            ],
            holes: [[
                    { x: 0.8, z: 0.8 },
                    { x: 1.5, z: 0.8 },
                    { x: 1.5, z: 1.5 },
                    { x: 0.8, z: 1.5 },
                ]],
        },
    });
    assert.equal(model.outer.length, 6);
    assert.equal(model.holes.length, 1);
    assert.equal(model.walls.length, 6);
});
test('includes only dimensioned preview objects and excludes structural elements', () => {
    const model = buildRoomMiniPreviewGeometry({
        ...baseRoom,
        elements: [
            { id: 'sofa-1', name: 'Sofa', category: 'furniture', center: { x: 2, y: 0.45, z: 2 }, size: { x: 1.8, y: 0.9, z: 0.8 } },
            { id: 'wall-1', name: 'Wall', category: 'wall', center: { x: 2, y: 1.4, z: 0 }, size: { x: 5, y: 2.8, z: 0.15 } },
            { id: 'invalid', name: 'Unknown', center: { x: 1, z: 1 }, size: { x: 0, y: 0, z: 0 } },
        ],
    });
    assert.equal(model.elements.length, 1);
    assert.equal(model.elements[0].id, 'sofa-1');
});
test('normalizes supplied door and window preview markers', () => {
    const model = buildRoomMiniPreviewGeometry({
        ...baseRoom,
        windows: [{ id: 'window-1', type: 'window', center: { x: 2, y: 1.5, z: 0 }, width: 1.2, height: 0.9, wallAngle: 0 }],
        doors: [{ id: 'door-1', type: 'door', center: { x: 4, y: 1.05, z: 2 }, width: 0.9, height: 2.1, wallAngle: Math.PI / 2 }],
    });
    assert.equal(model.openings.length, 2);
    assert.equal(model.openings[0].type, 'window');
    assert.equal(model.openings[1].type, 'door');
});
test('returns null when no valid room footprint exists', () => {
    assert.equal(buildRoomMiniPreviewGeometry({ id: 'empty', boundary: { outer: [] } }), null);
});
