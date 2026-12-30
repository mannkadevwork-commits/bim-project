# HCI camera navigator update

Extract the ZIP into `xeo-kit-project/bim-viewer-app` (the folder containing `package.json`), preserving the `src/` paths.

## Changes

- The 3D room preview now mirrors the editor camera's actual eye, look target, up vector, projection and zoom instead of using a fixed preview distance.
- In the 3D preview: left-drag orbits, Shift + drag / middle-button drag / right-button drag pans, and the mouse wheel zooms the main editor camera.
- Pan keeps the room camera target within the active room polygon. Rotation, movement and view locks continue to be respected.
- Camera pose updates are reflected in the preview and floor-plan marker at a smoother update interval.
- The Camera & Floor Plan panel can be dragged by its grip, floated anywhere in the editor, or docked beside the Properties panel. Its last layout is saved locally in the browser.
- Room selection, Room Edit, Walk, room-plan and room-camera actions no longer force the Properties panel open. Explicit asset selection and the manual Properties reopen control retain their existing behavior.
- The main top deck and Walk camera implementation are not redesigned.

## Interactions

- **Left-drag:** orbit the selected room camera.
- **Shift + drag, middle-drag or right-drag:** pan the selected room camera.
- **Mouse wheel:** zoom the selected room camera.
- **Navigator grip:** drag the panel; release near the right edge to dock.
- **Dock icon:** return the panel beside Properties.

## Focused tests

From `xeo-kit-project/bim-viewer-app`:

```powershell
node --test src/engine/cameraCommandBus.test.mjs src/engine/cameraCommandBus.controls.test.mjs src/engine/cameraCommandBus.focus.test.mjs src/engine/cameraCommandBus.roomCamera.test.mjs src/engine/cameraCommandBus.walkCamera.test.mjs src/engine/roomCameraGeometry.editing.test.mjs src/engine/roomWalkCamera.test.mjs src/engine/roomVisibilityModel.test.mjs src/engine/roomVisibilityRuntime.test.mjs src/engine/roomWallCutaway.test.mjs src/engine/roomWallAttachments.test.mjs src/engine/roomFloorVisibility.test.mjs
node --test --test-name-pattern="room preview|room edit camera defaults|unlocking re-enables|lock and unlock toggles" src/engine/CameraManager.roomCamera.test.mjs
```

The focused tests above passed in the patch workspace. The full Vite build was not run because dependency installation did not complete in the patch workspace. The uploaded baseline also contains unrelated pre-existing test failures: a camera pitch expectation / missing `focusAABB` assertion in `CameraManager.roomCamera.test.mjs`, and an import of the nonexistent `findRoomCornerCameraPoint` export in `roomCameraGeometry.movement.test.mjs`.
