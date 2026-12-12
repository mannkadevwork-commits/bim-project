# Room definition by selecting wall segments

## User workflow

1. Open the Parametric Floor Plan Editor (2D editor).
2. Choose **Define room** under Drawing tools.
3. Click the wall pieces that enclose one room. Imported IFC walls and authored straight walls can both be selected. Selected pieces are highlighted orange.
4. Collinear pieces are automatically grouped into wall runs. Doorway gaps and other short breaks on the same straight run are bridged up to the configured 2.2 m fragment gap.
5. When the selected runs form a closed polygon, review the green inside-boundary preview and clear area.
6. Enter the room name and type, then choose **Create named room**.
7. Click a selected wall again or use **Clear wall selection** to correct the selection.

The workflow is not limited to four walls. Three or more wall runs can define a polygonal room, and rooms with more than four sides are supported (up to 12 detected wall runs in one selection).

## Geometry approach

- Estimates each selected wall section's plan-view centreline and thickness using a principal-axis fit over the section points.
- Accepts short wall fragments, then groups selected fragments when their axes are nearly parallel, their centreline offsets are small, and the gap between their projected intervals is within the configured tolerance.
- Combines each collinear group into one longer wall run. This handles multiple IFC elements along one wall and separate section paths around a doorway.
- Finds a connected cycle using the ordered endpoints of the resulting wall runs. It does not force the room into an axis-aligned rectangle.
- Intersects adjacent wall centrelines to calculate the actual room corners, offsets the walls inward by half their measured thickness, and validates the resulting polygon for degeneracy and self-intersection.
- Persists all selected IFC GlobalIds (and stable synthetic IDs for authored parametric walls) on the manual sketch room, along with derivation diagnostics.
- If the selected IFC GlobalIds match one detected room unambiguously, the authored boundary replaces that detected boundary in room navigation rather than creating a duplicate.
- The original IFC geometry is never modified.

## Current tolerances and limits

- Collinear direction tolerance: 8 degrees.
- Collinear centreline offset: 0.24 m minimum, or a thickness-based allowance when larger.
- Maximum gap bridged between selected collinear wall fragments: 2.2 m.
- Maximum corner gap between adjacent wall runs: 0.75 m.
- Maximum detected sides in one room selection: 12.
- Maximum selected source wall pieces: 40.

These are practical defaults, not universal IFC guarantees. Actual IFC geometry should be checked before production use, especially for curved walls, unusually thick walls, walls with deep recesses, or adjacent parallel partitions.

## Files changed for this iteration

- `src/components/ParametricFloorPlanEditor.jsx`
- `src/utils/ifcWallRoomLoop.mjs`
- `src/utils/ifcWallRoomLoop.test.mjs`

## Validation performed

- 113 tests were run across IFC mesh sectioning, IFC plan extraction, wall adoption, wall-loop derivation, parametric wall/floor-plan operations, room navigation, sketch documents, room contents and editor layout state. 112 passed; the sole failure in `ifcWallAdoption.test.mjs` also fails on the untouched uploaded baseline and is unrelated to this room-selection change.
- All 9 wall-room-loop tests passed, including doorway-gap bridging, multiple short fragments, a five-sided polygon, oblique rooms, room-area offsetting and persistence of every selected wall identity.
- TypeScript's JSX parser accepted `ParametricFloorPlanEditor.jsx` with no syntax diagnostics.
- A production Vite build could not be run in this environment because the uploaded workspace has no installed `vite` executable (`vite: not found`). Run `npm ci` and `npm run build` locally after applying the files.

## Scope note

This change improves manual room-boundary authoring. It does not repair every underlying automatic IFC room detector or source mesh-sectioning issue. It also does not yet infer hidden, unselected walls: users must select the wall pieces that form the room boundary. Curved wall-loop reconstruction remains unsupported by this straight-wall axis method.
