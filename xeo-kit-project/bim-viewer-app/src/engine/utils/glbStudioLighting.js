import { LightMap } from '@xeokit/xeokit-sdk/src/viewer/scene/lights/LightMap';
import { ReflectionMap } from '@xeokit/xeokit-sdk/src/viewer/scene/lights/ReflectionMap';
import { LinearEncoding } from '@xeokit/xeokit-sdk/src/viewer/scene/constants/constants';
import { installIfcReflectionSuppression } from '../ifcReflectionPolicy.mjs';
const FACE_ORDER = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
const lightingByScene = new WeakMap();
const getPublicAssetUrl = (relativePath) => {
    const base = String(import.meta.env?.BASE_URL || '/');
    const normalizedBase = base.endsWith('/') ? base : `${base}/`;
    return `${normalizedBase}${relativePath.replace(/^\//, '')}`;
};
const getCubeFaces = (prefix) => FACE_ORDER.map((face) => (getPublicAssetUrl(`assets/hci-glb-ibl/${prefix}_${face}.png`)));
const observeCubeLoad = (component, label, timeoutMs = 15000) => {
    let settled = false;
    let timeoutId = null;
    let resolvePromise;
    const promise = new Promise((resolve) => { resolvePromise = resolve; });
    const finish = (loaded, cancelled = false) => {
        if (settled)
            return;
        settled = true;
        if (timeoutId)
            clearTimeout(timeoutId);
        if (cancelled) {
            resolvePromise({ label, loaded: false, cancelled: true });
            return;
        }
        if (loaded) {
            console.info(`[BIM Engine][Lighting] ${label} loaded (LinearEncoding).`);
        }
        else {
            console.error(`[BIM Engine][Lighting] ${label} did not finish loading. Check all six local cubemap requests in Network.`);
        }
        resolvePromise({ label, loaded });
    };
    timeoutId = setTimeout(() => finish(false), timeoutMs);
    component.once('loaded', () => finish(true));
    component.once('destroyed', () => finish(false, true));
    return {
        promise,
        cancel: () => finish(false, true),
    };
};
export function installGLBStudioLighting(viewer) {
    const scene = viewer?.scene;
    if (!scene)
        throw new TypeError('A live xeokit Viewer is required for studio lighting.');
    const reflectionPolicy = installIfcReflectionSuppression(viewer);
    const existing = lightingByScene.get(scene);
    if (existing)
        return existing;
    if (import.meta.env?.VITE_HCI_XEOKIT_STUDIO_IBL === 'false') {
        const disabled = {
            enabled: false,
            ready: Promise.resolve({ loaded: false, disabled: true }),
            destroy() {
                reflectionPolicy.destroy();
            },
        };
        lightingByScene.set(scene, disabled);
        return disabled;
    }
    const lightMap = new LightMap(scene, {
        id: 'hci.glb.studio.lightMap',
        src: getCubeFaces('light'),
        encoding: LinearEncoding,
        flipY: false,
    });
    const reflectionMap = new ReflectionMap(scene, {
        id: 'hci.glb.studio.reflectionMap',
        src: getCubeFaces('reflection'),
        encoding: LinearEncoding,
        flipY: false,
    });
    const lightLoad = observeCubeLoad(lightMap, 'Uffizi irradiance map');
    const reflectionLoad = observeCubeLoad(reflectionMap, 'Uffizi reflection map');
    const ready = Promise.all([lightLoad.promise, reflectionLoad.promise]).then((results) => ({
        loaded: results.every((result) => result.loaded),
        results,
    }));
    const installation = {
        enabled: true,
        lightMap,
        reflectionMap,
        ready,
        destroy() {
            lightLoad.cancel();
            reflectionLoad.cancel();
            reflectionPolicy.destroy();
            lightingByScene.delete(scene);
        },
    };
    lightingByScene.set(scene, installation);
    scene.glRedraw?.();
    return installation;
}
export const HCI_GLB_STUDIO_CUBE_FACE_ORDER = FACE_ORDER;
