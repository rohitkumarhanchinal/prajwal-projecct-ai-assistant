'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../netlify/functions/lib/ai');

describe('AI Provider & Setup Handling', () => {
  const envBackup = {};
  const keysToManage = [
    'AZURE_OPENAI_ENDPOINT',
    'AZURE_OPENAI_API_KEY',
    'AZURE_OPENAI_DEPLOYMENT_NAME',
    'AZURE_OPENAI_API_VERSION',
    'GEMINI_API_KEY',
    'GEMINI_MODEL',
    'OPENAI_API_KEY',
    'N8N_WEBHOOK_URL',
  ];

  beforeEach(() => {
    for (const k of keysToManage) {
      envBackup[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of keysToManage) {
      if (envBackup[k] !== undefined) {
        process.env[k] = envBackup[k];
      } else {
        delete process.env[k];
      }
    }
  });

  it('reports SETUP REQUIRED when no AI provider credentials are configured', () => {
    const status = ai.getAiStatus();
    assert.equal(status.configured, false);
    assert.equal(status.provider, 'none');
    assert.equal(status.label, 'SETUP REQUIRED');
    assert.ok(status.setupInstructions.includes('AZURE_OPENAI_ENDPOINT'));
    assert.ok(status.setupInstructions.includes('GEMINI_API_KEY'));
  });

  it('throws a 503 setupRequired error instead of returning simulated answers when unconfigured', async () => {
    await assert.rejects(
      async () => {
        await ai.generateAiReply({ prompt: 'Hello JARVIS' });
      },
      err => {
        assert.equal(err.setupRequired, true);
        assert.equal(err.statusCode, 503);
        assert.match(err.message, /AI Provider Setup Required/i);
        return true;
      }
    );
  });

  it('detects Azure OpenAI when Azure env vars are present and validates missing fields', async () => {
    process.env.AZURE_OPENAI_API_KEY = 'placeholder-key';
    assert.equal(ai.detectProvider(), 'azure_openai');

    await assert.rejects(
      async () => {
        await ai.generateAiReply({ prompt: 'Test Azure' });
      },
      err => {
        assert.match(err.message, /AZURE_OPENAI_ENDPOINT/);
        assert.match(err.message, /AZURE_OPENAI_DEPLOYMENT_NAME/);
        return true;
      }
    );
  });

  it('sanitizes secret keys from error messages', () => {
    const raw = 'Request failed for https://example.com?key=SECRET123 with api-key: MYSECRET and Bearer TOK456';
    const sanitized = ai.sanitizeErrorMessage(raw);
    assert.equal(sanitized.includes('SECRET123'), false);
    assert.equal(sanitized.includes('MYSECRET'), false);
    assert.equal(sanitized.includes('TOK456'), false);
    assert.ok(sanitized.includes('[REDACTED]'));
  });
});
