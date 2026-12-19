import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinnedScene } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { LightingDirector } from '../../hooks/walkthrough/lightingDirector.js';
import {
  isGLBAssetModel,
  normalizeMatrix16,
  resolveGLBSourceUrl,
} from './threeGLBRendererConfig.mjs';
import { resolveGLBRendererTransform } from './GLBAssetTransform';

const RESOURCE_TEXTURE_KEYS = new Set([
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap',
  'emissiveMap', 'alphaMap', 'lightMap', 'bumpMap', 'displacementMap',
  'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap',
  'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap',
  'specularMap', 'specularColorMap', 'specularIntensityMap',
]);

const collectSourceResources = (root) => {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  root?.traverse?.((object) => {
    if (object.geometry) geometries.add(object.geometry);
    const list = Array.isArray(object.material) ? object.material : [object.material];
    list.forEach((material) => {
      if (!material) return;
      materials.add(material);
      Object.entries(material).forEach(([key, value]) => {
        if (value?.isTexture && RESOURCE_TEXTURE_KEYS.has(key)) textures.add(value);
      });
      if (material.uniforms) {
        Object.values(material.uniforms).forEach((uniform) => {
          const value = uniform?.value;
          if (value?.isTexture) textures.add(value);
          else if (Array.isArray(value)) value.forEach((entry) => entry?.isTexture && textures.add(entry));
        });
      }
    });
  });
  return { geometries, materials, textures };
};

const disposeSourceResources = (resources) => {
  if (!resources) return;
  resources.geometries.forEach((resource) => { try { resource.dispose(); } catch (_) {} });
  resources.materials.forEach((resource) => { try { resource.dispose(); } catch (_) {} });
  resources.textures.forEach((resource) => { try { resource.dispose(); } catch (_) {} });
};

const setOverlayMaterialState = (root) => {
  root.traverse((object) => {
    if (!object.isMesh) return;
    object.frustumCulled = true;
    object.castShadow = false;
    object.receiveShadow = false;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach((material) => {
      if (!material) return;
      // Xeokit has already rendered the IFC depth buffer. Three.js writes the
      // furniture depth itself, but never clears the shared color/depth buffers.
      material.depthTest = true;
      // Keep GLTFLoader's authored transparency/depth-write choice. Opaque
      // materials write furniture depth; transparent GLB materials retain
      // their loader-configured blending behaviour.
      material.depthFunc = THREE.LessEqualDepth;
      material.polygonOffset = true;
      material.polygonOffsetFactor = -1;
      material.polygonOffsetUnits = -1;
      material.clipping = true;
      material.needsUpdate = true;
    });
  });
};

const makeThreeCamera = (projection) => (
  projection === 'ortho'
    ? new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000000)
    : new THREE.PerspectiveCamera(60, 1, 0.01, 1000000)
);

const updateThreeCamera = (threeCamera, xeokitCamera) => {
  const view = normalizeMatrix16(xeokitCamera?.viewMatrix);
  const projection = normalizeMatrix16(xeokitCamera?.projMatrix);
  if (!view || !projection) return false;
  threeCamera.matrixAutoUpdate = false;
  threeCamera.matrixWorldAutoUpdate = false;
  threeCamera.matrixWorldInverse.fromArray(view);
  threeCamera.matrixWorld.copy(threeCamera.matrixWorldInverse).invert();
  threeCamera.position.setFromMatrixPosition(threeCamera.matrixWorld);
  threeCamera.quaternion.setFromRotationMatrix(threeCamera.matrixWorld);
  threeCamera.projectionMatrix.fromArray(projection);
  threeCamera.projectionMatrixInverse.copy(threeCamera.projectionMatrix).invert();
  threeCamera.matrixWorldNeedsUpdate = false;
  return true;
};

