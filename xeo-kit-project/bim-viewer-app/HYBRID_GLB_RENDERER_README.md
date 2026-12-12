# HCI Hybrid Furniture Renderer (Editor)

## What this changes

- xeokit remains the BIM renderer and interaction model for IFC, walls, rooms, measurements, clipping and model hierarchy.
- Catalogue GLBs are loaded by xeokit as texture-free DTX proxies. Their geometry/IDs remain available for BIM picking and transform logic, but xeokit does not create or upload a second GPU copy of the embedded furniture textures.
- Three.js loads the original GLB once per unique URL, shares the same decoded geometry/material/texture resources across instances, and renders authored materials after xeokit's final scene pass on the same canvas/WebGL context.
- The editor reuses the existing Presentation `LightingDirector` presets and authored-material preservation rules. It uses the same sRGB output, AgX tone mapping, day lighting preset and RoomEnvironment PMREM. Editor shadow maps are disabled by default to keep the frame budget bounded; therefore material appearance is shared, but furniture cast-shadows will not exactly match the Presentation page yet.
- One GLB source is parsed at a time in the Three.js renderer. AssetManager also keeps the xeokit import queue at concurrency 1.

## Enable

Add to `.env.local`:

```env
VITE_HCI_HYBRID_GLB_RENDERER=true
```

Restart Vite. If the renderer cannot initialize, the runtime flag remains false and AssetManager uses the native xeokit material path (so it does not skip textures).

## Install / validate

The project `postinstall` script patches the installed xeokit 2.6.114 GLTF loader with the optional `skipTextures` flag. It is idempotent and version-guarded. It also writes a generated capability marker; the editor only activates hybrid mode after the SDK patch succeeds.

```powershell
npm install
npm run test:hybrid-renderer
npm run build
npm run dev
```

The patch is intentionally strict: if xeokit changes the parser context or material assignment, installation fails with a specific message rather than silently installing a broken hybrid renderer.

## Performance design

1. One GPU owner for GLB textures: xeokit proxy imports skip GLTF texture-set creation/upload; Three.js owns authored PBR maps.
2. Shared URL cache: instances using the same `srcUrl` share one loaded GLTF resource set. The source is disposed only when its last instance is removed.
3. Bounded parsing: the catalog queue holds one import slot until xeokit proxy creation, placement normalization and the Three.js visual instance are all ready. The Three.js loader parses one distinct source at a time; identical source URLs share one cached Three.js resource set.
4. AssetManager registers each ready furniture GLB once; the renderer listens for xeokit model-unloaded events. Each frame it synchronizes only placed furniture models (not the entire IFC model registry). Matrices update only when the xeokit matrix changes; clipping planes are rebuilt only when their signature changes.
5. No editor shadow-map pass initially. Presentation retains its current quality/shadow behaviour. The editor uses the same Presentation day lighting profile and PMREM environment without a second shadow render.
6. Resource disposal: removing the last instance releases its group and shared source geometry/material/texture resources.

## Important rendering details

- Three.js and xeokit share the editor canvas and WebGL context. The overlay does not clear color or depth. xeokit's IFC depth therefore occludes furniture behind walls; Three writes the furniture depth so later objects also occlude correctly.
- The GLB proxy remains in xeokit for interaction and as a low-cost geometric depth/picking representation. DTX is requested for this untextured proxy.
- This still duplicates geometry between xeokit and Three.js, and the GLB is parsed once by each engine to build those two representations. It does **not** allocate a second GPU copy of embedded GLB textures in xeokit. Identical URLs share the Three.js source cache; xeokit still builds a proxy per placed instance. Measure CPU time and memory with 1/5/10 assets before production rollout. Both engines parse the GLB once for their respective representations; the serialized loading queue prevents those parses and uploads from overlapping across different catalog assets.
- The first target is the catalog GLB workflow. Main project GLB, native IFC isolation, GLB material preview and non-catalogue models retain their existing paths.
- This is an opt-in implementation. Disable it by setting `VITE_HCI_HYBRID_GLB_RENDERER=false` and restarting the app.

## Runtime diagnostics

The `useBIMEngine` actions expose `getHybridGLBDiagnostics()` with active instance count, pending loads, load failures, renderer draw calls/triangles, Three.js texture/geometry counts, shared-context status and the last composite-frame error.

Use the active BIM engine actions object and call `getHybridGLBDiagnostics()`. It reports registered instances, pending source loads, unique source URLs, render calls/triangles, GPU-side texture and geometry counts, and any composition error. The counters are reset immediately before the Three.js furniture pass so they represent that pass.

## Manual acceptance test

- Load the dining set. Wood grain and beige linen should match HCI Presentation materially (camera and room lighting are not identical).
- Place the same GLB twice: `uniqueSourceCount` should remain 1 in `getHybridGLBDiagnostics()`; Three.js shares one decoded geometry/material/texture set between those instances. xeokit still creates one lightweight DTX proxy per placement.
- Place 5 and 10 different furniture GLBs: verify the loading queue, no long main-thread stall, no WebGL context loss, and stable transform interaction.
- Hide the dining room / model: its Three overlay must disappear with the xeokit proxy.
- Move/rotate/resize an asset: the overlay must follow the xeokit model matrix.
- Place furniture behind a wall: IFC depth must hide the occluded part.
- Apply a material preview: source model visibility should hide the Three overlay while the preview mesh is active.
- Remove an asset: its GPU resources should be released when no other placed instance shares the URL.

Do not enable editor real-time shadows until the above tests pass and a target-device frame-time budget has been recorded.
