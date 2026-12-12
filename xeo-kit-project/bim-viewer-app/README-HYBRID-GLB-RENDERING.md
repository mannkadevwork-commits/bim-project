# HCI editor GLB rendering patch

This patch wires the existing Three.js furniture renderer into the active Xeokit editor lifecycle. It is intentionally opt-in.

## Files

- `src/engine/useBIMEngine.js`: initialize and dispose the shared-WebGL-context Three.js GLB renderer; activate the existing runtime feature gate only after successful initialization.
- `src/engine/assets/AssetManager.js`: retain the native Xeokit PBR fallback while using the custom texture-skip path, and log when the installed Xeokit patch does not confirm that textures were skipped.

## Enable only after verifying the local Xeokit patch

The current asset-loading code relies on a project-specific `skipTextures` option and the runtime marker `model._hciGLBTexturesSkipped`. These are not listed in the published GLTFLoaderPlugin load-parameter documentation. The uploaded frontend archive did not include the `scripts/` directory, so its install-time Xeokit patch could not be verified here.

After merging the two source files, inspect the actual repository's `scripts/patch-xeokit-glb-fidelity.mjs` and confirm it patches the installed `@xeokit/xeokit-sdk` 2.6.114 loader to support `skipTextures` and set `_hciGLBTexturesSkipped` on the loaded model.

Only after that check, add this to the frontend `.env.local` (or existing Vite env file):

```dotenv
VITE_HCI_HYBRID_GLB_RENDERER=true
```

Restart the Vite dev server after changing Vite environment variables.

## Browser acceptance checks

1. Load the same IFC project and add one textured GLB (start with the table/vase asset only).
2. In the console, confirm `[BIM Engine] Hybrid GLB renderer initialized` appears.
3. Confirm the model logs `[HCI Hybrid Renderer] Furniture ready` and `xeokitProxyTextures: 'disabled'`.
4. Confirm there is no warning saying the installed Xeokit loader did not confirm a texture-free proxy.
5. Check that the table/vase maps are visible, then orbit, zoom, select, move, hide/show, and reload the project. The Three.js overlay must follow the Xeokit model transform and remain occluded by IFC walls.
6. Compare the editor and final Presentation at the same camera angle and the same lighting preset. The editor hybrid renderer currently starts with the LightingDirector's `day` preset; the editor does not yet mirror the Presentation page's selected day/evening/night state.

If step 3/4 fails, remove the env variable or set it to `false`. The editor will return to its original native Xeokit GLB path. Do not compensate by changing global gamma, random material factors, or backface settings.

## Validation performed on this patch

- `node --check src/engine/useBIMEngine.js`
- `node --check src/engine/assets/AssetManager.js`
- 15 Node tests covering GLB descriptor, GLB transform, and hybrid-renderer feature-flag helpers passed.

A Vite production build and browser/WebGL acceptance test were not run because the uploaded archive did not include `node_modules`, the `scripts/` directory, or the GLB asset used in the screenshots.
