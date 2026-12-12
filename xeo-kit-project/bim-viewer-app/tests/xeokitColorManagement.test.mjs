import test from 'node:test';
import assert from 'node:assert/strict';
import { configureXeokitColorOutput } from '../src/engine/utils/xeokitColorManagement.js';

test('enables linear-to-display gamma output by default', () => {
  let redraws = 0;
  const scene = { glRedraw() { redraws += 1; } };

  const result = configureXeokitColorOutput(scene);

  assert.equal(result.gammaOutput, true);
  assert.equal(result.gammaFactor, 2.2);
  assert.equal(scene.gammaOutput, true);
  assert.equal(scene.gammaFactor, 2.2);
  assert.equal(redraws, 1);
});

test('supports an explicit opt-out for A/B comparison', () => {
  const scene = { glRedraw() {} };

  const result = configureXeokitColorOutput(scene, {
    enabled: false,
    gammaFactor: 2.4,
  });

  assert.equal(result.gammaOutput, false);
  assert.equal(result.gammaFactor, 2.4);
});

test('rejects missing scenes and invalid gamma factors', () => {
  assert.throws(() => configureXeokitColorOutput(null), /Scene is required/);
  assert.throws(
    () => configureXeokitColorOutput({ glRedraw() {} }, { gammaFactor: 0 }),
    /positive finite number/,
  );
});
