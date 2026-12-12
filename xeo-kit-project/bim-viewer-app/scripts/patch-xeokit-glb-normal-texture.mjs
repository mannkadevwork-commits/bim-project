import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { patchXeokitNormalTextureField } from '../src/engine/assets/xeokitNormalTexturePatch.mjs';
import { patchXeokitCubeTextureLifecycle } from '../src/engine/assets/xeokitCubeTextureLifecyclePatch.mjs';

const projectRoot = process.cwd();
const packagePath = path.join(projectRoot, 'node_modules', '@xeokit', 'xeokit-sdk', 'package.json');
const cubeTexturePath = path.join(
  projectRoot,
  'node_modules',
  '@xeokit',
  'xeokit-sdk',
  'src',
  'viewer',
  'scene',
  'lights',
  'CubeTexture.js',
);
const loaderPath = path.join(
  projectRoot,
  'node_modules',
  '@xeokit',
  'xeokit-sdk',
  'src',
  'plugins',
  'GLTFLoaderPlugin',
  'GLTFSceneModelLoader.js',
);

const sdkPackage = JSON.parse(await readFile(packagePath, 'utf8'));
if (sdkPackage.version !== '2.6.114') {
  throw new Error(
    `[HCI] GLB normal-map patch supports @xeokit/xeokit-sdk 2.6.114 only; found ${sdkPackage.version}. No files were changed.`,
  );
}

const [loaderOriginal, cubeTextureOriginal] = await Promise.all([
  readFile(loaderPath, 'utf8'),
  readFile(cubeTexturePath, 'utf8'),
]);

// Calculate both patches before writing either file. If the installed SDK has
// an unexpected source layout, installation fails without a partial patch.
const normalResult = patchXeokitNormalTextureField(loaderOriginal);
const cubeResult = patchXeokitCubeTextureLifecycle(cubeTextureOriginal);

if (normalResult.changed) {
  await writeFile(loaderPath, normalResult.source, 'utf8');
  console.info(`[HCI] Fixed xeokit GLB normal-map binding (${normalResult.replacements} field reference(s)).`);
} else {
  console.info('[HCI] xeokit GLB normal-map binding is already correct.');
}

if (cubeResult.changed) {
  await writeFile(cubeTexturePath, cubeResult.source, 'utf8');
  console.info('[HCI] Added cancellation guards for late xeokit cubemap image callbacks.');
} else {
  console.info('[HCI] xeokit CubeTexture lifecycle guard is already installed.');
}