const copyModelMatrixIfChanged = (group, model, record) => {
  const transform = resolveGLBRendererTransform(model);

  if (transform.kind === 'matrix') {
    const matrix = transform.matrix;
    let changed = record.lastTransformSource !== transform.source || !record.lastMatrix;
    if (!changed) {
      for (let i = 0; i < 16; i += 1) {
        if (Math.abs(Number(matrix[i]) - record.lastMatrix[i]) > 1e-7) { changed = true; break; }
      }
    }
    if (changed) {
      group.matrix.fromArray(matrix);
      record.lastMatrix = [...matrix];
      record.lastTRS = null;
      record.lastTransformSource = transform.source;
      group.matrixWorldNeedsUpdate = true;
      group.updateMatrixWorld(true);
    }
    return;
  }

  // Normalized GLBs always render from their canonical semantic pivot/rotation/
  // scale. This avoids a stale SceneModel matrix overriding a correctly restored
  // saved transform. Legacy GLBs without canonical metadata use the TRS fallback.
  const signature = [
    ...transform.position,
    ...transform.rotation,
    ...transform.scale,
  ];
  const unchanged = record.lastTransformSource === transform.kind
    && record.lastTRS
    && signature.every((value, index) => Math.abs(value - record.lastTRS[index]) <= 1e-7);
  if (unchanged) return;

  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(Number(transform.rotation[0]) || 0),
    THREE.MathUtils.degToRad(Number(transform.rotation[1]) || 0),
    THREE.MathUtils.degToRad(Number(transform.rotation[2]) || 0),
    'XYZ',
  ));
  group.matrix.compose(
    new THREE.Vector3(...transform.position),
    q,
    new THREE.Vector3(...transform.scale),
  );
  record.lastTRS = signature;
  record.lastMatrix = null;
  record.lastTransformSource = transform.kind;
  group.matrixWorldNeedsUpdate = true;
  group.updateMatrixWorld(true);
};
const syncClippingPlanes = (renderer, viewer, state) => {
  const source = Object.values(viewer?.scene?.sectionPlanes || {}).filter((plane) => plane?.active !== false);
  const parts = [];
  source.forEach((plane) => {
    const d = plane.dir || [0, 1, 0];
    const p = plane.pos || [0, 0, 0];
    parts.push(String(plane.id || ''), ...Array.from(d).slice(0, 3), ...Array.from(p).slice(0, 3));
  });
  const signature = parts.join('|');
  if (signature === state.clippingSignature) return;
  state.clippingSignature = signature;
  state.clippingPlanes = source.map((plane) => {
    const normal = new THREE.Vector3(
      Number(plane.dir?.[0]) || 0,
      Number(plane.dir?.[1]) || 0,
      Number(plane.dir?.[2]) || 0,
    ).normalize();
    const point = new THREE.Vector3(
      Number(plane.pos?.[0]) || 0,
      Number(plane.pos?.[1]) || 0,
      Number(plane.pos?.[2]) || 0,
    );
    return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point);
  });
  renderer.localClippingEnabled = state.clippingPlanes.length > 0;
  renderer.clippingPlanes = state.clippingPlanes;
};

/**
 * Furniture renderer for the editor. Xeokit keeps a texture-free DTX/picking
 * proxy; Three.js is the only owner of the authored GLB textures/materials.
 * Both renderers use the same canvas and WebGL context so IFC depth occludes
 * furniture correctly. Heavy GLBs are parsed one at a time and identical URLs
 * share one GPU resource set with reference counting.
 */
