# HCI xeokit GLB Color-Output Correction

## Why this patch exists

The latest comparison still shows the same GLB with a dark/desaturated tabletop and olive upholstery in HCI, while the standalone Three.js glTF viewer displays the expected warm wood and light fabric.

The newly uploaded GLB copies are byte-for-byte identical:
- SHA-256: `895e3855038372dd5ebcc7626d9c45e33c7cf3cb4b59cd384fc7107e2713a913`
- Size: 27,983,992 bytes
- 11 meshes, 12 nodes, 6 materials, 6 embedded images

The GLB includes wood and beige-linen base-color maps plus normal/specular maps. Its materials also use `KHR_materials_specular`, `KHR_materials_ior`, and `KHR_materials_sheen`.

## Root cause found in xeokit 2.6.114

The xeokit 2.6.114 `Viewer` constructor explicitly creates its Scene with:
- `gammaInput: true`
- `gammaOutput: false`

The GLTF loader samples sRGB textures into linear space. Xeokit's draw shader only applies its final linear-to-display conversion when `scene.gammaOutput` is enabled. With output conversion disabled, the final PBR result can appear too dark or desaturated compared with Three.js, which applies its display color-space conversion.

Note: passing `gammaOutput: true` to the `Viewer` constructor is not sufficient in this SDK version because the constructor hardcodes `gammaOutput: false` rather than forwarding the option. This patch sets `scene.gammaOutput` after Viewer creation.

## Files in this patch

- `src/engine/useBIMEngine.js` — enables the correct scene output conversion after the xeokit Viewer is constructed.
- `src/engine/utils/xeokitColorManagement.js` — helper that sets `scene.gammaOutput` and `scene.gammaFactor`, then requests a redraw.
- `tests/xeokitColorManagement.test.mjs` — tests enabled/default, opt-out, and invalid inputs.
- `.env.glb-color-output.example` — optional A/B switch.

## Installation

Extract this ZIP into the `bim-viewer-app` root, preserving paths and replacing `src/engine/useBIMEngine.js`.

This patch is intended to be layered on top of the previous xeokit 2.6.114 patch. It does not replace the existing GLB scheduler, Range descriptor, color-space loader patch, or IBL assets.

Run:
```bash
node --test tests/xeokitColorManagement.test.mjs
npm run build
```

Restart Vite and reload/reinsert the `Sala de jantar.glb`.

The new default is `VITE_XEOKIT_GAMMA_OUTPUT=true` unless the variable is explicitly set to `false`. No `.env` change is needed for the default.

## A/B testing

To restore the previous behavior:
```env
VITE_XEOKIT_GAMMA_OUTPUT=false
```
Restart Vite after changing the variable.

Compare:
1. Wood tabletop color and visible grain.
2. Beige fabric color and texture.
3. Existing IFC walls/floors and their colors.
4. Shadows and overall contrast.

## Scope and caveat

This change corrects the final color-space conversion. It does not add native xeokit shader support for the GLB's advanced specular, IOR, or sheen extensions. Those extensions mainly affect reflective/sheen response; exact pixel parity with Three.js may still require a dedicated xeokit material adapter or a Three.js-based GLB render path.

This patch is a controlled next step based on source inspection; browser visual verification is still required.
