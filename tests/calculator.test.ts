import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateExpression, formatNumber } from '../server/ai/calculator.js';

test('basic arithmetic and precedence', () => {
  assert.equal(evaluateExpression('2 + 3 * 4'), 14);
  assert.equal(evaluateExpression('(2 + 3) * 4'), 20);
  assert.equal(evaluateExpression('10 / 4'), 2.5);
  assert.equal(evaluateExpression('2 ^ 10'), 1024);
  assert.equal(evaluateExpression('-5 + 2'), -3);
  assert.equal(evaluateExpression('7 % 3'), 1);
});

test('functions and constants', () => {
  assert.equal(evaluateExpression('sqrt(144)'), 12);
  assert.equal(evaluateExpression('round(2.6)'), 3);
  assert.ok(Math.abs(evaluateExpression('sin(pi / 2)') - 1) < 1e-9);
  assert.ok(Math.abs(evaluateExpression('ln(e)') - 1) < 1e-9);
  assert.equal(evaluateExpression('1_000 + 24'), 1024);
});

test('compound interest expression', () => {
  const value = evaluateExpression('12500 * (1 + 0.065) ^ 8');
  assert.ok(Math.abs(value - 20762.5) < 200, `unexpected: ${value}`);
});

test('rejects unsafe or malformed input', () => {
  assert.throws(() => evaluateExpression('process.exit(1)'), /Unknown symbol/);
  assert.throws(() => evaluateExpression('1 / 0'), /Division by zero/);
  assert.throws(() => evaluateExpression('2 +'), /Unexpected end/);
  assert.throws(() => evaluateExpression('alert(1)'), /Unknown symbol/);
  assert.throws(() => evaluateExpression('1; 2'), /Unsupported character/);
  assert.throws(() => evaluateExpression('9'.repeat(600)), /too long/);
});

test('formats numbers for humans', () => {
  assert.equal(formatNumber(1024), '1024');
  assert.equal(formatNumber(0.30000000000000004), '0.3');
});
