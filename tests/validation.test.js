'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { handler } = require('../netlify/functions/api');
const db = require('../netlify/functions/lib/db');

describe('Input Validation & Boundary Testing', () => {
  beforeEach(() => {
    db._resetForTest();
  });

  async function callApi(path, method = 'GET', body = null, token = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const event = {
      path,
      httpMethod: method,
      headers,
      body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : null,
    };

    const res = await handler(event, {});
    let parsed = null;
    try {
      parsed = JSON.parse(res.body);
    } catch {}
    return { status: res.statusCode, body: parsed };
  }

  it('rejects message payloads exceeding 4000 characters', async () => {
    const reg = await callApi('/api/auth/register', 'POST', { username: 'charlie', password: 'password123' });
    const conv = await callApi('/api/conversations', 'POST', { title: 'Test' }, reg.body.token);

    const longMessage = 'A'.repeat(4001);
    const res = await callApi(`/api/conversations/${conv.body.id}/messages`, 'POST', { content: longMessage }, reg.body.token);

    assert.equal(res.status, 400);
    assert.match(res.body.error, /exceeds maximum limit of 4000/i);
  });

  it('rejects empty or whitespace-only messages', async () => {
    const reg = await callApi('/api/auth/register', 'POST', { username: 'diana', password: 'password123' });
    const conv = await callApi('/api/conversations', 'POST', { title: 'Test' }, reg.body.token);

    const emptyRes = await callApi(`/api/conversations/${conv.body.id}/messages`, 'POST', { content: '   ' }, reg.body.token);
    assert.equal(emptyRes.status, 400);
    assert.match(emptyRes.body.error, /Message content is required/i);
  });

  it('handles malformed JSON gracefully with HTTP 400', async () => {
    const res = await callApi('/api/tools', 'POST', '{"tool": "calculator", invalid json');
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Malformed JSON payload/i);
  });

  it('validates username formatting on registration', async () => {
    // Too short
    const shortRes = await callApi('/api/auth/register', 'POST', { username: 'ab', password: 'password123' });
    assert.equal(shortRes.status, 400);

    // Invalid characters (e.g. spaces or special punctuation)
    const invalidCharsRes = await callApi('/api/auth/register', 'POST', { username: 'user name!', password: 'password123' });
    assert.equal(invalidCharsRes.status, 400);
    assert.match(invalidCharsRes.body.error, /can only contain letters, numbers, underscores, and dashes/i);
  });

  it('handles unknown tools cleanly with HTTP 400', async () => {
    const res = await callApi('/api/tools', 'POST', { tool: 'non_existent_tool', query: 'foo' });
    assert.equal(res.status, 400);
    assert.match(res.body.error, /Unknown tool/i);
  });
});
