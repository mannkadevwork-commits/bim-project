const installed = new WeakMap();
const isPhongMaterial = (material) => {
    if (!material || typeof material !== 'object')
        return false;
    const type = String(material.type || material.constructor?.name || '').toLowerCase();
    if (type === 'phongmaterial')
        return true;
    try {
        return material.isType?.('PhongMaterial') === true;
    }
    catch (_) {
        return false;
    }
};
const addMaterial = (value, materials) => {
    if (!value)
        return;
    if (Array.isArray(value)) {
        value.forEach((item) => addMaterial(item, materials));
        return;
    }
    if (isPhongMaterial(value))
        materials.add(value);
};
const addObjectMaterials = (object, materials) => {
    if (!object)
        return;
    addMaterial(object.material, materials);
    addMaterial(object._material, materials);
};
export function suppressIfcPhongMaterial(material) {
    if (!isPhongMaterial(material))
        return false;
    let changed = false;
    try {
        if (Number(material.reflectivity) !== 0) {
            material.reflectivity = 0;
            changed = true;
        }
    }
    catch (_) { }
    try {
        if (Array.isArray(material.specular) || ArrayBuffer.isView(material.specular)) {
            const current = Array.from(material.specular).slice(0, 3);
            if (current.some((value) => Number(value) > 0.12)) {
                material.specular = [0.08, 0.08, 0.08];
                changed = true;
            }
        }
    }
    catch (_) { }
    return changed;
}
export function suppressIfcPhongReflections(viewerOrScene) {
    const scene = viewerOrScene?.scene || viewerOrScene;
    if (!scene)
        return 0;
    const materials = new Set();
    Object.values(scene.components || {}).forEach((component) => addMaterial(component, materials));
    Object.values(scene.objects || {}).forEach((object) => addObjectMaterials(object, materials));
    Object.values(scene.models || {}).forEach((model) => {
        addObjectMaterials(model, materials);
        const objects = model?.objects;
        const values = objects instanceof Map
            ? Array.from(objects.values())
            : Array.isArray(objects)
                ? objects
                : Object.values(objects || {});
        values.forEach((object) => addObjectMaterials(object, materials));
    });
    let changed = 0;
    materials.forEach((material) => {
        if (suppressIfcPhongMaterial(material))
            changed += 1;
    });
    return changed;
}
export function installIfcReflectionSuppression(viewer) {
    const scene = viewer?.scene;
    if (!scene)
        return { changed: 0, destroy() { } };
    const existing = installed.get(scene);
    if (existing) {
        existing.changed += suppressIfcPhongReflections(scene);
        return existing;
    }
    const policy = {
        changed: suppressIfcPhongReflections(scene),
        componentSubscription: null,
        modelSubscription: null,
        destroy() {
            if (policy.componentSubscription) {
                try {
                    scene.off(policy.componentSubscription);
                }
                catch (_) { }
            }
            if (policy.modelSubscription) {
                try {
                    scene.off(policy.modelSubscription);
                }
                catch (_) { }
            }
            installed.delete(scene);
        },
    };
    if (typeof scene.on === 'function') {
        policy.componentSubscription = scene.on('componentCreated', (component) => {
            const apply = () => {
                if (component?.destroyed !== true && suppressIfcPhongMaterial(component))
                    policy.changed += 1;
            };
            if (typeof queueMicrotask === 'function')
                queueMicrotask(apply);
            else
                Promise.resolve().then(apply);
        });
        policy.modelSubscription = scene.on('modelLoaded', () => {
            policy.changed += suppressIfcPhongReflections(scene);
        });
    }
    installed.set(scene, policy);
    return policy;
}
