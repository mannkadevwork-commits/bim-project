import test from 'node:test';
import assert from 'node:assert/strict';
import { installIfcReflectionSuppression, suppressIfcPhongMaterial, suppressIfcPhongReflections } from './ifcReflectionPolicy.mjs';
const phong = (reflectivity = 1) => ({ type: 'PhongMaterial', reflectivity, specular: [1, 1, 1] });
test('suppresses environment reflections on Phong materials but leaves PBR materials unchanged', () => {
    const wallMaterial = phong();
    const floorMaterial = phong(0.7);
    const pbrMaterial = { type: 'MetallicMaterial', reflectivity: 1, roughness: 0.7 };
    const scene = { components: { wallMaterial, floorMaterial, pbrMaterial }, objects: {}, models: {} };
    assert.equal(suppressIfcPhongReflections(scene), 2);
    assert.equal(wallMaterial.reflectivity, 0);
    assert.equal(floorMaterial.reflectivity, 0);
    assert.deepEqual(wallMaterial.specular, [0.08, 0.08, 0.08]);
    assert.equal(pbrMaterial.reflectivity, 1);
    assert.equal(suppressIfcPhongReflections(scene), 0);
});
test('suppresses a Phong material created after the reflection policy is installed', async () => {
    let created = null;
    let loaded = null;
    const scene = {
        components: {},
        objects: {},
        models: {},
        on(event, listener) {
            if (event === 'componentCreated')
                created = listener;
            if (event === 'modelLoaded')
                loaded = listener;
            return event;
        },
        off() { },
    };
    const policy = installIfcReflectionSuppression({ scene });
    const lateMaterial = phong();
    scene.components.lateMaterial = lateMaterial;
    created(lateMaterial);
    await Promise.resolve();
    assert.equal(lateMaterial.reflectivity, 0);
    assert.deepEqual(lateMaterial.specular, [0.08, 0.08, 0.08]);
    assert.equal(typeof loaded, 'function');
    policy.destroy();
});
test('installs one policy per scene and cleans up both listeners', () => {
    const subscriptions = new Map();
    const removed = [];
    const scene = {
        components: { initial: phong() },
        objects: {},
        models: {},
        on(event, listener) { subscriptions.set(event, listener); return event; },
        off(event) { removed.push(event); },
    };
    const first = installIfcReflectionSuppression({ scene });
    assert.equal(installIfcReflectionSuppression({ scene }), first);
    first.destroy();
    assert.deepEqual(removed.sort(), ['componentCreated', 'modelLoaded']);
});
test('suppresses a newly created Phong material directly', () => {
    const material = phong();
    assert.equal(suppressIfcPhongMaterial(material), true);
    assert.equal(material.reflectivity, 0);
    assert.equal(suppressIfcPhongMaterial(material), false);
});
