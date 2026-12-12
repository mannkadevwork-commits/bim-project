# HCI GLB material fidelity + loading performance patch

This patch is based on the supplied `frontend_build_08_12.zip` and the uploaded `Sala de jantar.glb`.

## What the inspection established

- The three uploaded copies of `Sala de jantar.glb` are byte-identical (27,983,992 bytes).
- The GLB contains embedded base-color images for the wood and beige linen, plus normal/specular images. The source asset is not missing its albedo textures.
- The GLB uses core metallic-roughness PBR plus `KHR_materials_specular`, `KHR_materials_ior`, and `KHR_materials_sheen`.
- xeokit 2.6.114's GLTF loader wrote `normalTextureId`, but `SceneModel.createTextureSet()` reads `normalsTextureId`. The normal map was therefore not connected through that loader path.
- The prior HCI patch also added neutral-grey 64/128px cubemap faces and treated them as a studio IBL. They are not a calibrated studio environment. Combined with xeokit's default directional lights, this can wash out glossy wood and pale fabric. This patch disables that cubemap setup instead of shipping fake lighting.

## Changes in this patch

1. Pin xeokit to the latest stable release at the time this patch was prepared: `2.6.114` (not the `2.6.115` beta line).
2. Patch xeokit's GLTF loader during `postinstall`:
   - sRGB encoding for base-color/emissive textures;
   - linear encoding for normal, occlusion, and metallic-roughness data textures;
   - use the correct `normalsTextureId` key expected by `SceneModel.createTextureSet()`;
   - apply glTF `normalTexture.scale` to the normal-map XY components before uploading the texture.
3. Keep the linear-to-display output conversion, but remove the uncalibrated grey IBL setup from the editor.
4. Retain the previous performance improvements:
   - serialize heavy GLB imports through a FIFO scheduler;
   - read GLB placement metadata with HTTP Range requests when the server supports them;
   - fall back safely when Range is unsupported or POSITION bounds are unavailable.

## Installation

1. Back up the current `bim-viewer-app` folder.
2. Extract this ZIP into the `bim-viewer-app` root, preserving the paths. Allow the supplied files to replace the matching files.
3. Remove the old placeholder IBL images if they exist:

   ```powershell
   Remove-Item -Recurse -Force .\public\assets\hci-glb-ibl -ErrorAction SilentlyContinue
   ```

4. Install dependencies so the postinstall patch runs:

   ```bash
   npm ci
   ```

5. Run the tests and production build:

   ```bash
   npm run test:glb-material-fidelity
   npm run build
   ```

6. Clear Vite's cache and start the editor:

   ```powershell
   Remove-Item -Recurse -Force .\node_modules\.vite -ErrorAction SilentlyContinue
   npm run dev
   ```

7. Remove the old dining-set instance from the project and reinsert it from the catalog. Existing already-loaded models do not get their GPU texture sets rebuilt by replacing source code.

## Verification checklist

- Table top must show the embedded brown wood base-color texture (not a flat grey surface).
- Chair upholstery must show the embedded beige linen texture.
- Wood normal-map strength must respect the GLB's `normalTexture.scale = 0.1`.
- Re-test IFC wall/floor colors because gamma output is a viewer-level display setting.
- Test one, three, and five GLB assets to verify responsiveness after serializing imports.

## Known limitation

xeokit's native material path does not fully implement all shading behavior from `KHR_materials_specular`, `KHR_materials_ior`, and `KHR_materials_sheen`. This patch corrects the core base-color/data-texture path and the missing normal-map binding, but those advanced extension effects can still differ from Three.js' glTF viewer. If the core maps are correct but the finish still differs materially, the next engineering task is a deliberate per-material extension adapter or renderer-level support—not another lighting guess.

## Validation performed here

- 14 Node tests passed (loader patch tests, descriptor Range tests, import scheduler tests, and color-output tests).
- Changed JavaScript files passed `node --check`.
- Full Vite build and real-browser visual regression were not run in this environment because the supplied source ZIP does not include `node_modules` or the running HCI browser session.
