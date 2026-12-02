'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const https = require('https');
const { EventEmitter } = require('node:events');
const ai = require('../netlify/functions/lib/ai');
const db = require('../netlify/functions/lib/db');
const { handler } = require('../netlify/functions/api');

describe('AI Provider, Visitor Key & Setup Handling', () => {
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
    db._resetForTest();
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

  it('reports SETUP REQUIRED when no server credentials are configured', () => {
    const status = ai.getAiStatus();
    assert.equal(status.configured, false);
    assert.equal(status.provider, 'none');
    assert.equal(status.keySource, 'none');
    assert.equal(status.label, 'SETUP REQUIRED');
    assert.ok(status.setupInstructions.includes('Use my own API key'));
  });

  it('reports shared key source when server environment credentials are configured', () => {
    process.env.GEMINI_API_KEY = 'server-placeholder-key';
    const status = ai.getAiStatus();
    assert.equal(status.configured, true);
    assert.equal(status.provider, 'gemini');
    assert.equal(status.keySource, 'shared');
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

  it('validates visitor AI provider selection and required fields', () => {
    assert.throws(
      () => ai.validateVisitorAiConfig({ enabled: true, provider: 'unknown_vendor', apiKey: 'test-key-123' }),
      /Unsupported AI provider/i
    );

    assert.throws(
      () => ai.validateVisitorAiConfig({ enabled: true, provider: 'openai', apiKey: '   ' }),
      /API key is required/i
    );

    assert.throws(
      () =>
        ai.validateVisitorAiConfig({
          enabled: true,
          provider: 'azure_openai',
          apiKey: 'test-azure-key',
          endpoint: 'http://insecure.openai.azure.com',
          deploymentName: 'gpt-4o-mini',
        }),
      /must use HTTPS/i
    );

    assert.throws(
      () =>
        ai.validateVisitorAiConfig({
          enabled: true,
          provider: 'azure_openai',
          apiKey: 'test-azure-key',
          endpoint: 'https://my-resource.openai.azure.com',
          deploymentName: '',
        }),
      /Deployment Name/i
    );

    const validAzure = ai.validateVisitorAiConfig({
      enabled: true,
      provider: 'azure_openai',
      apiKey: 'test-azure-key',
      endpoint: 'https://my-resource.openai.azure.com/',
      deploymentName: 'gpt-4o-mini',
    });
    assert.equal(validAzure.provider, 'azure_openai');
    assert.equal(validAzure.endpoint, 'https://my-resource.openai.azure.com');
    assert.equal(validAzure.apiVersion, '2024-08-01-preview');
  });

  it('ignores visitor aiConfig unless enabled is explicitly true', async () => {
    await assert.rejects(
      async () => {
        await ai.generateAiReply({
          prompt: 'Hello',
          aiConfig: { enabled: false, provider: 'openai', apiKey: 'visitor-key-should-be-ignored' },
        });
      },
      err => err.setupRequired === true
    );
  });

  it('sanitizes server and visitor secret keys from error messages', () => {
    const visitorKey = 'sk-visitor-998877665544';
    const raw = `Error calling https://api.example.com?key=GEMINI_SECRET with api-key: AZURE_SECRET, Bearer OPENAI_SECRET, and ${visitorKey}`;
    const sanitized = ai.sanitizeErrorMessage(raw, [visitorKey]);

    assert.equal(sanitized.includes('GEMINI_SECRET'), false);
    assert.equal(sanitized.includes('AZURE_SECRET'), false);
    assert.equal(sanitized.includes('OPENAI_SECRET'), false);
    assert.equal(sanitized.includes(visitorKey), false);
    assert.ok(sanitized.includes('[REDACTED]'));
  });

  it('uses visitor key for a single request without storing or returning it', async () => {
    const visitorSecret = 'sk-visitor-ephemeral-test-key-0001';
    const originalHttpsRequest = https.request;

    // Mock https.request to simulate OpenAI response without external network call
    https.request = (options, callback) => {
      const req = new EventEmitter();
      req.write = () => {};
      req.destroy = () => {};
      req.end = () => {
        const res = new EventEmitter();
        res.statusCode = 200;
        res.setEncoding = () => {};
        callback(res);
        res.emit(
          'data',
          JSON.stringify({
            choices: [{ message: { content: 'Real AI response using visitor key.' } }],
          })
        );
        res.emit('end');
      };
      return req;
    };

    try {
      // Register user and create conversation
      const regRes = await handler(
        {
          path: '/api/auth/register',
          httpMethod: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'visitor_tester', password: 'password123' }),
        },
        {}
      );
      const { token, user } = JSON.parse(regRes.body);

      const convRes = await handler(
        {
          path: '/api/conversations',
          httpMethod: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ title: 'Visitor Key Test' }),
        },
        {}
      );
      const conv = JSON.parse(convRes.body);

      // Send chat message with visitor aiConfig
      const chatRes = await handler(
        {
          path: `/api/conversations/${conv.id}/messages`,
          httpMethod: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            content: 'Hello with my own key',
            aiConfig: {
              enabled: true,
              provider: 'openai',
              apiKey: visitorSecret,
              model: 'gpt-4o-mini',
            },
          }),
        },
        {}
      );

      assert.equal(chatRes.statusCode, 201);
      assert.equal(chatRes.body.includes(visitorSecret), false, 'Response must never echo visitor API key');

      const parsedChat = JSON.parse(chatRes.body);
      assert.equal(parsedChat.assistant.content, 'Real AI response using visitor key.');
      assert.equal(parsedChat.keySource, 'visitor');

      // Verify DB does not contain visitor key anywhere
      const savedMessages = await db.getMessages(user.id, conv.id);
      const serialized = JSON.stringify(savedMessages);
      assert.equal(serialized.includes(visitorSecret), false, 'Visitor API key must never be persisted to DB');
    } finally {
      https.request = originalHttpsRequest;
    }
  });
});
