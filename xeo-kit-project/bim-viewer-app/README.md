# HCI hybrid GLB proxy flash fix

## What causes the flash

This is a follow-on fix for the previously prepared **Hybrid GLB Rendering** patch.
In hybrid mode, Xeokit first imports a texture-free GLB proxy for BIM interaction,
then `ThreeGLBFurnitureRenderer.registerModel()` loads the authored GLB again in
Three.js. The white/flat frame is the Xeokit proxy being drawn while the second
GLB load and material/texture decode are still in progress.

## Prerequisite

The earlier **hybrid_glb_rendering_patch.zip** must already be applied, and the
runtime hybrid renderer must be enabled. This follow-on patch is based on the
`AssetManager.js` from that earlier patch; it is not a standalone replacement
for the hybrid renderer initialization in `useBIMEngine.js`.

## Changes

- `src/engine/assets/AssetManager.js`
  - Suppresses the temporary Xeokit proxy's opacity while Three.js loads the
    authored GLB.
  - Re-applies suppression after Xeokit creates child entities.
  - Restores the native proxy if the local texture-skip patch is missing,
    Three.js registration fails, or GLB loading/normalization fails.
- `src/engine/assets/hybridGLBProxyVisibility.mjs`
  - Stores and restores original model/entity opacity values.
  - Does not change visibility or pickability flags.
- `src/engine/assets/hybridGLBProxyVisibility.test.mjs`
  - Covers suppression, late-created entities, restoration and preserving
    visible/pickable flags.

## Apply

From the frontend project root, with the earlier hybrid-rendering patch already
applied:

```bash
git apply hybrid-glb-proxy-flash-fix.patch
```

Then copy these two new files from this ZIP into the matching paths:

- `src/engine/assets/hybridGLBProxyVisibility.mjs`
- `src/engine/assets/hybridGLBProxyVisibility.test.mjs`

Alternatively, replace `src/engine/assets/AssetManager.js` with the complete
updated file included in this ZIP, then copy the two new files above. Do not
replace `useBIMEngine.js` with this follow-on patch; it is unchanged here.

Keep the existing `VITE_HCI_HYBRID_GLB_RENDERER=true` setting from the earlier
patch. Restart Vite after applying the files.

## Browser verification

1. Confirm the console reports `[BIM Engine] Hybrid GLB renderer initialized`.
2. Place/reload the dining-set GLB. It should not show a white/flat Xeokit proxy
   before the authored Three.js version appears.
3. Confirm `[HCI Hybrid Renderer] Furniture ready` appears for the asset.
4. Test select/pick, move, rotate, hide/show and room visibility.
5. Confirm the original materials remain after refresh and project reload.

If Three.js fails or the local Xeokit texture-skip patch is absent, the code
restores the original Xeokit proxy opacity rather than leaving the asset hidden.
Xeokit's documented model opacity is a `[0..1]` factor that multiplies rendered
fragment alpha; this patch uses that appearance control and leaves `visible` and
`pickable` unchanged.

## Validation performed

- `node --check` passed for `AssetManager.js` and the helper module.
- 12 Node tests passed across proxy visibility, hybrid renderer configuration,
  and GLB load scheduling.
- A production Vite build and browser/WebGL acceptance test were not run here:
  the uploaded archive did not include `node_modules`, `.env` files, or the
  machine-specific Xeokit postinstall patch. Validate against the exact local
  Xeokit build before considering this fully verified.
