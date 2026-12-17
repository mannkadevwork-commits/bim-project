# Room Registry V5 — one authoritative room definition

## What changed in the frontend

The project sketch document is now the canonical editable room registry from the moment IFC room analysis becomes ready. It no longer waits for `ParametricFloorPlanEditor` to open before importing the detected room records. Seeding is idempotent and the existing helper preserves saved 2D boundary overrides.

When a user changes an imported IFC room boundary in 2D:

- the room is classified as a 2D-authored override in Room Navigator;
- its saved sketch polygon is supplied to the floor-map room model;
- it is included in the ceiling-design room definitions;
- the old detected IFC polygon is removed from ceiling scope;
- a ceiling keyed to the old detector room is not inherited as if it matched the edited outline.

Unedited imported rooms remain imported IFC rooms. The UI should not report them as manually authored merely because their editable records have been seeded.

## Backend geometry issue identified

The current backend source has two paths that can publish an explicit `IfcSpace` profile even when it does not agree with the wall-derived room face:

1. `RoomPlanarGraph.applyExplicitSpaceGeometry` can append an explicit polygon as a standalone room when no wall face overlaps it.
2. `RoomTopologyReconstructor` selects an explicit space polygon whenever it has at least three points, without checking whether it matches the wall-constrained floor cells.

A malformed or convex-hull `IfcSpace` body envelope can therefore become a triangle while the wall-bounded floor face is rectangular. The backend patch adds two guards:

- standalone explicit footprints are only allowed when no wall axes exist at all; with wall geometry, they must corroborate a wall-derived face;
- topology reconstruction accepts an explicit polygon only when its area is at least 62% comparable to the cell region and it contains at least 78% of sampled walkable cells. Otherwise the wall-derived boundary is retained and a warning is emitted.

The thresholds are conservative initial values and should be checked against the actual IFC. A valid smaller semantic zone that maps to its own partitioned floor-cell region can still pass.

## Apply the frontend patch

Extract this archive into `xeo-kit-project/bim-viewer-app`, allowing the included `src/` files to overwrite the matching files.

## Apply the backend patch

After extracting the combined patch archive into `xeo-kit-project/bim-viewer-app`, run these commands from the repository root:

```powershell
git apply --check xeo-kit-project/bim-viewer-app/backend/explicit-ifc-footprint-validation.patch
```

Then apply it:

```powershell
git apply xeo-kit-project/bim-viewer-app/backend/explicit-ifc-footprint-validation.patch
```

The backend diff itself targets these backend files:

- `xeo-kit-project/ifc-render-app/compiler/navigation/RoomPlanarGraph.ts`
- `xeo-kit-project/ifc-render-app/compiler/navigation/RoomPlanarGraph.test.ts`
- `xeo-kit-project/ifc-render-app/compiler/navigation/RoomTopologyReconstructor.ts`
- `xeo-kit-project/ifc-render-app/compiler/navigation/RoomTopologyReconstructor.test.ts`

## Frontend verification performed

Passed 77 targeted tests:

```powershell
node --test src/components/ceilingScopeUtils.test.mjs src/utils/roomNavigationModel.test.mjs src/utils/sketchDocument.test.mjs src/utils/roomBoundaryFingerprint.test.mjs src/utils/ifcWallRoomLoop.test.mjs src/utils/parametricFloorPlan.test.mjs
```

Also passed JSX syntax parsing for `BIMViewer.jsx`, `RoomMapNavigator.jsx` and `CeilingDesignerModal.jsx`, plus `node --check` for the modified utility modules.

A Vite production build was attempted but could not start because this extracted frontend snapshot has no `node_modules` (`vite: not found`). The backend patch has not been applied to or executed against the actual backend worktree in this environment. The actual `HCI_Test_2BHK.ifc` / room-analysis JSON was not supplied, so the geometry change still requires validation against that model.

## Validation checklist before pushing

1. Open the project without opening the 2D editor first. Room Navigator should read the seeded room registry.
2. Open 2D, edit Room 3 to the correct polygon and save.
3. Return to 3D. Its map polygon and area should match the saved 2D outline, and it should be counted as a 2D-authored override.
4. Open Ceiling Designer. Room 3 should use the same outline, not the old detected triangle.
5. Regenerate the backend room analysis after applying the backend patch. Confirm the unmatched IFC footprint warning is visible where applicable and that the rectangular wall-derived face is retained.
6. Edit the room again and confirm a ceiling made from the old boundary is treated as stale.

Do not push until the actual IFC passes this check.
