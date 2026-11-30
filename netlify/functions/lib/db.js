'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let blobsModule = null;
try {
  blobsModule = require('@netlify/blobs');
} catch {
  // Optional in non-Netlify environments
}

const LOCAL_DATA_DIR = path.resolve(process.cwd(), '.data');
const LOCAL_DB_FILE = path.join(LOCAL_DATA_DIR, 'jarvis-db.json');

// Memory cache for active process
let memoryDb = null;

function getInitialState() {
  return {
    users: [], // { id, username, passwordHash, createdAt }
    conversations: [], // { id, userId, title, createdAt, updatedAt }
    messages: [], // { id, conversationId, userId, role, content, createdAt }
    memories: [], // { id, userId, content, createdAt }
  };
}

/**
 * Determine if running in a Netlify production/deploy environment with Blobs support
 */
function isNetlifyEnvironment() {
  return Boolean(
    process.env.NETLIFY ||
    process.env.NETLIFY_BLOBS_CONTEXT ||
    process.env.DEPLOY_ID ||
    process.env.CONTEXT
  );
}

/**
 * Get Netlify Blobs store instance if available
 */
function getBlobsStore() {
  if (!blobsModule || !isNetlifyEnvironment()) return null;
  try {
    return blobsModule.getStore('jarvis-data');
  } catch (err) {
    console.warn('[DB] Could not initialize Netlify Blobs store, falling back to local/memory:', err.message);
    return null;
  }
}

/**
 * Load database state from Netlify Blobs, local file, or memory
 */
