import { Mesh } from '@xeokit/xeokit-sdk/src/viewer/scene/mesh/Mesh';
import { Texture } from '@xeokit/xeokit-sdk/src/viewer/scene/materials/Texture';
import { PhongMaterial } from '@xeokit/xeokit-sdk/src/viewer/scene/materials/PhongMaterial';
import { MetallicMaterial } from '@xeokit/xeokit-sdk/src/viewer/scene/materials/MetallicMaterial';
import { sRGBEncoding } from '@xeokit/xeokit-sdk/src/viewer/scene/constants/constants.js';
import { NativeIFCMaterialController } from '../engine/NativeIFCMaterialController';
import { applyGLBSceneModelMaterial, clearGLBSceneModelMaterial } from '../engine/assets/GLBMaterialPreview';
import { resolveVisibleNativeIsolationSceneTarget, shouldUsePBRMaterialTarget } from '../engine/materialTargetIdentity.mjs';
import { installIfcReflectionSuppression } from '../engine/ifcReflectionPolicy.mjs';
import { publishRoomMaterialPreview, clearRoomMaterialPreview } from '../engine/roomMaterialPreviewStore.mjs';
const nativeControllers = new WeakMap();
const nativeIsolationControllers = new WeakMap();
const rgbFallback = [1, 1, 1];
const materialGenerations = new WeakMap();
const materialBaselines = new WeakMap();
const knownMaterialTargets = new WeakMap();
const glbMaterialOverrides = new WeakMap();
const getGenerationMap = (viewer) => {
    let map = materialGenerations.get(viewer);
    if (!map) {
        map = new Map();
        materialGenerations.set(viewer, map);
    }
    return map;
};
const getBaselineMap = (viewer) => {
    let map = materialBaselines.get(viewer);
    if (!map) {
        map = new Map();
        materialBaselines.set(viewer, map);
    }
    return map;
};
const getKnownTargetSet = (viewer) => {
    let targets = knownMaterialTargets.get(viewer);
    if (!targets) {
        targets = new Set();
        knownMaterialTargets.set(viewer, targets);
    }
    return targets;
};
const getGLBOverrideMap = (viewer) => {
    let overrides = glbMaterialOverrides.get(viewer);
    if (!overrides) {
        overrides = new Map();
        glbMaterialOverrides.set(viewer, overrides);
    }
    return overrides;
};
const cloneColorize = (value) => {
    if (Array.isArray(value))
        return [...value];
    if (ArrayBuffer.isView(value))
        return Array.from(value);
    return value;
};
const captureMaterialBaseline = (viewer, object) => {
    if (!viewer || !object?.id)
        return;
    const baselines = getBaselineMap(viewer);
    const cached = baselines.get(object.id);
    if (cached?.object === object)
        return;
    baselines.set(object.id, {
        object,
        material: object.material,
        colorize: cloneColorize(object.colorize),
    });
};
const disposeOwnedMaterial = (material) => {
    if (!material?._hciOwned)
        return;
    const textureMap = material._hciTextureMap
        || material._hciDiffuseMap
        || material.diffuseMap
        || material.baseColorMap;
    try {
        textureMap?.destroy?.();
    }
    catch (_) { }
    try {
        material.destroy?.();
    }
    catch (_) { }
};
const beginMaterialMutation = (viewer, targetId) => {
    const map = getGenerationMap(viewer);
    const next = (map.get(targetId) || 0) + 1;
    map.set(targetId, next);
    return next;
};
const isMaterialMutationCurrent = (viewer, targetId, generation) => getGenerationMap(viewer).get(targetId) === generation;
export const invalidateMaterialMutations = (viewer, targetIds = null) => {
    if (!viewer)
        return;
    const map = getGenerationMap(viewer);
    if (Array.isArray(targetIds) && targetIds.length) {
        targetIds.forEach((targetId) => beginMaterialMutation(viewer, targetId));
        return;
    }
    [...map.keys()].forEach((targetId) => beginMaterialMutation(viewer, targetId));
};
const getNativeIsolationControllerMap = (viewer, create = false) => {
    if (!viewer)
        return null;
    let controllers = nativeIsolationControllers.get(viewer);
    if (!controllers && create) {
        controllers = new Map();
        nativeIsolationControllers.set(viewer, controllers);
    }
    return controllers || null;
};
const resolveMaterialTargetMetadata = (viewer, targetId) => {
    const model = viewer?.scene?.models?.[targetId]
        || viewer?.scene?.objects?.[targetId]?.model
        || null;
    const nativeSourceId = model?._assetMeta?.nativeSourceId || null;
    const meta = viewer?.metaScene?.metaObjects?.[targetId]
        || (nativeSourceId ? viewer?.metaScene?.metaObjects?.[nativeSourceId] : null)
        || viewer?.scene?.objects?.[targetId]
        || model?._assetMeta
        || {};
    return { meta, nativeSourceId };
};
const resolveMaterialTargetType = (viewer, targetId) => {
    const { meta } = resolveMaterialTargetMetadata(viewer, targetId);
    return String(meta.type || meta.ifcType || meta.category || meta.assetCategory || meta.fileType || '');
};
const publishMaterialPreview = (viewer, targetId, definition) => {
    const { nativeSourceId } = resolveMaterialTargetMetadata(viewer, targetId);
    publishRoomMaterialPreview(nativeSourceId || targetId, definition, resolveMaterialTargetType(viewer, targetId));
};
export const configureNativeIFCMaterialController = (viewer, ifcAPI, ifcData, modelId = 'main_structure') => {
    if (!viewer)
        return null;
    installIfcReflectionSuppression(viewer);
    let controller = nativeControllers.get(viewer);
    if (!controller) {
        controller = new NativeIFCMaterialController(viewer);
        nativeControllers.set(viewer, controller);
    }
    if (ifcAPI && ifcData)
        controller.setSource(ifcAPI, ifcData, modelId);
    return controller;
};
export const configureNativeIFCMaterialControllerForSceneModel = (viewer, ifcAPI, ifcData, sceneModelId) => {
    if (!viewer || !ifcAPI || !ifcData || !sceneModelId)
        return null;
    installIfcReflectionSuppression(viewer);
    const controllers = getNativeIsolationControllerMap(viewer, true);
    let controller = controllers.get(sceneModelId);
    if (!controller) {
        controller = new NativeIFCMaterialController(viewer);
        controllers.set(sceneModelId, controller);
    }
    controller.setSource(ifcAPI, ifcData, sceneModelId);
    const sceneModel = viewer.scene?.models?.[sceneModelId];
    if (sceneModel && !sceneModel._hciNativeMaterialDisposeBound && typeof sceneModel.on === 'function') {
        sceneModel._hciNativeMaterialDisposeBound = true;
        sceneModel.on('destroyed', () => disposeNativeIFCMaterialControllerForSceneModel(viewer, sceneModelId));
    }
    console.info('[Material] Configured native IFC material source for isolated SceneModel.', { sceneModelId });
    return controller;
};
export const disposeNativeIFCMaterialControllerForSceneModel = (viewer, sceneModelId) => {
    const controllers = getNativeIsolationControllerMap(viewer);
    const controller = controllers?.get(sceneModelId);
    if (!controller)
        return;
    controller.clearSource();
    controllers.delete(sceneModelId);
    if (!controllers.size)
        nativeIsolationControllers.delete(viewer);
};
const resolveNativeMaterialController = (viewer, targetId) => {
    const model = viewer?.scene?.models?.[targetId] || viewer?.scene?.objects?.[targetId]?.model || null;
    const isolationControllers = getNativeIsolationControllerMap(viewer);
    const isolationId = model?._assetMeta?.isNativeIsolation === true
        ? model.id
        : (isolationControllers?.has(model?.id) ? model.id : null);
    if (isolationId && isolationControllers?.has(isolationId)) {
        return { controller: isolationControllers.get(isolationId), targetId: model?._assetMeta?.nativeSourceId || targetId, isolationId };
    }
    return { controller: nativeControllers.get(viewer) || null, targetId, isolationId: null };
};
export const disposeNativeIFCMaterialController = (viewer) => {
    const controller = nativeControllers.get(viewer);
    if (controller) {
        controller.clearSource();
        nativeControllers.delete(viewer);
    }
    const isolationControllers = getNativeIsolationControllerMap(viewer);
    if (isolationControllers) {
        [...isolationControllers.values()].forEach((isolationController) => {
            try {
                isolationController.clearSource();
            }
            catch (_) { }
        });
        nativeIsolationControllers.delete(viewer);
    }
};
const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';
function canonicalMaterialTexturePath(source) {
    if (!source)
        return null;
    const clean = String(source).split('?')[0].split('#')[0];
    if (/^https?:\/\//i.test(clean)) {
        try {
            const url = new URL(clean);
            return url.pathname.startsWith('/assets/') ? url.pathname : null;
        }
        catch (_) {
            return null;
        }
    }
    return clean.startsWith('/') ? clean : `/${clean}`;
}
function resolveMaterialTextureUrl(source) {
    if (!source)
        return null;
    if (/^https?:\/\//i.test(String(source))) {
        const canonicalPath = canonicalMaterialTexturePath(source);
        return canonicalPath?.startsWith('/assets/') ? `${API_BASE_URL.replace(/\/$/, '')}${canonicalPath}` : source;
    }
    if (String(source).startsWith('/assets/'))
        return `${API_BASE_URL.replace(/\/$/, '')}${source}`;
    return source;
}
const normalizeBaseMaterialDefinition = (definition) => {
    const kind = ['color', 'fabric', 'texture'].includes(definition?.kind) ? definition.kind : 'color';
    const id = definition?.id || definition?.textureId || definition?.texture?.id || null;
    const name = definition?.name || definition?.texture?.name || null;
    const rawRepeat = Array.isArray(definition?.repeat) ? definition.repeat : Array.isArray(definition?.texture?.repeat) ? definition.texture.repeat : [2, 2];
    const repeat = [0, 1].map((index) => {
        const value = Number(rawRepeat[index]);
        return Number.isFinite(value) && value >= 0.05 ? Math.min(100, value) : 2;
    });
    const storedTexturePath = canonicalMaterialTexturePath(definition?.texture?.src || definition?.texturePath || definition?.textureSrc);
    const sourceTextureSrc = canonicalMaterialTexturePath(definition?.sourceTextureSrc || definition?.texture?.sourceSrc || storedTexturePath);
    const browserTextureSource = resolveMaterialTextureUrl(definition?.textureSrc || definition?.texture?.browserSrc || storedTexturePath);
    const texture = kind !== 'color' && storedTexturePath
        ? { id, name, src: storedTexturePath, sourceSrc: sourceTextureSrc, repeat: [...repeat] }
        : null;
    const floorTileSettings = definition?.floorTileSettings && typeof definition.floorTileSettings === 'object'
        ? { ...definition.floorTileSettings }
        : (definition?.layout || definition?.tileSizeMm ? {
            version: definition?.version,
            layout: definition?.layout,
            tileSizeMm: definition?.tileSizeMm,
            groutWidthMm: definition?.groutWidthMm,
            groutColor: definition?.groutColor,
            brickOffset: definition?.brickOffset,
            uvRotation: definition?.uvRotation,
            alignment: definition?.alignment,
            originMm: definition?.originMm,
            tilePatternTextureSrc: definition?.tilePatternTextureSrc,
            tilePatternSourceTextureSrc: definition?.tilePatternSourceTextureSrc,
            tilePatternLayoutKey: definition?.tilePatternLayoutKey,
        } : null);
    const tilePatternTextureSrc = canonicalMaterialTexturePath(definition?.tilePatternTextureSrc || null);
    const tilePatternSourceTextureSrc = canonicalMaterialTexturePath(definition?.tilePatternSourceTextureSrc || sourceTextureSrc);
    const tilePatternLayoutKey = typeof definition?.tilePatternLayoutKey === 'string' ? definition.tilePatternLayoutKey : null;
    const floorFields = floorTileSettings ? {
        version: floorTileSettings.version,
        layout: floorTileSettings.layout,
        tileSizeMm: floorTileSettings.tileSizeMm,
        groutWidthMm: floorTileSettings.groutWidthMm,
        groutColor: floorTileSettings.groutColor,
        brickOffset: floorTileSettings.brickOffset,
        alignment: floorTileSettings.alignment,
        originMm: floorTileSettings.originMm,
        tilePatternTextureSrc,
        tilePatternSourceTextureSrc,
        tilePatternLayoutKey,
    } : {};
    return {
        kind,
        id,
        name,
        brand: definition?.brand || null,
        collection: definition?.collection || null,
        shadeCode: definition?.shadeCode || definition?.shade_code || null,
        sourceDocument: definition?.sourceDocument || definition?.source_document || null,
        sourcePage: definition?.sourcePage || definition?.source_page || null,
        hexSource: definition?.hexSource || definition?.hex_source || 'manual',
        color: definition?.color || '#FFFFFF',
        rgb: Array.isArray(definition?.rgb) ? definition.rgb : rgbFallback,
        textureSrc: browserTextureSource,
        texture,
        sourceTextureSrc,
        repeat,
        uvRotation: Number.isFinite(Number(definition?.uvRotation)) ? Math.max(-180, Math.min(180, Number(definition.uvRotation))) : 0,
        roughness: Number.isFinite(definition?.roughness) ? definition.roughness : 0.8,
        metallic: Number.isFinite(definition?.metallic) ? definition.metallic : 0,
        ...(floorTileSettings ? { ...floorFields, floorTileSettings } : {}),
    };
};
export const normalizeMaterialDefinition = (definition) => {
    const base = normalizeBaseMaterialDefinition(definition);
    const normalized = {
        ...base,
        surfaceScope: ['interior', 'exterior', 'both', 'scoped'].includes(definition?.surfaceScope) ? definition.surfaceScope : null,
    };
    if (definition?.surfaces && typeof definition.surfaces === 'object') {
        normalized.surfaces = {
            interior: definition.surfaces.interior ? normalizeBaseMaterialDefinition(definition.surfaces.interior) : null,
            exterior: definition.surfaces.exterior ? normalizeBaseMaterialDefinition(definition.surfaces.exterior) : null,
        };
    }
    return normalized;
};
const isRenderableMesh = (object) => Boolean(object && object.isMesh === true && object.geometry && object.material);
const resolveTargets = (viewer, targetId) => {
    const scene = viewer?.scene;
    if (!scene || !targetId)
        return [];
    const model = scene.models?.[targetId];
    const direct = scene.objects?.[targetId];
    if (model) {
        const candidates = new Set();
        const sceneObjects = Object.values(scene.objects || {});
        const modelObjects = model.objects instanceof Map
            ? Array.from(model.objects.values())
            : Array.isArray(model.objects) ? model.objects : Object.values(model.objects || {});
        const sceneComponents = Object.values(scene.components || {});
        const belongsToModel = (object) => {
            if (!object || object === model || object.id === targetId)
                return false;
            if (object.model === model || object.model?.id === targetId)
                return true;
            let parent = object.parent;
            const visited = new Set();
            while (parent && !visited.has(parent)) {
                if (parent === model || parent.id === targetId || parent.model === model)
                    return true;
                visited.add(parent);
                parent = parent.parent;
            }
            return false;
        };
        [...sceneObjects, ...modelObjects, ...sceneComponents].forEach((object) => {
            if (object !== model && object?._hciMaterialOverlay !== true && isRenderableMesh(object) && belongsToModel(object))
                candidates.add(object);
        });
        modelObjects.forEach((object) => {
            if (object !== model && object?._hciMaterialOverlay !== true && isRenderableMesh(object))
                candidates.add(object);
        });
        if (candidates.size)
            return [...candidates];
        if (direct === model && isRenderableMesh(model) && Number(model.numTriangles) > 0)
            return [model];
        return [];
    }
    return direct ? [direct] : [];
};
const isPBRAssetTarget = (viewer, targetId, targets) => {
    const model = viewer?.scene?.models?.[targetId] || targets.find((object) => object?.model)?.model || null;
    const meta = model?._assetMeta || {};
    if (shouldUsePBRMaterialTarget(meta))
        return true;
    if (meta.isNativeIsolation === true || String(meta.fileType || meta.file_type || meta.assetFormat || '').toLowerCase() === 'ifc')
        return false;
    return targets.some((object) => {
        const material = object?.material;
        const typeName = String(material?.type || material?.constructor?.name || '').toLowerCase();
        try {
            if (material?.isType?.('MetallicMaterial') || material?.isType?.('SpecularMaterial'))
                return true;
        }
        catch (_) { }
        return typeName.includes('metallicmaterial') || typeName.includes('specularmaterial');
    });
};
const loadImage = (src) => new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Failed to load material texture: ${src}`));
    image.src = src;
});
const cloneVector = (value) => (Array.isArray(value) || ArrayBuffer.isView(value) ? Array.from(value) : undefined);
const destroyGLBOverrideRecord = (record, { restoreSources = true } = {}) => {
    if (!record)
        return;
    (record.entries || []).forEach((entry) => {
        if (restoreSources && entry.source && entry.sourceVisibleBefore !== undefined) {
            try {
                entry.source.visible = entry.sourceVisibleBefore;
            }
            catch (_) { }
        }
        try {
            if (entry.visibilitySubscription && entry.source?.off)
                entry.source.off(entry.visibilitySubscription);
        }
        catch (_) { }
        try {
            entry.mesh?.destroy?.();
        }
        catch (_) { }
        try {
            entry.material?.destroy?.();
        }
        catch (_) { }
    });
    try {
        record.texture?.destroy?.();
    }
    catch (_) { }
};
const sameObjectList = (left = [], right = []) => left.length === right.length && left.every((object, index) => object === right[index]);
const sourcePBRMaterialConfig = (sourceMaterial, materialDef, textureMap) => {
    const config = {
        baseColor: textureMap ? [1, 1, 1] : materialDef.rgb,
        ...(textureMap ? { baseColorMap: textureMap } : {}),
        metallic: Math.max(0, Math.min(1, Number(materialDef.metallic) || 0)),
        roughness: Math.max(0, Math.min(1, Number.isFinite(materialDef.roughness) ? materialDef.roughness : 0.8)),
        emissive: [0, 0, 0],
        alpha: Number.isFinite(sourceMaterial?.alpha) ? sourceMaterial.alpha : 1,
        alphaMode: sourceMaterial?.alphaMode || 'opaque',
        backfaces: Boolean(sourceMaterial?.backfaces),
        specularF0: Number.isFinite(sourceMaterial?.specularF0) ? sourceMaterial.specularF0 : 0,
    };
    ['normalMap', 'occlusionMap', 'alphaMap'].forEach((key) => {
        try {
            if (sourceMaterial?.[key])
                config[key] = sourceMaterial[key];
        }
        catch (_) { }
    });
    if (sourceMaterial?.frontface)
        config.frontface = sourceMaterial.frontface;
    if (Number.isFinite(sourceMaterial?.alphaCutoff))
        config.alphaCutoff = sourceMaterial.alphaCutoff;
    return config;
};
const createGLBOverlayEntry = (viewer, targetId, source, materialDef, textureMap, meshIndex, sourceVisibleBefore = true) => {
    const material = new MetallicMaterial(viewer.scene, sourcePBRMaterialConfig(source.material, materialDef, textureMap));
    const matrix = cloneVector(source.matrix);
    const offset = cloneVector(source.offset);
    const origin = cloneVector(source.origin);
    const meshConfig = {
        id: `hci_glb_finish_${String(targetId).replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}_${meshIndex}_${Math.random().toString(36).slice(2, 7)}`,
        geometry: source.geometry,
        material,
        parent: source.parent || undefined,
        ...(matrix?.length === 16 ? { matrix } : {
            position: cloneVector(source.position) || [0, 0, 0],
            rotation: cloneVector(source.rotation) || [0, 0, 0],
            scale: cloneVector(source.scale) || [1, 1, 1],
            ...(cloneVector(source.quaternion)?.length === 4 ? { quaternion: cloneVector(source.quaternion) } : {}),
        }),
        ...(origin?.length >= 3 ? { origin } : {}),
        ...(offset?.length >= 3 ? { offset } : {}),
        isObject: true,
        pickable: source.pickable !== false,
        collidable: false,
        occluder: false,
        clippable: source.clippable !== false,
        castsShadow: source.castsShadow !== false,
        receivesShadow: source.receivesShadow !== false,
        visible: false,
        colorize: [1, 1, 1],
        opacity: Number.isFinite(source._hciSelectionVisualBackup?.opacity) ? source._hciSelectionVisualBackup.opacity : (Number.isFinite(source.opacity) ? source.opacity : 1),
        edges: false,
        layer: Number.isFinite(Number(source.layer)) ? Number(source.layer) : 0,
    };
    try {
        const mesh = new Mesh(viewer.scene, meshConfig);
        mesh._hciMaterialOverlay = true;
        mesh._hciMaterialTargetId = targetId;
        mesh._hciMaterialSource = source;
        return { source, mesh, material, visibilitySubscription: null, sourceVisibleBefore };
    }
    catch (error) {
        try {
            material.destroy();
        }
        catch (_) { }
        throw error;
    }
};
const applyGLBMaterialOverlay = async (viewer, targetId, targets, materialDef, isCurrent) => {
    const overrideMap = getGLBOverrideMap(viewer);
    const renderableTargets = [...new Set(targets)].filter((object) => object && object._hciMaterialOverlay !== true && object.isMesh === true && object.geometry && object.material);
    if (!renderableTargets.length) {
        console.warn('[Material] GLB material target contains no renderable child meshes; finish was not applied.', {
            targetId,
            resolvedTargetCount: targets.length,
            sceneModelFound: Boolean(viewer?.scene?.models?.[targetId]),
            sceneObjectIds: Object.keys(viewer?.scene?.objects || {}).filter((id) => {
                const object = viewer?.scene?.objects?.[id];
                return object?.model?.id === targetId || object?.model === viewer?.scene?.models?.[targetId];
            }),
        });
        return false;
    }
    if (materialDef.kind !== 'color' && !materialDef.textureSrc) {
        console.warn('[Material] GLB fabric/texture finish has no image URL; preview was not changed.', { targetId, kind: materialDef.kind, texture: materialDef.texture });
        return false;
    }
    const signature = JSON.stringify(materialDef);
    const existing = overrideMap.get(targetId);
    if (existing?.signature === signature && sameObjectList(existing.sources, renderableTargets) && existing.entries?.every((entry) => entry.mesh && !entry.mesh.destroyed)) {
        existing.entries.forEach((entry) => {
            try {
                entry.source.visible = false;
            }
            catch (_) { }
            try {
                entry.mesh.visible = entry.sourceVisibleBefore !== false;
            }
            catch (_) { }
        });
        return true;
    }
    const previousVisibility = new Map((existing?.entries || []).map((entry) => [entry.source, entry.sourceVisibleBefore]));
    let textureMap = null;
    const nextRecord = { signature, sources: [...renderableTargets], entries: [], texture: null };
    try {
        if (materialDef.kind !== 'color' && materialDef.textureSrc) {
            const image = await loadImage(materialDef.textureSrc);
            if (!isCurrent())
                return false;
            if (!image?.naturalWidth || !image?.naturalHeight)
                throw new Error(`Texture image decoded with invalid dimensions: ${materialDef.textureSrc}`);
            textureMap = new Texture(viewer.scene, { image, encoding: sRGBEncoding, scale: materialDef.repeat });
            nextRecord.texture = textureMap;
        }
        if (!isCurrent()) {
            destroyGLBOverrideRecord(nextRecord, { restoreSources: false });
            return false;
        }
        renderableTargets.forEach((source, index) => {
            const sourceVisibleBefore = previousVisibility.has(source) ? previousVisibility.get(source) : source.visible !== false;
            nextRecord.entries.push(createGLBOverlayEntry(viewer, targetId, source, materialDef, textureMap, index, sourceVisibleBefore));
        });
        if (!isCurrent()) {
            destroyGLBOverrideRecord(nextRecord, { restoreSources: false });
            return false;
        }
        nextRecord.entries.forEach((entry) => {
            entry.mesh.visible = entry.sourceVisibleBefore !== false;
            if (entry.sourceVisibleBefore !== false) {
                try {
                    entry.source.visible = false;
                }
                catch (_) { }
            }
        });
        overrideMap.set(targetId, nextRecord);
        destroyGLBOverrideRecord(existing, { restoreSources: false });
        console.info('[Material] Applied GLB finish using visible UV-mapped editor overlays.', {
            targetId, kind: materialDef.kind, textureSrc: materialDef.textureSrc,
            meshCount: renderableTargets.length, textured: Boolean(textureMap),
            overlayIds: nextRecord.entries.map((entry) => entry.mesh?.id),
        });
        return true;
    }
    catch (error) {
        destroyGLBOverrideRecord(nextRecord, { restoreSources: false });
        if (isCurrent())
            console.error('[Material] GLB finish preview failed.', { targetId, textureSrc: materialDef.textureSrc, error: error?.message || String(error) });
        return false;
    }
};
const clearGLBMaterialOverlay = (viewer, targetId) => {
    const overrides = getGLBOverrideMap(viewer);
    const record = overrides.get(targetId);
    if (!record)
        return false;
    overrides.delete(targetId);
    destroyGLBOverrideRecord(record);
    return true;
};
export const applyMaterialDefinitionToSceneTarget = async (viewer, targetId, definition, options = {}) => {
    if (!viewer || !targetId || !definition)
        return false;
    installIfcReflectionSuppression(viewer);
    getKnownTargetSet(viewer).add(targetId);
    const materialDef = normalizeMaterialDefinition(definition);
    const generation = beginMaterialMutation(viewer, targetId);
    const callerIsCurrent = typeof options?.isCurrent === 'function' ? options.isCurrent : () => true;
    const isCurrent = () => callerIsCurrent() && isMaterialMutationCurrent(viewer, targetId, generation);
    const glbSceneModelResult = await applyGLBSceneModelMaterial(viewer, targetId, materialDef, isCurrent);
    if (glbSceneModelResult.handled) {
        if (glbSceneModelResult.applied && isCurrent())
            publishMaterialPreview(viewer, targetId, materialDef);
        return glbSceneModelResult.applied;
    }
    const nativeContext = resolveNativeMaterialController(viewer, targetId);
    const nativeController = nativeContext.controller;
    if (nativeController) {
        const nativeResult = await nativeController.apply(nativeContext.targetId, materialDef, { ...options, isCurrent });
        if (nativeResult.handled) {
            if (nativeResult.applied) {
                publishMaterialPreview(viewer, targetId, materialDef);
                return true;
            }
            if (!isCurrent())
                return false;
            const nativeType = viewer?.metaScene?.metaObjects?.[nativeContext.targetId]?.type;
            const isNativeWall = /ifcwall|ifccurtainwall/i.test(String(nativeType || ''));
            if (materialDef.kind !== 'color' || (isNativeWall && (materialDef.surfaceScope === 'scoped' || ['interior', 'exterior', 'both'].includes(materialDef.surfaceScope))))
                return false;
        }
    }
    if (!isCurrent())
        return false;
    const targets = resolveTargets(viewer, targetId);
    if (!targets.length) {
        const isolatedModel = viewer?.scene?.models?.[targetId] || null;
        if (isolatedModel?._assetMeta?.isNativeIsolation === true && materialDef.kind === 'color') {
            captureMaterialBaseline(viewer, isolatedModel);
            if (isCurrent()) {
                try {
                    isolatedModel.colorize = [...materialDef.rgb];
                    publishMaterialPreview(viewer, targetId, materialDef);
                    console.info('[Material] Applied solid-color fallback to isolated IFC SceneModel.', { targetId });
                    return true;
                }
                catch (error) {
                    console.warn('[Material] Isolated IFC SceneModel colorize fallback failed.', { targetId, error: error?.message || String(error) });
                }
            }
        }
        console.warn('[Material] No renderable scene objects found for material target.', {
            targetId, nativeIsolation: isolatedModel?._assetMeta?.isNativeIsolation === true, kind: materialDef.kind,
        });
        return false;
    }
    const pbrTarget = isPBRAssetTarget(viewer, targetId, targets);
    if (pbrTarget) {
        const applied = await applyGLBMaterialOverlay(viewer, targetId, targets, materialDef, isCurrent);
        if (applied && isCurrent())
            publishMaterialPreview(viewer, targetId, materialDef);
        return applied;
    }
    targets.forEach((object) => captureMaterialBaseline(viewer, object));
    let textureMap = null;
    let material = null;
    try {
        if (materialDef.textureSrc) {
            const image = await loadImage(materialDef.textureSrc);
            if (!isCurrent())
                return false;
            if (!image?.naturalWidth || !image?.naturalHeight)
                throw new Error(`Texture image decoded with invalid dimensions: ${materialDef.textureSrc}`);
            textureMap = new Texture(viewer.scene, { image, encoding: sRGBEncoding, scale: materialDef.repeat });
        }
        if (pbrTarget) {
            material = new MetallicMaterial(viewer.scene, {
                baseColor: textureMap ? [1, 1, 1] : materialDef.rgb,
                ...(textureMap ? { baseColorMap: textureMap } : {}),
                metallic: materialDef.metallic,
                roughness: materialDef.roughness,
                emissive: [0, 0, 0],
                alpha: 1,
                alphaMode: 'opaque',
                backfaces: false,
            });
        }
        else {
            material = new PhongMaterial(viewer.scene, {
                diffuse: textureMap ? [1, 1, 1] : materialDef.rgb,
                specular: [0.08, 0.08, 0.08],
                reflectivity: 0,
                emissive: [0, 0, 0],
                shininess: Math.max(8, Math.round((1 - materialDef.roughness) * 100)),
                ...(textureMap ? { diffuseMap: textureMap } : {}),
            });
        }
        material._hciOwned = true;
        if (textureMap) {
            material._hciTextureMap = textureMap;
            material._hciDiffuseMap = textureMap;
        }
        if (!isCurrent()) {
            disposeOwnedMaterial(material);
            return false;
        }
        let assigned = 0;
        const disposedPreviousMaterials = new Set();
        targets.forEach((object) => {
            try {
                const previous = object.material;
                object.material = material;
                if (object.material === material)
                    assigned += 1;
                if (previous && previous !== material && previous._hciOwned && !disposedPreviousMaterials.has(previous)) {
                    disposedPreviousMaterials.add(previous);
                    disposeOwnedMaterial(previous);
                }
            }
            catch (assignmentError) {
                console.warn('[Material] Could not assign editor material to scene object.', { targetId, objectId: object?.id, error: assignmentError?.message || String(assignmentError) });
            }
            try {
                object.colorize = textureMap ? [1, 1, 1] : materialDef.rgb;
            }
            catch (_) { }
        });
        if (!assigned) {
            disposeOwnedMaterial(material);
            console.warn('[Material] Material was created but no scene objects accepted it.', { targetId, pbrTarget, objectCount: targets.length });
            return false;
        }
        publishMaterialPreview(viewer, targetId, materialDef);
        console.info('[Material] Applied material in editor viewport.', { targetId, pbrTarget, kind: materialDef.kind, textured: Boolean(textureMap), assignedObjects: assigned });
        return true;
    }
    catch (error) {
        if (!isCurrent()) {
            if (material)
                disposeOwnedMaterial(material);
            else {
                try {
                    textureMap?.destroy?.();
                }
                catch (_) { }
            }
            return false;
        }
        if (material)
            disposeOwnedMaterial(material);
        else {
            try {
                textureMap?.destroy?.();
            }
            catch (_) { }
        }
        console.error('[Material] Texture application failed in editor viewport.', { targetId, pbrTarget, textureSrc: materialDef.textureSrc, error: error?.message || String(error) });
        if (!pbrTarget && materialDef.kind === 'color')
            targets.forEach((object) => {
                try {
                    object.colorize = materialDef.rgb;
                }
                catch (_) { }
            });
        return false;
    }
};
export const applyMaterialDefinitionToObjects = async (viewer, targetIds, definition) => {
    let changed = 0;
    for (const id of (Array.isArray(targetIds) ? targetIds : [])) {
        if (await applyMaterialDefinitionToSceneTarget(viewer, id, definition))
            changed += 1;
    }
    return changed;
};
export const clearMaterialDefinitionFromSceneTarget = (viewer, targetId) => {
    if (!viewer || !targetId)
        return;
    clearRoomMaterialPreview(targetId);
    clearNativeIFCMaterialOverride(viewer, targetId);
    if (clearGLBSceneModelMaterial(viewer, targetId)) {
        getKnownTargetSet(viewer).delete(targetId);
        return;
    }
    if (clearGLBMaterialOverlay(viewer, targetId)) {
        getKnownTargetSet(viewer).delete(targetId);
        return;
    }
    const baselines = getBaselineMap(viewer);
    const targets = resolveTargets(viewer, targetId);
    const disposedMaterials = new Set();
    const directModel = viewer.scene?.models?.[targetId];
    if (directModel) {
        const modelBaseline = baselines.get(directModel.id);
        if (modelBaseline?.object === directModel) {
            try {
                directModel.colorize = cloneColorize(modelBaseline.colorize) ?? [1, 1, 1];
            }
            catch (_) { }
            baselines.delete(directModel.id);
        }
    }
    targets.forEach((object) => {
        const baseline = baselines.get(object?.id);
        if (!baseline || baseline.object !== object)
            return;
        const currentMaterial = object.material;
        if (currentMaterial && currentMaterial !== baseline.material && currentMaterial._hciOwned && !disposedMaterials.has(currentMaterial)) {
            disposedMaterials.add(currentMaterial);
            disposeOwnedMaterial(currentMaterial);
        }
        try {
            object.material = baseline.material;
        }
        catch (error) {
            console.warn('[Material] Could not restore original material:', object.id, error);
        }
        try {
            object.colorize = cloneColorize(baseline.colorize) ?? [1, 1, 1];
        }
        catch (error) {
            console.warn('[Material] Could not restore original colorize:', object.id, error);
        }
        baselines.delete(object.id);
    });
    getKnownTargetSet(viewer).delete(targetId);
};
export const reconcileMaterialDefinitionsToScene = (viewer, definitions = {}) => {
    if (!viewer)
        return;
    const entries = Object.entries(definitions || {}).filter(([targetId, definition]) => targetId && definition)
        .map(([stateTargetId, definition]) => ({
        stateTargetId,
        sceneTargetId: resolveVisibleNativeIsolationSceneTarget(viewer.scene?.models, stateTargetId) || stateTargetId,
        definition,
    }));
    const desiredIds = new Set(entries.map((entry) => entry.sceneTargetId));
    const knownTargets = getKnownTargetSet(viewer);
    [...knownTargets].forEach((targetId) => {
        if (!desiredIds.has(targetId))
            clearMaterialDefinitionFromSceneTarget(viewer, targetId);
    });
    entries.forEach(({ sceneTargetId, definition }) => {
        void applyMaterialDefinitionToSceneTarget(viewer, sceneTargetId, definition).catch((error) => {
            console.warn('[Material] Failed to reconcile material from project state:', sceneTargetId, error);
        });
    });
};
export const clearNativeIFCMaterialOverride = (viewer, targetId) => {
    if (!viewer || !targetId)
        return;
    invalidateMaterialMutations(viewer, [targetId]);
    const mainController = nativeControllers.get(viewer);
    try {
        mainController?.destroyOverlay(targetId);
    }
    catch (error) {
        console.warn('[Material] Failed to clear main IFC material overlay:', targetId, error);
    }
    const isolationControllers = getNativeIsolationControllerMap(viewer);
    isolationControllers?.forEach((controller, sceneModelId) => {
        const model = viewer.scene?.models?.[sceneModelId];
        const sourceId = model?._assetMeta?.nativeSourceId;
        if (sceneModelId === targetId || String(sourceId || '') === String(targetId)) {
            try {
                controller.destroyOverlay(sourceId || targetId);
            }
            catch (error) {
                console.warn('[Material] Failed to clear isolated IFC material overlay:', { targetId, sceneModelId, error });
            }
        }
    });
};
export const clearNativeIFCMaterialOverrides = (viewer) => {
    if (!viewer)
        return;
    invalidateMaterialMutations(viewer);
    try {
        nativeControllers.get(viewer)?.clearAll();
    }
    catch (error) {
        console.warn('[Material] Failed to clear native IFC material overrides.', error);
    }
    const isolationControllers = getNativeIsolationControllerMap(viewer);
    isolationControllers?.forEach((isolationController) => {
        try {
            isolationController.clearAll();
        }
        catch (error) {
            console.warn('[Material] Failed to clear isolated IFC material overrides.', error);
        }
    });
};
