'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../netlify/functions/lib/tools');

describe('Server-Side Tools Suite', () => {
  describe('Safe Calculator', () => {
    it('evaluates basic arithmetic expressions correctly', () => {
      assert.equal(tools.safeCalculate('2 + 3 * 4'), '14');
      assert.equal(tools.safeCalculate('(2 + 3) * 4'), '20');
      assert.equal(tools.safeCalculate('100 / 4 - 5'), '20');
      assert.equal(tools.safeCalculate('15 % 4'), '3');
      assert.equal(tools.safeCalculate('2 ^ 5'), '32');
    });

    it('handles decimal numbers and negative numbers', () => {
      assert.equal(tools.safeCalculate('10.5 + 4.5'), '15');
      assert.equal(tools.safeCalculate('-5 + 12'), '7');
      assert.equal(tools.safeCalculate('(-3) * (-4)'), '12');
    });

    it('normalizes Unicode math symbols (×, ÷, −)', () => {
      assert.equal(tools.safeCalculate('10 × 5 ÷ 2 − 3'), '22');
    });

    it('throws on division by zero', () => {
      assert.throws(() => tools.safeCalculate('10 / 0'), /Division by zero/i);
      assert.throws(() => tools.safeCalculate('10 % 0'), /Modulo by zero/i);
    });

    it('prevents exponent overflow attacks', () => {
      assert.throws(() => tools.safeCalculate('2 ^ 100'), /Exponent value too large/i);
    });

    it('rejects arbitrary code execution or identifiers', () => {
      assert.throws(() => tools.safeCalculate('process.exit()'), /Unexpected character|Unsupported token/i);
      assert.throws(() => tools.safeCalculate('alert(1)'), /Unsupported token/i);
      assert.throws(() => tools.safeCalculate('require'), /Unsupported token/i);
    });
  });

  describe('Open App Desktop Policy', () => {
    it('returns a clear disabled notice explaining web sandbox security', () => {
      const notice = tools.getOpenAppNotice('calculator');
      assert.equal(notice.disabled, true);
      assert.match(notice.message, /Desktop Application Launching is disabled in Web Deployment mode/i);
      assert.match(notice.reason, /Web browsers execute within a strict security sandbox/i);
    });
  });

  describe('Weather & Search Input Validation', () => {
    it('rejects empty weather queries', async () => {
      await assert.rejects(async () => {
        await tools.getWeather('');
      }, /Please enter a city or location name/i);
    });

    it('rejects empty search queries', async () => {
      await assert.rejects(async () => {
        await tools.searchWeb('   ');
      }, /Please enter a search query/i);
    });
  });
});