export const createThreeGLBFurnitureRenderer = (viewer, options = {}) => {
  const canvas = options.canvas || viewer?.scene?.canvas?.canvas;
  const gl = viewer?.scene?.canvas?.gl;
  if (!viewer?.scene || !canvas || !gl) {
    throw new Error('Hybrid furniture rendering requires an initialized xeokit canvas and WebGL context.');
  }

  let destroyed = false;
  let threeCamera = null;
  let currentProjection = null;
  let renderCount = 0;
  let loadCount = 0;
  let loadFailures = 0;
  let lastFrameError = null;
  let lastFrameCalls = 0;
  let lastFrameTriangles = 0;
  let lastFrameTextures = 0;
  let lastFrameGeometries = 0;
  let lightingRefreshPending = false;
  const scene = new THREE.Scene();
  scene.background = null;

  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl,
    alpha: true,
    antialias: false,
    premultipliedAlpha: false,
    powerPreference: 'high-performance',
  });
  renderer.autoClear = false;
  renderer.autoClearColor = false;
  renderer.autoClearDepth = false;
  renderer.autoClearStencil = false;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.AgXToneMapping ?? THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.96;
  // The editor already has structural occlusion and SAO in xeokit. Do not add
  // a second per-frame shadow pass over every furniture mesh.
  renderer.shadowMap.enabled = false;
  renderer.localClippingEnabled = false;
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  // Reset counters manually immediately before the furniture pass so diagnostics
  // capture real per-frame draw calls instead of values reset by Three at render end.
  renderer.info.autoReset = false;

  // Reuse the exact lighting presets/material-preservation rules used by HCI
  // Presentation. Transparent background and disabled shadow maps are editor-
  // specific options; the Presentation renderer keeps its existing behaviour.
  const lightingDirector = new LightingDirector({
    scene,
    renderer,
    transparentBackground: true,
    enableShadows: false,
  });
  renderer.resetState();

  const sourcesByUrl = new Map();
  const instancesById = new Map();
  const renderState = { clippingSignature: '', clippingPlanes: [] };
  let sourceLoadQueue = Promise.resolve();

  const refreshLighting = () => {
    if (destroyed) return;
    // Bounds from the complete IFC scene place the same Presentation light rig
    // around the room, not around whichever chair happened to load first.
    let aabb = null;
    try { aabb = viewer.scene.getAABB?.(); } catch (_) {}
    if (!lightingDirector.model) lightingDirector.attachModel(scene, []);
    if (aabb) lightingDirector.setWorldBounds(aabb);
    else lightingDirector.setWorldBounds(new THREE.Box3().setFromObject(scene).isEmpty()
      ? null
      : (() => {
        const box = new THREE.Box3().setFromObject(scene);
        return [box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z];
      })());
    lightingRefreshPending = false;
  };

  const getSource = (url) => {
    let source = sourcesByUrl.get(url);
    if (source) return source.promise;
    source = { url, promise: null, scene: null, resources: null, refCount: 0 };
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    source.promise = sourceLoadQueue.then(() => {
      if (destroyed) throw new Error('Furniture renderer was disposed before the asset load started.');
      return loader.loadAsync(url);
    }).then((gltf) => {
      source.scene = gltf.scene;
      source.resources = collectSourceResources(gltf.scene);
      if (source.refCount === 0) {
        disposeSourceResources(source.resources);
        if (sourcesByUrl.get(url) === source) sourcesByUrl.delete(url);
      }
      return source;
    }).catch((error) => {
      if (sourcesByUrl.get(url) === source) sourcesByUrl.delete(url);
      throw error;
    });
    sourceLoadQueue = source.promise.catch(() => undefined);
    sourcesByUrl.set(url, source);
    return source.promise;
  };

  const releaseSource = (source) => {
    if (!source) return;
    source.refCount = Math.max(0, source.refCount - 1);
    if (source.refCount !== 0) return;
    if (source.resources) disposeSourceResources(source.resources);
    if (sourcesByUrl.get(source.url) === source) sourcesByUrl.delete(source.url);
  };

  const releaseRecordSource = (record) => {
    if (!record || record.sourceReleased) return;
    record.sourceReleased = true;
    releaseSource(record.source || record.sourceLease || sourcesByUrl.get(record.sourceUrl));
  };

  const releaseInstance = (instanceId) => {
    const record = instancesById.get(instanceId);
    if (!record) return;
    instancesById.delete(instanceId);
    if (record.group) scene.remove(record.group);
    releaseRecordSource(record);
    lightingRefreshPending = true;
  };

  const attachModel = async (model) => {
    const instanceId = String(model?.id || '');
    const sourceUrl = resolveGLBSourceUrl(model);
    if (!instanceId || !sourceUrl) return false;
    const existing = instancesById.get(instanceId);
    if (existing?.model === model && existing.sourceUrl === sourceUrl) {
      return existing.readyPromise || Promise.resolve(!existing.pending);
    }
    if (existing) releaseInstance(instanceId);

    const pendingRecord = {
      model,
      pending: true,
      sourceUrl,
      source: null,
      sourceLease: null,
      sourceReleased: false,
      group: null,
      readyPromise: null,
    };
    instancesById.set(instanceId, pendingRecord);
    const sourcePromise = getSource(sourceUrl);
    const sourceLease = sourcesByUrl.get(sourceUrl);
    pendingRecord.sourceLease = sourceLease || null;
    if (sourceLease) sourceLease.refCount += 1;
    try {
      const source = await sourcePromise;
      if (destroyed || instancesById.get(instanceId) !== pendingRecord) return false;

      const clonedScene = cloneSkinnedScene(source.scene);
      const group = new THREE.Group();
      group.name = instanceId;
      group.userData.hciAssetFormat = 'glb';
      group.userData.hciAssetInstanceId = instanceId;
      group.matrixAutoUpdate = false;
      group.add(clonedScene);
      setOverlayMaterialState(group);

      const initialVisible = model.visible !== false;
      pendingRecord.source = source;
      pendingRecord.sourceLease = null;
      pendingRecord.group = group;
      pendingRecord.pending = false;
      pendingRecord.lastMatrix = null;
      pendingRecord.lastTRS = null;
      pendingRecord.lastVisible = initialVisible;
      group.visible = initialVisible;
      scene.add(group);
      copyModelMatrixIfChanged(group, model, pendingRecord);
      lightingRefreshPending = true;
      loadCount += 1;
      console.info('[HCI Hybrid Renderer] Furniture ready', {
        instanceId,
        sharedWebGLContext: renderer.getContext() === gl,
        textureOwner: 'three.js',
        xeokitProxyTextures: 'disabled',
      });
      viewer.scene.glRedraw?.();
      return true;
    } catch (error) {
      if (instancesById.get(instanceId) === pendingRecord) instancesById.delete(instanceId);
      releaseRecordSource(pendingRecord);
      loadFailures += 1;
      console.error('[HCI Hybrid Renderer] Could not load furniture GLB', {
        instanceId,
        sourceUrl,
        error: error?.message || String(error),
      });
      return false;
    }
  };

  // Only catalogue furniture registered by AssetManager is synchronized here.
  // Avoid scanning every IFC/xeokit SceneModel on every rendered frame.
  const syncRegisteredModels = () => {
    if (destroyed) return;
    for (const record of instancesById.values()) {
      if (record.pending || !record.model || !record.group) continue;
      const visible = record.model.visible !== false;
      if (record.lastVisible !== visible) {
        record.group.visible = visible;
        record.lastVisible = visible;
      }
      copyModelMatrixIfChanged(record.group, record.model, record);
    }
  };

  const registerModel = (model) => {
    if (destroyed || !isGLBAssetModel(model)
      || model?._assetMeta?.isNativeIsolation
      || model?._assetMeta?.hybridThreeRenderer !== true
      || model?._hciAssetReady === false
      || model?._hciGLBTexturesSkipped !== true) return Promise.resolve(false);
    const id = String(model.id || '');
    const sourceUrl = resolveGLBSourceUrl(model);
    if (!id || !sourceUrl) return Promise.resolve(false);
    const existing = instancesById.get(id);
    if (existing?.model === model && existing.sourceUrl === sourceUrl) {
      return existing.readyPromise || Promise.resolve(!existing.pending);
    }
    if (existing) releaseInstance(id);
    const readyPromise = attachModel(model);
    const pending = instancesById.get(id);
    if (pending?.model === model && pending.pending) pending.readyPromise = readyPromise;
    return readyPromise;
  };

  const onModelUnloaded = (modelId) => releaseInstance(String(modelId || ''));

  const renderAfterXeokit = (event) => {
    if (destroyed) return;
    // Xeokit may render multiple passes. Composite once, after the final pass.
    if (event && Number.isFinite(event.pass) && Number.isFinite(viewer.scene.passes)
      && event.pass !== viewer.scene.passes - 1) return;
    try {
      syncRegisteredModels();
      if (lightingRefreshPending) refreshLighting();
      let hasVisibleInstance = false;
      for (const record of instancesById.values()) {
        if (!record.pending && record.group.visible) { hasVisibleInstance = true; break; }
      }
      if (!hasVisibleInstance) return;

      const xeokitCamera = viewer.scene.camera;
      const projection = xeokitCamera?.projection || 'perspective';
      if (!threeCamera || projection !== currentProjection) {
        currentProjection = projection;
        threeCamera = makeThreeCamera(projection);
      }
      if (!updateThreeCamera(threeCamera, xeokitCamera)) return;
      syncClippingPlanes(renderer, viewer, renderState);
      renderer.setViewport(0, 0, canvas.width, canvas.height);
      renderer.setScissorTest(false);

      // Explicitly target the default framebuffer. Never clear color or depth:
      // xeokit's IFC depth remains available to hide furniture behind walls.
      renderer.resetState();
      renderer.setRenderTarget(null);
      renderer.info.reset();
      renderer.render(scene, threeCamera);
      lastFrameCalls = renderer.info.render.calls;
      lastFrameTriangles = renderer.info.render.triangles;
      lastFrameTextures = renderer.info.memory.textures;
      lastFrameGeometries = renderer.info.memory.geometries;
      renderer.resetState();
      renderCount += 1;
      lastFrameError = null;
    } catch (error) {
      lastFrameError = error?.message || String(error);
      console.error('[HCI Hybrid Renderer] Composite frame failed:', error);
    }
  };

  viewer.scene.on('rendered', renderAfterXeokit);
  viewer.scene.on('modelUnloaded', onModelUnloaded);
  // Ensure Three's WebGL state cache is invalidated before xeokit begins its
  // next frame after the overlay has touched the shared context.
  const onBeforeRender = () => renderer.resetState();
  viewer.scene.on('rendering', onBeforeRender);

  return {
    enabled: true,
    renderer,
    scene,
    lightingDirector,
    registerModel,
    unregisterModel: (modelId) => releaseInstance(String(modelId || '')),
    renderNow: () => renderAfterXeokit({ pass: viewer.scene.passes - 1 }),
    getDiagnostics: () => ({
      enabled: true,
      instanceCount: [...instancesById.values()].filter((record) => !record.pending).length,
      pendingCount: [...instancesById.values()].filter((record) => record.pending).length,
      uniqueSourceCount: sourcesByUrl.size,
      loadCount,
      loadFailures,
      renderCount,
      lastFrameError,
      sharedWebGLContext: renderer.getContext() === gl,
      rendererCalls: lastFrameCalls,
      rendererTriangles: lastFrameTriangles,
      rendererTextures: lastFrameTextures,
      rendererGeometries: lastFrameGeometries,
      xeokitTextureProxyMode: 'skipTextures + DTX',
    }),
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      try { viewer.scene.off('rendered', renderAfterXeokit); } catch (_) {}
      try { viewer.scene.off('modelUnloaded', onModelUnloaded); } catch (_) {}
      try { viewer.scene.off('rendering', onBeforeRender); } catch (_) {}
      [...instancesById.keys()].forEach(releaseInstance);
      try { lightingDirector.dispose(); } catch (_) {}
      try { renderer.dispose(); } catch (_) {}
    },
  };
};
