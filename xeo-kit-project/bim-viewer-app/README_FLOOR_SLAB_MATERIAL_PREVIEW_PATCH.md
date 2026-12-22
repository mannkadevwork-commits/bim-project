# Floor / slab material preview patch (Xeokit)

## What this patch addresses

The video shows a floor/slab finish selected in the material palette, while the live Xeokit editor still displays the slab in its original white appearance. The finish appears in the later presentation/render output, so the persisted material definition and final-render path are not the first place to change. This patch targets the native IFC editor-preview overlay.

## Changes

1. **RTC coordinate parity with WebIFCLoaderPlugin**
   - Native IFC overlay vertices are passed through Xeokit's `worldToRTCPositions()` helper.
   - The returned RTC origin is assigned to the overlay `Mesh`, matching Xeokit's relative-to-center geometry contract.
   - This avoids uploading large IFC world coordinates as ordinary float vertex positions and causing the overlay to lose alignment/precision against the source slab.

2. **Source-model transform parity**
   - The overlay copies the source `SceneModel`'s current origin and current transform at the time the finish is applied.
   - Both calibration-style position/rotation/scale and an authored resize matrix are handled. A matrix takes precedence over stale TRS values, matching Xeokit's `Mesh` transform semantics.

3. **Triangle-derived overlay normals**
   - The native overlay no longer trusts packed WebIFC vertex normals for its small surface offset.
   - It derives a face normal from each transformed triangle's winding, consistent with the `autoNormals` path used by the IFC loader. This reduces cases where an inward packed normal offsets the finish into the original surface.

4. **Texture colour-space parity**
   - Albedo images use `sRGBEncoding`, consistent with the other editor material paths and the final renderer's base-colour treatment.

5. **Regression coverage**
   - Added Node tests for RTC rebasing, local-coordinate geometry, invalid input, triangle normals, calibration TRS, and resize matrices.

## Files in this ZIP

Copy these paths into the **frontend project root**, preserving the directory structure:

```text
src/engine/NativeIFCMaterialController.js
src/engine/nativeIFCMaterialGeometry.mjs
src/engine/nativeIFCMaterialGeometry.test.mjs
```

`NativeIFCMaterialController.js.diff` is included as a review aid; it is not required for installation.

## Apply the patch

1. Make a backup or commit your current frontend changes.
2. Extract this ZIP into the frontend project root and allow the `src/engine` file to be replaced.
3. From the frontend root, run:

```bash
node --test src/engine/nativeIFCMaterialGeometry.test.mjs
npm ci
npm run build
```

4. Start the frontend and open the same IFC project from the recording.
5. Select the same floor/slab and apply both a solid colour and a texture finish. Check the live editor viewport before opening Render Studio. Also try orbiting/zooming and applying the finish after any model calibration/resize operation.

## Validation status

- Regression tests: **6 passed, 0 failed**.
- JavaScript syntax checks: **passed**.
- Production Vite build: **not verified in the patching environment**. Dependency installation timed out there, leaving the Vite executable unavailable. Run the build commands above in the project environment.
- The actual IFC/GPU viewport still needs browser verification in your environment; a Node geometry test cannot fully validate a rendered frame.

## Scope / safety

- No backend files were changed.
- The saved material definition format and final-render pipeline were not changed.
- The patch changes native IFC editor-preview geometry/material setup. It does not rewrite IFC geometry or mutate the source IFC file.