async function loadDb() {
  if (memoryDb) return memoryDb;

  const store = getBlobsStore();
  if (store) {
    try {
      const data = await store.get('database', { type: 'json' });
      if (data && typeof data === 'object') {
        memoryDb = {
          users: Array.isArray(data.users) ? data.users : [],
          conversations: Array.isArray(data.conversations) ? data.conversations : [],
          messages: Array.isArray(data.messages) ? data.messages : [],
          memories: Array.isArray(data.memories) ? data.memories : [],
        };
        return memoryDb;
      }
    } catch (err) {
      console.warn('[DB] Error loading from Netlify Blobs:', err.message);
    }
  }

  // Fallback to local JSON file
  try {
    if (fs.existsSync(LOCAL_DB_FILE)) {
      const raw = fs.readFileSync(LOCAL_DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      memoryDb = {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        conversations: Array.isArray(parsed.conversations) ? parsed.conversations : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      };
      return memoryDb;
    }
  } catch (err) {
    console.warn('[DB] Error reading local db file:', err.message);
  }

  memoryDb = getInitialState();
  return memoryDb;
}

/**
 * Save database state to Netlify Blobs and local file
 */
async function saveDb(db) {
  memoryDb = db;
  const store = getBlobsStore();
  if (store) {
    try {
      await store.setJSON('database', db);
    } catch (err) {
      console.error('[DB] Failed to persist to Netlify Blobs:', err.message);
    }
  }

  // Always attempt to persist locally if filesystem is writable
  try {
    if (!fs.existsSync(LOCAL_DATA_DIR)) {
      fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(LOCAL_DB_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch {
    // Read-only filesystem in serverless environments is normal when Netlify Blobs is active
  }
}

// ----------------- User Methods -----------------

async function getUserByUsername(username) {
  if (!username) return null;
  const db = await loadDb();
  const lower = String(username).trim().toLowerCase();
  return db.users.find(u => u.username.toLowerCase() === lower) || null;
}

async function getUserById(id) {
  if (!id) return null;
  const db = await loadDb();
  return db.users.find(u => String(u.id) === String(id)) || null;
}

async function createUser({ username, passwordHash }) {
  const db = await loadDb();
  const existing = await getUserByUsername(username);
  if (existing) {
    throw new Error('Username is already taken.');
  }

  const user = {
    id: 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16),
    username: String(username).trim(),
    passwordHash,
    createdAt: new Date().toISOString(),
  };

  db.users.push(user);
  await saveDb(db);
  return { id: user.id, username: user.username, createdAt: user.createdAt };
}

// ----------------- Conversation Methods (Per User) -----------------

async function getConversations(userId) {
  if (!userId) return [];
  const db = await loadDb();
  return db.conversations
    .filter(c => String(c.userId) === String(userId))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
}

async function getConversation(userId, conversationId) {
  if (!userId || !conversationId) return null;
  const db = await loadDb();
  const conv = db.conversations.find(c => String(c.id) === String(conversationId));
  if (!conv || String(conv.userId) !== String(userId)) {
    return null; // Access control: only owner can retrieve
  }
  return conv;
}

async function createConversation(userId, title = 'New conversation') {
  if (!userId) throw new Error('User ID is required.');
  const db = await loadDb();
  const now = new Date().toISOString();
  const conv = {
    id: 'cnv_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16),
    userId: String(userId),
    title: String(title).trim() || 'New conversation',
    createdAt: now,
    updatedAt: now,
  };
  db.conversations.push(conv);
  await saveDb(db);
  return conv;
}

async function deleteConversation(userId, conversationId) {
  if (!userId || !conversationId) return false;
  const db = await loadDb();
  const index = db.conversations.findIndex(
    c => String(c.id) === String(conversationId) && String(c.userId) === String(userId)
  );
  if (index === -1) return false;

  db.conversations.splice(index, 1);
  // Also delete associated messages
  db.messages = db.messages.filter(m => String(m.conversationId) !== String(conversationId));
  await saveDb(db);
  return true;
}

// ----------------- Message Methods (Per User & Conversation) -----------------

async function getMessages(userId, conversationId) {
  const conv = await getConversation(userId, conversationId);
  if (!conv) return null; // Enforces user authorization

  const db = await loadDb();
  return db.messages
    .filter(m => String(m.conversationId) === String(conversationId) && String(m.userId) === String(userId))
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

async function addMessage(userId, conversationId, role, content) {
  const conv = await getConversation(userId, conversationId);
  if (!conv) throw new Error('Conversation not found or access denied.');

  const db = await loadDb();
  const now = new Date().toISOString();
  const message = {
    id: 'msg_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16),
    conversationId: String(conversationId),
    userId: String(userId),
    role: role === 'user' ? 'user' : 'assistant',
    content: String(content).trim(),
    createdAt: now,
  };

  db.messages.push(message);

  // Update conversation timestamp & title if default
  const convToUpdate = db.conversations.find(c => String(c.id) === String(conversationId));
  if (convToUpdate) {
    convToUpdate.updatedAt = now;
    if (convToUpdate.title === 'New conversation' && role === 'user') {
      const clean = content.trim().replace(/\n+/g, ' ');
      convToUpdate.title = clean.slice(0, 40) + (clean.length > 40 ? '…' : '');
    }
  }

  await saveDb(db);
  return message;
}

// ----------------- Memory Methods (Per User) -----------------

async function getMemories(userId) {
  if (!userId) return [];
  const db = await loadDb();
  return db.memories
    .filter(m => String(m.userId) === String(userId))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 30);
}

async function addMemory(userId, content) {
  if (!userId) throw new Error('User ID is required.');
  const text = String(content).trim();
  if (!text) throw new Error('Memory content cannot be empty.');

  const db = await loadDb();
  // Check for duplicate per user
  const existing = db.memories.find(
    m => String(m.userId) === String(userId) && m.content.toLowerCase() === text.toLowerCase()
  );
  if (existing) {
    return existing;
  }

  const memory = {
    id: 'mem_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16),
    userId: String(userId),
    content: text,
    createdAt: new Date().toISOString(),
  };

  db.memories.push(memory);
  await saveDb(db);
  return memory;
}

async function deleteMemory(userId, memoryId) {
  if (!userId || !memoryId) return false;
  const db = await loadDb();
  const index = db.memories.findIndex(
    m => String(m.id) === String(memoryId) && String(m.userId) === String(userId)
  );
  if (index === -1) return false;
  db.memories.splice(index, 1);
  await saveDb(db);
  return true;
}

// Helper to reset database (for unit tests)
function _resetForTest() {
  memoryDb = getInitialState();
  try {
    if (fs.existsSync(LOCAL_DB_FILE)) {
      fs.unlinkSync(LOCAL_DB_FILE);
    }
  } catch {}
}

module.exports = {
  getUserByUsername,
  getUserById,
  createUser,
  getConversations,
  getConversation,
  createConversation,
  deleteConversation,
  getMessages,
  addMessage,
  getMemories,
  addMemory,
  deleteMemory,
  _resetForTest,
};
