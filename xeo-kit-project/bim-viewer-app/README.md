# Floor Map Restore, Wardrobe Wall Alignment & Floor/Tiles Workflow

Incremental frontend patch for the HCI BIM editor. Extract into the frontend project root and preserve the `src/` paths.

## 1. Restore the single Camera & Floor Plan navigator

- The navigator remains available for an open project even before room analysis has completed.
- It no longer disappears solely because no room is selected.
- A `Camera map` button in the main viewport toolbar opens/closes the single navigator.
- Canonical authored room boundaries are preferred; detected IFC rooms are used while the canonical room model is syncing.
- If no room geometry is ready yet, the navigator still opens with a helpful empty state rather than silently disappearing.
- The floor-plan map is the default navigator view; the lightweight 3D room preview is a separate option.
- Room list/search, level selection, room visibility and camera navigation remain in this one window. No second floor map is mounted in the right inspector.

## 2. Contextual wall alignment for wardrobes and storage furniture

- Room resolution uses the selected asset's world AABB centre and position, preferring a valid saved room association. It does not require the user to enter Room Focus first.
- Wardrobes/robes, closets, cabinets, cupboards, storage units, beds and other supported categories receive a contextual wall-alignment action. Loose decor such as chairs, plants and lamps do not.
- The one-click manual wall-alignment action works even when continuous Smart Assist is switched off. It enables the placement validator only for that explicit action; room containment and collision checks remain enabled.
- The inspector displays a reason when the action cannot run because of transform restrictions, missing bounds or missing room geometry.

## 3. Dedicated Floor & Tiles workflow

- Selecting an IFC floor/slab opens a dedicated `Floor & Tiles` workflow in the contextual inspector.
- The workflow separates the selected surface, finish selection and tile texture layout controls.
- `Browse tiles` opens the left Materials catalogue in floor mode, filtering the catalogue to texture materials.
- Texture repeat/scale and UV direction are stored in the material definition and applied to the selected surface.
- `Top view` and `Change surface` shortcuts are available directly in the floor workflow.
- Applying a finish targets the selected surface, not every slab in the building.

## Current limits

The floor workflow currently implements texture repeat/scale and UV rotation. It does **not** yet implement physical tile dimensions, grout width, named herringbone/brick laying geometry, per-tile mesh generation or a dedicated pattern renderer. Those need a separate tile-layout rendering milestone and browser/GPU validation. The current patch does not pretend texture-repeat controls are physical tile dimensions.

## Modified source paths

See `CHANGED_FILES.txt` for the complete list. No backend changes or new npm dependencies are required.

## Local verification

Run from the frontend root:

```bash
npm ci
npm run build
node --test src/engine/assets/assetRoomContext.test.mjs src/engine/assets/smartObjectEditing.test.mjs src/engine/floorTileMaterial.test.mjs src/engine/roomNavigatorData.test.mjs
```

Focused tests pass **46/46**. The complete `.test.mjs` suite reports **381 passed, 4 failed**. The four failing checks in this source snapshot are:
- Two checks for absent `public/assets/hci-glb-ibl/light_px.png` cubemap assets.
- `src/engine/roomCameraGeometry.movement.test.mjs` imports `findRoomCornerCameraPoint`, which is not exported by `roomCameraGeometry.js` in this snapshot.
- `src/utils/ifcWallAdoption.test.mjs` fails its opening-relationship assertion.

JS/JSX syntax parsing passed for all 14 modified JS/JSX files. The production Vite build and live Xeokit GPU rendering have not been run in this environment.
