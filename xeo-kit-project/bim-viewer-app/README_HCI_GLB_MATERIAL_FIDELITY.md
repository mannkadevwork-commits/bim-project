# HCI GLB material-fidelity correction — xeokit 2.6.114

## Scope

This patch keeps the HCI editing viewport on **native xeokit**. It does not add a second renderer, a second canvas, another copy of furniture geometry, or any per-asset environment maps.

It patches the installed xeokit **runtime distribution bundles**:

- `node_modules/@xeokit/xeokit-sdk/dist/xeokit-sdk.es.js` (Vite's `module` entry)
- `node_modules/@xeokit/xeokit-sdk/dist/xeokit-sdk.cjs.js` (CommonJS entry)

This distinction matters: editing only `node_modules/@xeokit/xeokit-sdk/src/...` does not guarantee Vite uses those files. xeokit's v2.6.114 package metadata points the browser module entry at `dist/xeokit-sdk.es.js`.

## What the source comparison found

The reference in the screenshots is Don McCurdy's `three-gltf-viewer`, using Three.js r176. Its default viewer configuration is visible in `src/viewer.js` and `src/environments.js`:

- `RoomEnvironment` converted to a PMREM environment map
- `LinearToneMapping`, exposure `1.0`
- white ambient light intensity `0.3`
- white directional light intensity `0.8 * Math.PI` (about `2.513`)
- directional light follows the camera
- environment background disabled by default

The relevant reference source files are:

- https://github.com/donmccurdy/three-gltf-viewer/blob/main/src/viewer.js
- https://github.com/donmccurdy/three-gltf-viewer/blob/main/src/environments.js
- https://github.com/mrdoob/three.js/blob/r176/examples/jsm/loaders/GLTFLoader.js

The uploaded `Sala de jantar.glb` has these material settings:

- `Madeira.001` and `Madeira.002`: base-colour wood texture, normal map with `scale: 0.1`, roughness `0.2`, IOR `1.45`, and `KHR_materials_specular`.
- `Estofado`: base-colour fabric texture, normal map, roughness `0.98`, and `KHR_materials_sheen`.
- `MatJarro`: no textures; green `baseColorFactor` `[0.024403369, 0.07190083, 0.03511138, 1]`, metallic `0`, roughness `0.5`.

The xeokit v2.6.114 source/bundle had four relevant differences:

1. The GLTF loader wrote `normalTextureId`, while `SceneModel.createTextureSet()` reads `normalsTextureId`. The normal map could therefore be omitted from the texture set.
2. xeokit's PBR normal-map shader sampled the normal map at full strength and did not apply glTF's `normalTexture.scale`. For this table, that means using `1.0` instead of the authored `0.1`, which overstates the fine horizontal wood-grain normal detail.
3. xeokit's PBR shader hardcoded dielectric specular reflectance as `0.16`. The GLB's IOR `1.45` implies normal-incidence F0 `((1.45 - 1) / (1.45 + 1))²`, about `0.0337`, before the specular factor. The hardcoded value is much stronger and contributes to excessive highlights.
4. A glTF metallic-roughness material without texture maps did not receive a texture set. xeokit's `SceneModel.createMesh()` can then select the DTX flat-colour path for that untextured triangle mesh. `MatJarro` is exactly this case. The patch creates xeokit's default texture set for core glTF PBR materials even when they have no maps, keeping those materials on the VBO/PBR path without disabling DTX for IFC geometry globally.

The patch also assigns sRGB encoding to colour maps and linear encoding to normal/occlusion/metallic-roughness data maps, as specified by glTF. It handles the rare case where one glTF texture is reused in both colour and data roles by creating a texture object per encoding role.

## Exact changes

1. Fixes `normalTextureId` to `normalsTextureId`.
2. Carries each material's `normalTexture.scale` into its xeokit texture set and scales the X/Y normal-map components before normalization.
3. Converts glTF IOR/specular factors to a dielectric F0 value and passes that value to the PBR shader instead of using the hardcoded value.
4. Classifies core glTF texture uses as sRGB or linear before upload.
5. Ensures untextured `pbrMetallicRoughness` materials get a default xeokit texture set, avoiding the DTX flat-colour route for those GLB materials.
6. Prevents late `CubeTexture` image callbacks from uploading into a texture after the xeokit component has been destroyed. This avoids the React StrictMode teardown race seen in the browser console.

No light intensity, exposure, gamma, Uffizi map, IFC material, or GLB file is changed by this patch. That keeps this a controlled material-pipeline correction rather than another scene-wide lighting experiment.

## Installation (PowerShell)

Extract the ZIP into the parent folder of `bim-viewer-app` (for example, `xeo-kit-project`) so the `bim-viewer-app/scripts/` files merge into your existing app. Alternatively, open the ZIP and copy the contents of its top-level `bim-viewer-app` folder into your app root.

First update the package lifecycle command without replacing any other dependencies or scripts:

```powershell
node scripts/configure-xeokit-glb-fidelity.mjs
```

Then run:

```powershell
npm install
npm run test:xeokit-glb-fidelity
npm run build
npm run dev
```

`npm install` runs the new `postinstall` patcher. It verifies that the installed SDK is exactly `2.6.114`, checks both runtime bundles before writing either, and saves original backups as `*.hci-backup`.

To run the patcher manually:

```powershell
node scripts/patch-xeokit-glb-fidelity.mjs
```

To restore the original runtime bundles:

```powershell
Copy-Item .\node_modules\@xeokit\xeokit-sdk\dist\xeokit-sdk.es.js.hci-backup .\node_modules\@xeokit\xeokit-sdk\dist\xeokit-sdk.es.js -Force
Copy-Item .\node_modules\@xeokit\xeokit-sdk\dist\xeokit-sdk.cjs.js.hci-backup .\node_modules\@xeokit\xeokit-sdk\dist\xeokit-sdk.cjs.js -Force
```

A subsequent `npm install` will apply the patch again while the updated `postinstall` entry remains in `package.json`.

## Browser validation

Keep the native xeokit editor path active:

```env
VITE_HCI_HYBRID_GLB_RENDERER=false
```

Do not change exposure or environment intensity during this test. Remove the existing dining set and reinsert the original GLB so it is loaded by the patched runtime bundle.

Check these specific results:

1. Wood tabletop: the fine horizontal white streaking should reduce because the normal-map scale is `0.1`, not `1.0`.
2. Vase: its original green base-colour factor should render on the PBR path instead of the DTX flat-colour path.
3. Chair fabric: base colour and normal map continue to load; its authored sheen is still not fully reproduced by native xeokit.
4. Browser console: no late-cubemap `texImage2D` / `generateMipmap` errors after a Viewer is destroyed and recreated.
5. IFC: normal DTX optimisation remains enabled for geometry that has no glTF PBR texture set.

## Known limitations

- This patch implements the **scalar** IOR/specular response used by the supplied wood materials. It does not implement arbitrary spatial `KHR_materials_specular.specularTexture` or RGB `specularColorTexture` sampling in xeokit's shader. In this GLB, the specular texture's alpha is constant/fully opaque, so the scalar factor is sufficient for the supplied wood material.
- `KHR_materials_sheen` is still not implemented in xeokit's native PBR shader. The chair upholstery may therefore remain different from Three.js until a separate sheen lobe is implemented and tested.
- The reference viewer's `RoomEnvironment` + PMREM is not identical to xeokit's LightMap/ReflectionMap pipeline. This patch intentionally does not change the current IBL or lighting values. First validate the normal map, dielectric response, and solid-colour PBR path; then calibrate lighting separately against the reference.
- The automated tests validate patch transformations and version guards. They do not replace a Vite production build or visual test in the user's browser.

## Why these corrections follow the glTF specification

The Khronos glTF 2.0 specification requires normal textures to use linear transfer, defines `normalTexture.scale` as scaling the X/Y components before normalization, requires base-colour textures to use sRGB, and defines the default dielectric reflectance as `0.04` for non-metals:

- https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html
- https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#reference-material-normaltextureinfo
