# Room wall selection — iteration 4

## Why the bedroom selection could fail

The earlier room-loop solver required finite wall-run endpoints to touch within 0.75 m. That is brittle for real IFC plans: a doorway can occur at a room corner, and a continuous exterior wall can pass through a room corner into the adjacent room. The room boundary is defined by intersections of wall centrelines, not necessarily by the endpoints of IFC mesh sections.

## Changes

### Geometry (`src/utils/ifcWallRoomLoop.mjs`)

- Reconstructs a room from intersections between selected wall centrelines.
- A wall run may extend beyond the room corner or continue past it, as long as the two inferred corners lie within the run or within the configured 1.8 m end-extension allowance.
- Each selected wall run must cover the span between its two adjoining intersections. This avoids treating a wall that merely points toward the room as a valid boundary edge.
- Collinear IFC fragments remain merged across gaps up to 2.2 m.
- Supports continuous exterior walls / T-junctions, doorway openings at corners, split IFC sections, oblique rooms and polygonal rooms.
- Self-crossing and degenerate centreline polygons are rejected before inside-wall offsetting.
- The resulting room boundary is offset inward by half each wall's measured thickness.
- The source IFC GlobalIds are preserved on the authored room.

### Editor (`src/components/ParametricFloorPlanEditor.jsx`)

- Validation result and room name/type are shown before detailed wall lists.
- Grouped wall-run and individual wall-piece lists are collapsible.
- Users can remove a whole grouped run or one individual IFC piece without clearing the entire selection.
- Validation reports the wall-run count, area and maximum inferred corner extension when valid.

## Geometry tolerances

- Maximum gap between collinear selected fragments: 2.2 m.
- Maximum extension beyond a selected wall-run end to an inferred corner: 1.8 m by default.
- Adjacent line directions must differ by at least 12 degrees to form a corner.
- At least 3 wall runs are required; maximum 12 runs in one selection.

These are conservative defaults that still need calibration against the actual production IFCs. A very large tolerance can connect an incorrect neighbouring wall, so do not increase it blindly.

## Validation

- 109 targeted room, IFC sectioning, floor-plan, navigation and sketch-document tests passed.
- Added regression cases for a corner doorway, a continuous exterior wall at a T-junction, and a seven-fragment/four-run bedroom-like layout.
- TypeScript JSX parser accepted the updated React component; JavaScript utility and test files also parsed successfully.
- A production Vite build was not run because `node_modules` is absent from this extracted workspace. Run `npm ci` and `npm run build` locally before pushing.
- The actual `HCI_Test_1BHK.ifc` was not supplied with the screenshot, so this does not certify the exact bedroom geometry. It proves the revised solver handles the illustrated class of fragmented/corner-gap cases on controlled geometry.

## Suggested next improvement

Add an optional interior seed point: after selecting the wall runs, the user clicks inside the intended room. The preview must then confirm the computed polygon contains that point. This helps disambiguate neighbouring rooms where selected continuous exterior walls or partitions can form more than one plausible loop.
