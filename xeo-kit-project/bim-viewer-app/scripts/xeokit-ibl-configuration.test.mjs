import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sourcePath = path.resolve(here, '../src/engine/utils/glbStudioLighting.js');
const source = await readFile(sourcePath, 'utf8');

test('native environment uses LinearEncoding for irradiance and radiance', () => {
  assert.match(source, /import\s*\{\s*LinearEncoding\s*\}/);
  assert.match(source, /encoding:\s*LinearEncoding/);
  assert.doesNotMatch(source, /import\s*\{[^}]*sRGBEncoding/);
  assert.doesNotMatch(source, /encoding:\s*sRGBEncoding/);
});

test('native environment uses one six-face light map and one six-face reflection map', () => {
  assert.deepEqual(
    [...source.matchAll(/'((?:px|nx|py|ny|pz|nz))'/g)].map((match) => match[1]).slice(0, 6),
    ['px', 'nx', 'py', 'ny', 'pz', 'nz'],
  );
  assert.match(source, /getCubeFaces\('light'\)/);
  assert.match(source, /getCubeFaces\('reflection'\)/);
  assert.match(source, /new LightMap\(scene/);
  assert.match(source, /new ReflectionMap\(scene/);
});

test('maps are shared per Scene and do not allocate per GLB', () => {
  assert.match(source, /const lightingByScene = new WeakMap\(\)/);
  assert.match(source, /const existing = lightingByScene\.get\(scene\)/);
  assert.match(source, /lightingByScene\.set\(scene, installation\)/);
});

test('scene lights are not modified by the environment installer', () => {
  assert.doesNotMatch(source, /new\s+(AmbientLight|DirLight)/);
  assert.doesNotMatch(source, /\.intensity\s*=/);
});
