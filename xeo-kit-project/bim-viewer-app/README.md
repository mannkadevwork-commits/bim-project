# HCI Editor Camera -> 360 Walkthrough Start View

This update passes the live editor camera into the interactive 360 walkthrough as its initial overview camera.

## Behavior

- When Start Render is pressed for a 360 walkthrough, the editor captures the current camera eye, look target, up vector, FOV and projection.
- The selected room ID and label are included when a room is active.
- The camera snapshot is attached to the walkthrough iframe URL as `editorCamera`.
- The walkthrough validates the payload and checks that the pose is reasonably close to the compiled GLB bounds.
- After the GLB and navigation scene load, the walkthrough sets its overview camera to the captured editor position and target.
- OrbitControls remain enabled, so the user can continue exploring from that starting view.
- If the payload is missing, invalid or outside the rendered model bounds, the walkthrough keeps its existing default overview camera.
- Walk mode and the existing navigation/tour behavior are not replaced.

## Files

- `src/BIMViewer.jsx`
- `src/components/RenderStudioModal.jsx`
- `src/pages/WalkthroughPage.jsx`
- `src/hooks/useWalkthroughEngine.js`
- `src/hooks/walkthrough/editorCameraPose.mjs`
- `src/hooks/walkthrough/editorCameraPose.test.mjs`

## Installation

Extract this ZIP into the frontend project root (the directory containing `package.json`) and allow the files above to replace their matching paths.

## Verification

Run:

```powershell
node --test src/hooks/walkthrough/editorCameraPose.test.mjs
npm run build
npm run dev
```

The six new camera-pose tests pass. The Vite build was not run successfully in the preparation environment because the uploaded workspace does not have the Vite executable installed; run the build after dependencies are installed locally.
