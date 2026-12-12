const readOpacity = (value) => {
  const opacity = Number(value);
  return Number.isFinite(opacity) ? opacity : 1;
};

const getModelObjects = (model) => {
  const objects = model?.objects;
  if (!objects) return [];
  if (objects instanceof Map) return Array.from(objects.values());
  if (Array.isArray(objects)) return objects;
  return Object.values(objects);
};

/**
 * Hide the temporary, texture-free Xeokit GLB proxy while the authored GLB is
 * loading in Three.js. Keep visible/pickable flags untouched. We apply opacity
 * both to the model and to its already-created object entities because some
 * loaders populate SceneModel objects after GLTFLoaderPlugin.load() returns.
 */
export const suppressHybridGLBProxy = (model) => {
  if (!model || typeof model !== 'object') return false;

  if (!model._hciHybridProxyOpacityState) {
    model._hciHybridProxyOpacityState = {
      modelOpacity: readOpacity(model.opacity),
      entityOpacities: new Map(),
    };
  }

  const state = model._hciHybridProxyOpacityState;
  getModelObjects(model).forEach((entity) => {
    if (!entity || typeof entity !== 'object') return;
    if (!state.entityOpacities.has(entity)) {
      state.entityOpacities.set(entity, readOpacity(entity.opacity));
    }
    try { entity.opacity = 0; } catch (_) {}
  });

  try {
    model.opacity = 0;
    // Verify the SDK accepted the write. This also makes the helper safe with
    // mocks or SDK builds that expose a read-only opacity property.
    const appliedOpacity = Number(model.opacity);
    const entityOpacities = getModelObjects(model).map((entity) => Number(entity?.opacity));
    const modelHidden = Number.isFinite(appliedOpacity) && appliedOpacity <= 1e-6;
    const entitiesHidden = entityOpacities.every((opacity) => !Number.isFinite(opacity) || opacity <= 1e-6);
    if (!modelHidden || !entitiesHidden) return false;

    model._hciHybridProxySuppressed = true;
    return true;
  } catch (_) {
    return false;
  }
};

/** Restore all pre-hybrid alpha values when native Xeokit must take over. */
export const restoreHybridGLBProxy = (model) => {
  if (!model || typeof model !== 'object' || !model._hciHybridProxyOpacityState) {
    return false;
  }

  const state = model._hciHybridProxyOpacityState;
  try {
    // Restore entity-specific values after the model-level setter because the
    // latter can fan out to every child entity.
    model.opacity = state.modelOpacity;
    state.entityOpacities.forEach((opacity, entity) => {
      if (entity && entity.destroyed !== true) entity.opacity = opacity;
    });
    model._hciHybridProxySuppressed = false;
    delete model._hciHybridProxyOpacityState;
    return true;
  } catch (_) {
    return false;
  }
};
