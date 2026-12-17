# 2D Room Boundary → Floor Map → Ceiling Integration

## What this update changes

The saved 2D room definition is now the canonical outline for the editor's room navigation map and generated ceilings.

### 1. Define a room with selected IFC wall runs

- Select the IFC wall fragments around the intended room. The selection can contain more than four fragments; collinear fragments and doorway gaps are grouped into wall runs.
- After a valid closed preview is available, choose **Pick a point inside this room** and click inside the highlighted region.
- The point anchors the authored room to the intended detected IFC room when one exists. This is especially useful when the selected wall edges are shared with a broader detected zone.
- Enter the room name and type, then create the room.
- The saved sketch room preserves the authored polygon, wall GlobalIds, interior anchor, and physical IFC context. The source IFC geometry is not rewritten.

### 2. Keep the floor map in sync

`BIMViewer.jsx` builds one `roomNavigationModel` from the detected IFC rooms and the saved sketch document. The floor map receives that model. A wall-loop or manually drawn area region that represents a detected IFC room replaces the old detected polygon in the map instead of being drawn on top of it. The authored room's exact `boundary` remains the displayed 2D region; the original IFC boundary is retained separately as `physicalRoomContext` for camera and physical-element operations.

### 3. Use the same boundaries for ceilings

`CeilingDesignerModal` now receives the authored room definitions from `roomNavigationModel`. After the backend ceiling analysis loads, the modal merges those 2D-authored rooms over the detected list. The room's authored `boundary` is the source passed to `buildCeilingDesign`; the broad physical IFC boundary is not substituted for it. Floor-scope creation therefore creates one ceiling per current room region, each with its own polygon and identity.

### 4. Avoid duplicate or stale ceilings

- Ceiling replacement prefers canonical authored room IDs. Two 2D rooms may share the same IFC navigation alias without replacing each other's ceiling.
- A legacy ceiling still keyed to a superseded IFC host can be replaced when the first authored room ceiling is applied.
- Every new ceiling stores a deterministic `roomBoundaryFingerprint` based on its polygon and holes.
- If the user later edits the 2D boundary, the saved ceiling is marked stale and is no longer rendered until regenerated from the updated room outline.

## Files in the patch

- `src/BIMViewer.jsx`
- `src/components/CeilingDesignerModal.jsx`
- `src/components/ParametricFloorPlanEditor.jsx`
- `src/components/ceilingScopeUtils.mjs` and its tests
- `src/engine/assets/ceilingRegistryValidation.mjs` and its tests
- `src/utils/ifcWallRoomLoop.mjs` and its tests
- `src/utils/roomBoundaryFingerprint.mjs` and its tests
- `src/utils/roomNavigationModel.mjs` and its tests
- `src/utils/sketchDocument.mjs`

## Validation performed

The focused test command completed successfully: **98 tests passed, 0 failed**.

JSX syntax transpilation passed for:
- `src/components/ParametricFloorPlanEditor.jsx`
- `src/components/CeilingDesignerModal.jsx`
- `src/BIMViewer.jsx`

A Vite production build was not run in this extracted workspace because `node_modules` is absent. The exact IFC file was also not attached to this turn, so runtime geometry still needs to be checked against the project IFC locally before deployment.

## Apply locally

Extract the patch archive into `bim-viewer-app`, preserving the `src/` folder structure and allowing the included files to overwrite their existing versions. Then run:

```powershell
node --test src/utils/ifcWallRoomLoop.test.mjs src/utils/roomNavigationModel.test.mjs src/components/ceilingScopeUtils.test.mjs src/utils/roomBoundaryFingerprint.test.mjs src/utils/sketchDocument.test.mjs src/utils/parametricFloorPlan.test.mjs src/utils/ifcSketchPlan.test.mjs src/engine/assets/ceilingRegistryValidation.test.mjs
npm run build
```

Finally, open the same IFC, define a room in 2D, confirm its interior point, then check that the 3D Room navigation map shows the authored room outline and that a ceiling created at room scope follows that same outline. Edit one vertex afterwards and confirm the old ceiling is hidden as stale until regenerated.
