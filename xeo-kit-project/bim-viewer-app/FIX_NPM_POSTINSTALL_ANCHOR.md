# HCI xeokit postinstall hotfix

## Why `npm install` failed

The previous postinstall patch looked for one exact import line:

```js
import { sRGBEncoding } from "../../viewer/scene/constants/constants.js";
```

Your installed xeokit 2.6.114 source uses a different formatting/import-list shape, so the script stopped before it patched anything. This is a brittle string-anchor failure, not a Node.js 24 failure.

## Files to replace

Copy the two files from this ZIP into the `bim-viewer-app` root, preserving paths:

- `scripts/patch-xeokit-gltf-materials.mjs`
- `scripts/patch-xeokit-gltf-materials.test.mjs`

Overwrite the existing files when prompted.

## PowerShell commands

From:

`D:\manish_work\high-creation_project\xeo-kit-project\bim-viewer-app`

run:

```powershell
# Dependencies may already be installed despite the previous postinstall failure.
# This installs/reconciles them without invoking the failing lifecycle hook.
npm install --ignore-scripts

# Run the now-tolerant patch explicitly.
node scripts/patch-xeokit-gltf-materials.mjs

# Confirm patch-script tests.
node --test scripts/patch-xeokit-gltf-materials.test.mjs

# Build the frontend.
npm run build
```

After confirming these work, future normal `npm install` runs will use the fixed postinstall script.

## What changed

- Detects the constants import regardless of whitespace, combined named imports, or optional `.js` suffix.
- Adds only the missing `LinearEncoding` symbol; avoids duplicate imports.
- Handles LF and CRLF line endings for the loader call anchor.
- Gives a more actionable message if a later xeokit loader structure has genuinely changed.
- Keeps the existing xeokit version guard at 2.6.114.

The hotfix does not modify the GLB or remove textures.
