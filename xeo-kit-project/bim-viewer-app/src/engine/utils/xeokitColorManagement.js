/**
 * Configures xeokit's final linear-to-display color conversion.
 *
 * GLTF base-color textures are sampled as sRGB and decoded to linear before
 * PBR lighting. The final framebuffer must then be encoded for display.
 *
 * Important: xeokit 2.6.114's Viewer constructor hardcodes
 * Scene.gammaOutput=false and does not forward a gammaOutput constructor
 * option, so this must be applied to the Scene after Viewer construction.
 */
export function configureXeokitColorOutput(
  scene,
  {
    enabled = true,
    gammaFactor = 2.2,
  } = {},
) {
  if (!scene) {
    throw new TypeError('A xeokit Scene is required to configure color output.');
  }

  const factor = Number(gammaFactor);
  if (!Number.isFinite(factor) || factor <= 0) {
    throw new RangeError(`gammaFactor must be a positive finite number; received ${gammaFactor}.`);
  }

  scene.gammaOutput = Boolean(enabled);
  scene.gammaFactor = factor;

  // DrawShaderSource includes gammaOutput in its program hash. Request a redraw
  // so xeokit recompiles the affected programs using the updated setting.
  if (typeof scene.glRedraw === 'function') {
    scene.glRedraw();
  }

  return {
    gammaOutput: scene.gammaOutput,
    gammaFactor: scene.gammaFactor,
  };
}
