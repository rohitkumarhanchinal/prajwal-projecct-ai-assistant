'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../netlify/functions/lib/auth');

describe('Authentication & Cryptography Library', () => {
  it('hashes passwords securely with salt and scrypt', () => {
    const password = 'SuperSecretPassword123!';
    const hash = auth.hashPassword(password);

    assert.ok(hash.includes(':'), 'Hash must contain salt:key format');
    const [salt, key] = hash.split(':');
    assert.equal(salt.length, 32, 'Salt must be 16 bytes (32 hex characters)');
    assert.equal(key.length, 128, 'Derived key must be 64 bytes (128 hex characters)');

    // Different salts for identical passwords
    const hash2 = auth.hashPassword(password);
    assert.notEqual(hash, hash2, 'Subsequent hashes must have unique salts');
  });

  it('rejects passwords shorter than 6 characters', () => {
    assert.throws(() => auth.hashPassword('12345'), /at least 6 characters/);
  });

  it('verifies passwords correctly', () => {
    const password = 'ValidPassword888';
    const hash = auth.hashPassword(password);

    assert.equal(auth.verifyPassword(password, hash), true, 'Correct password must verify');
    assert.equal(auth.verifyPassword('WrongPassword', hash), false, 'Incorrect password must fail');
    assert.equal(auth.verifyPassword('', hash), false, 'Empty password must fail');
    assert.equal(auth.verifyPassword(password, 'invalid:hash'), false, 'Malformed hash must fail safely');
  });

  it('generates and verifies signed JWT tokens', () => {
    const payload = { id: 'usr_test123', username: 'alice' };
    const token = auth.signToken(payload, 3600);

    const verified = auth.verifyToken(token);
    assert.ok(verified, 'Valid token must be successfully verified');
    assert.equal(verified.id, 'usr_test123');
    assert.equal(verified.username, 'alice');
    assert.ok(verified.exp, 'Token must contain expiration timestamp');
  });

  it('rejects tampered or malformed JWT tokens', () => {
    const token = auth.signToken({ id: 'usr_test123', username: 'alice' });
    const parts = token.split('.');

    // Tamper with payload
    const tamperedPayload = Buffer.from(JSON.stringify({ id: 'usr_test123', username: 'admin' })).toString('base64url');
    const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

    assert.equal(auth.verifyToken(tamperedToken), null, 'Tampered token signature must fail verification');
    assert.equal(auth.verifyToken('completely.invalid.token'), null, 'Random string must return null');
    assert.equal(auth.verifyToken(''), null, 'Empty token must return null');
  });

  it('extracts authenticated user from Bearer header', () => {
    const token = auth.signToken({ id: 'usr_999', username: 'bob' });

    const event = {
      headers: {
        authorization: `Bearer ${token}`,
      },
    };

    const user = auth.getAuthUser(event);
    assert.ok(user, 'User must be extracted');
    assert.equal(user.id, 'usr_999');
    assert.equal(user.username, 'bob');
  });

  it('returns null when Bearer header is missing or invalid', () => {
    assert.equal(auth.getAuthUser({ headers: {} }), null);
    assert.equal(auth.getAuthUser({ headers: { authorization: 'Basic dXNlcjpwYXNz' } }), null);
  });
});
