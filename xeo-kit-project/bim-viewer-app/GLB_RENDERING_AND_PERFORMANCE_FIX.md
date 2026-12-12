# HCI GLB Rendering + Import Performance Patch

## Purpose

Fix the dining-set GLB rendering mismatch in the HCI xeokit editor while reducing import-time main-thread and GPU upload spikes when users add several large GLB assets.

This patch is deliberately limited to the frontend `bim-viewer-app` package. It does not modify the original GLB files or reduce their source texture resolution.

## What the supplied asset shows

The uploaded `Sala de jantar.glb` is approximately 27.98 MB and contains:

- 11 meshes and 12 nodes.
- 6 embedded images and 6 materials.
- Wood base-color maps for the table and chair frames.
- Beige linen base-color map for the upholstery.
- Large normal and specular maps.
- `KHR_materials_specular`, `KHR_materials_ior` and `KHR_materials_sheen` extensions.

The six decoded images require approximately 93.4 MiB as uncompressed RGBA data. A full mipmap chain can bring that estimate to approximately 124.5 MiB for this one asset. These are memory estimates derived from image dimensions, not a measured GPU allocation. Several imported assets can therefore create significant decode/upload and GPU-memory pressure even when triangle counts are modest.

## Changes included

### 1. Stable xeokit dependency

- Pin `@xeokit/xeokit-sdk` to stable version `2.6.114`.
- Do not use the `2.6.115` beta prerelease for this patch.
- The SDK's loader source is patched at install time by the version-guarded script below.

### 2. Correct texture color-space semantics

`GLTFSceneModelLoader.js` currently creates imported textures with sRGB encoding regardless of their semantic use. The install-time patch changes this behavior:

- Base-color and emissive color textures use sRGB encoding.
- Normal, occlusion and metallic/roughness data textures use linear encoding.
- Textures are created lazily from material slots rather than eagerly creating unused texture definitions.
- A source texture referenced by more than one color-space category receives a separate xeokit texture object for each encoding.

The patch is applied to `node_modules/@xeokit/xeokit-sdk/src/plugins/GLTFLoaderPlugin/GLTFSceneModelLoader.js` by `scripts/patch-xeokit-gltf-colorspace.mjs` during `npm install` / `npm ci`.

The script is intentionally pinned to xeokit `2.6.114`. If the SDK version changes, re-check its upstream loader source before changing the guard.

### 3. Bundle the missing local studio environment maps

Add twelve local cubemap faces under:

`public/assets/hci-glb-ibl/`

- `light_px.png`, `light_nx.png`, `light_py.png`, `light_ny.png`, `light_pz.png`, `light_nz.png`
- `reflection_px.png`, `reflection_nx.png`, `reflection_py.png`, `reflection_ny.png`, `reflection_pz.png`, `reflection_nz.png`

These are low-resolution neutral studio maps authored as linear intensity values. `glbStudioLighting.js` now logs successful six-face map loads and performs same-origin HEAD checks so missing deployment assets are visible in the browser console.

### 4. Bound concurrent GLB imports

- Catalog GLB imports are queued with a concurrency limit of one per xeokit loader.
- The import slot is released when xeokit finishes the expensive parse/import phase; placement normalization can continue afterwards.
- This reduces simultaneous decode and texture-upload spikes without reducing the GLB's original visual resolution.

This does not cap the number of assets that can remain resident in GPU memory after loading. A separate memory-residency/LOD strategy may still be needed for very large scenes.

### 5. Avoid redundant descriptor downloads

The placement descriptor requests the GLB header and JSON chunk using HTTP Range when supported and when POSITION accessors contain min/max bounds. If the server ignores Range, the full response is reused instead of downloaded a second time. If the metadata is insufficient, the descriptor falls back to a full read.

## Known limitation — advanced material extensions

The supplied dining set uses `KHR_materials_specular`, `KHR_materials_ior` and `KHR_materials_sheen`. The patch above corrects core glTF texture color-space handling and supplies the missing environment maps, but it does **not** implement full shader support for these three advanced extensions in xeokit's SceneModel renderer.

Therefore, this patch should improve the wood/fabric base appearance and PBR lighting, but exact pixel-level parity with Three.js is not guaranteed. If the remaining differences are visually significant after the test, the next step is an HCI material-adapter layer or an explicitly scoped Three.js render path—not a blanket renderer replacement.

## Installation

1. Back up the current `bim-viewer-app` folder.
2. Extract this patch ZIP into the `bim-viewer-app` root, preserving the paths in the archive and allowing files to merge/replace.
3. Run `npm install` (or `npm ci`) in the `bim-viewer-app` root. The `postinstall` script applies the xeokit color-space patch.
4. Confirm the install console prints: `[HCI] Applied xeokit glTF texture color-space correction.`
5. Clear Vite's prebundle cache (PowerShell: `Remove-Item -Recurse -Force node_modules/.vite -ErrorAction SilentlyContinue`).
6. Run `npm run test:glb-performance`, then `npm run build`.
7. Restart Vite and remove/reinsert the dining-set GLB so it is loaded by the updated plugin.
8. Check the Network tab for all twelve `/assets/hci-glb-ibl/*.png` files. Each should return HTTP 200.

## Validation

Run:

```bash
npm run test:glb-performance
npm run build
```

The Node tests included with this patch cover the GLB load limiter, Range/fallback descriptor behavior, SDK patch transformation/idempotence and the twelve cubemap assets.

Then test in the browser:

- Dining set: wood grain and beige fabric appearance.
- Three, five and ten different furniture GLBs: input responsiveness and import queue behavior.
- Repeated placement of the same model, undo/redo, transforms, material override, save and reload.
- Large room/IFC scene with catalog furniture to check for interaction regressions.

Record Chrome Task Manager / DevTools memory and GPU memory where available. The Node test suite does not measure GPU memory or prove visual parity.

## Important distinction

The `performance: false` option appeared in some online xeokit documentation/examples, but the `2.6.114` loader implementation used by this patch does not consume that option as a material-rendering switch. This patch does not rely on it.
