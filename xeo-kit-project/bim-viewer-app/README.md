# HCI Camera Docking and Room Orbit Update

Replace the files in your project while preserving their paths:

- `src/components/RoomWorkspaceNavigator.jsx`
- `src/engine/cameraCommandBus.mjs`

## Camera workspace

- Drag the navigator from any non-button area of its header.
- Release near the left, right, top, or bottom workspace edge to dock it there.
- Release away from an edge to keep it freely floating.
- Use the dock button to return it to the right-side dock.
- The panel is raised above editor side panels while floating or docked.

## Room camera controls

- Room selection continues to establish the initial room-centred camera target.
- Mouse orbit remains enabled unless Lock rotation is enabled in Camera settings.
- Lock movement independently disables pan and zoom.
- Movement speed now also adjusts native mouse and keyboard rotation sensitivity, as well as the mini 3D preview controls.
- The existing room boundary and Walk mode behavior are preserved.

## Validation

The camera command bus test passes. The combined existing room camera test suite still has two unrelated pre-existing failures: one room pitch assertion and one test fixture missing `focusAABB`. A production Vite build could not be run because Vite is not installed in this environment.
