# Room Editor Camera Controls Patch

## What this patch fixes

The room editor previously used `roomCameraMode: 'free'` for the constrained Room Focus state. This made the UI state ambiguous and left users without a reliable, visible way to release room-specific camera constraints while keeping the room workspace open.

This patch makes the camera modes explicit:

- **Room Focus** — orbit editing remains scoped to the selected room and uses the room-focus camera boundary.
- **Free Camera** — releases both the room-focus orbit boundary and first-person room boundary, switches back to orbit controls, and preserves the current camera eye/look pose and selected-room editing context.
- **Walk** — remains first-person navigation and can retain its room boundary lock.

Free Camera is available from the room workspace controls, room map navigator, the on-canvas mode banner, and the main viewport toolbar. The older Settings → Camera Navigation → Orbit path now calls the actual camera manager release method instead of only changing a React navigation flag.

## Apply

1. Make a backup or commit your current frontend working tree.
2. Extract this ZIP into the **frontend project root** (the directory containing `package.json`).
3. Preserve the included `src/...` folder structure and overwrite matching files.
4. Install dependencies normally and run your project build, for example:

   ```bash
   npm ci
   npm run build
   ```

## Files included

- `src/BIMViewer.jsx`
- `src/components/RoomMapNavigator.jsx`
- `src/components/RoomPropertiesPanel.jsx`
- `src/components/RightPanel.jsx`
- `src/components/ViewportToolbar.jsx`
- `src/engine/CameraManager.js`
- `src/engine/CameraManager.roomFocus.test.mjs`
- `src/engine/useBIMEngine.js`

`ROOM_EDITOR_CAMERA_PATCH.diff` is also included for reviewing the source-level changes against the supplied frontend archive.

## Verification performed

- Targeted Node test suite: **75 passed, 0 failed**.
- JSX/JavaScript syntax transpilation check passed for all 7 changed runtime files.
- A complete Vite production build was **not verified**: dependency installation (`npm ci --ignore-scripts`) timed out in this environment. Run `npm ci` and `npm run build` in your normal development environment before merging.

## Backend

No backend changes are required for this camera-state/UI issue. The patch is frontend-only and does not change the IFC/GLB processing pipeline or backend APIs.
