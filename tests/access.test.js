'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { handler } = require('../netlify/functions/api');
const db = require('../netlify/functions/lib/db');

describe('Per-User Access Control & Data Isolation', () => {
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
      body: body ? JSON.stringify(body) : null,
    };

    const res = await handler(event, {});
    let parsed = null;
    try {
      parsed = JSON.parse(res.body);
    } catch {}
    return { status: res.statusCode, body: parsed };
  }

  it('prevents User A from viewing or modifying User B’s conversations', async () => {
    // 1. Register User A
    const regA = await callApi('/api/auth/register', 'POST', { username: 'alice', password: 'passwordA123' });
    assert.equal(regA.status, 201);
    const tokenA = regA.body.token;

    // 2. Register User B
    const regB = await callApi('/api/auth/register', 'POST', { username: 'bob', password: 'passwordB123' });
    assert.equal(regB.status, 201);
    const tokenB = regB.body.token;

    // 3. User A creates a conversation
    const convA = await callApi('/api/conversations', 'POST', { title: "Alice's Secret Project" }, tokenA);
    assert.equal(convA.status, 201);
    const convAId = convA.body.id;

    // 4. User A posts a message
    const msgA = await callApi(`/api/conversations/${convAId}/messages`, 'POST', { content: 'Secret project notes' }, tokenA);
    assert.equal(msgA.status, 201);

    // 5. User B lists conversations -> should NOT see User A's conversation
    const listB = await callApi('/api/conversations', 'GET', null, tokenB);
    assert.equal(listB.status, 200);
    const foundAInB = listB.body.some(c => c.id === convAId);
    assert.equal(foundAInB, false, 'User B must not see User A conversations in list');

    // 6. User B attempts direct access to User A's conversation messages -> 404/Access Denied
    const getMessagesB = await callApi(`/api/conversations/${convAId}/messages`, 'GET', null, tokenB);
    assert.equal(getMessagesB.status, 404, 'User B must be denied access to User A messages');

    // 7. User B attempts to delete User A's conversation -> 404/Access Denied
    const deleteB = await callApi(`/api/conversations/${convAId}`, 'DELETE', null, tokenB);
    assert.equal(deleteB.status, 404, 'User B must not be able to delete User A conversation');

    // 8. Verify User A's conversation still exists for User A
    const verifyA = await callApi(`/api/conversations/${convAId}/messages`, 'GET', null, tokenA);
    assert.equal(verifyA.status, 200, 'User A should still have access to their own conversation');
    assert.ok(verifyA.body.length >= 1);
  });

  it('isolates memories strictly between users', async () => {
    // Register User A & B
    const regA = await callApi('/api/auth/register', 'POST', { username: 'user_one', password: 'password123' });
    const regB = await callApi('/api/auth/register', 'POST', { username: 'user_two', password: 'password123' });

    // User A saves memory
    await callApi('/api/tools', 'POST', { tool: 'remember', query: "Alice's secret PIN is 4455" }, regA.body.token);

    // User B recalls memories -> should NOT see Alice's memory
    const recallB = await callApi('/api/tools', 'POST', { tool: 'recall', query: '' }, regB.body.token);
    assert.equal(recallB.status, 200);
    const hasAlicePin = (recallB.body.memories || []).some(m => m.includes('4455'));
    assert.equal(hasAlicePin, false, 'User B must not have access to User A private memories');

    // User A recalls memories -> sees their memory
    const recallA = await callApi('/api/tools', 'POST', { tool: 'recall', query: '' }, regA.body.token);
    assert.equal(recallA.status, 200);
    const foundInA = (recallA.body.memories || []).some(m => m.includes('4455'));
    assert.equal(foundInA, true, 'User A should see their own saved memory');
  });
});
