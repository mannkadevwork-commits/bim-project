import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(testDirectory, '../../..');
const assetDirectory = path.join(projectRoot, 'public', 'assets', 'hci-glb-ibl');
const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
const assetNames = [
  ...faces.map((face) => `light_${face}.png`),
  ...faces.map((face) => `reflection_${face}.png`),
];

const readPngDimensions = (filePath) => {
  const buffer = readFileSync(filePath);
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature must be valid');
  assert.equal(buffer.toString('ascii', 12, 16), 'IHDR', 'PNG must include an IHDR chunk');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
};

test('all twelve local xeokit studio cubemap faces are bundled', () => {
  for (const name of assetNames) {
    const filePath = path.join(assetDirectory, name);
    assert.ok(existsSync(filePath), `Missing ${path.relative(projectRoot, filePath)}`);
    assert.ok(statSync(filePath).size > 100, `${name} should not be an empty placeholder`);
  }
});

test('every studio cubemap face is square and power-of-two', () => {
  for (const name of assetNames) {
    const { width, height } = readPngDimensions(path.join(assetDirectory, name));
    assert.equal(width, height, `${name} must be square`);
    assert.ok(width > 0 && (width & (width - 1)) === 0, `${name} width must be power-of-two`);
  }
});
