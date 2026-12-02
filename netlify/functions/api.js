'use strict';

const authLib = require('./lib/auth');
const db = require('./lib/db');
const aiLib = require('./lib/ai');
const toolsLib = require('./lib/tools');

/**
 * Standard JSON response helper for Netlify Functions
 */
function json(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Jarvis-Token',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  };
}

/**
 * Parse JSON body safely
 */
function parseBody(event) {
  if (!event.body) return {};
  try {
    return JSON.parse(event.body);
  } catch {
    return null;
  }
}

/**
 * Normalize request path to standard API route
 */
function getNormalizedPath(event) {
  let p = event.path || '';
  // Strip Netlify function prefixes if present
  p = p.replace(/^\/\.netlify\/functions\/(api|health|auth|tools|chat)/, '/api');
  p = p.replace(/^\/\.netlify\/functions\//, '/api/');
  // Remove trailing slash
  if (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p;
}

/**
 * Main handler for Netlify Function
 */
exports.handler = async function (event, context) {
  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return json(204, '');
  }

  const path = getNormalizedPath(event);
  const method = (event.httpMethod || 'GET').toUpperCase();

  try {
    // ----------------- DEDICATED CHAT ROUTE -----------------
    if (path === '/api/chat' && method === 'POST') {
      const chatHandler = require('./chat').handler;
      return await chatHandler(event, context);
    }
    if (path === '/api/health' && method === 'GET') {
      const aiStatus = aiLib.getAiStatus();
      return json(200, {
        status: 'ok',
        platform: 'netlify',
        version: '2.0.0',
        stage: 2,
        assistant_mode: aiStatus.provider,
        ai_label: aiStatus.label,
        ai_configured: aiStatus.configured,
        setup_instructions: aiStatus.setupInstructions || null,
        timestamp: new Date().toISOString(),
      });
    }

    // ----------------- AUTHENTICATION -----------------
    if (path === '/api/auth/register' && method === 'POST') {
      const body = parseBody(event);
      if (!body) return json(400, { error: 'Malformed JSON payload.' });

      const { username, password } = body;
      if (!username || typeof username !== 'string' || username.trim().length < 3) {
        return json(400, { error: 'Username must be at least 3 characters long.' });
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(username.trim())) {
        return json(400, { error: 'Username can only contain letters, numbers, underscores, and dashes.' });
      }
      if (!password || typeof password !== 'string' || password.length < 6) {
        return json(400, { error: 'Password must be at least 6 characters long.' });
      }

      try {
        const passwordHash = authLib.hashPassword(password);
        const user = await db.createUser({ username: username.trim(), passwordHash });
        const token = authLib.signToken({ id: user.id, username: user.username });
        return json(201, {
          user: { id: user.id, username: user.username },
          token,
          message: 'Account created successfully.',
        });
      } catch (err) {
        return json(400, { error: err.message });
      }
    }

    if (path === '/api/auth/login' && method === 'POST') {
      const body = parseBody(event);
      if (!body) return json(400, { error: 'Malformed JSON payload.' });

      const { username, password } = body;
      if (!username || !password) {
        return json(400, { error: 'Username and password are required.' });
      }

      const user = await db.getUserByUsername(username);
      if (!user || !authLib.verifyPassword(password, user.passwordHash)) {
        return json(401, { error: 'Invalid username or password.' });
      }

      const token = authLib.signToken({ id: user.id, username: user.username });
      return json(200, {
        user: { id: user.id, username: user.username },
        token,
        message: 'Logged in successfully.',
      });
    }

    if (path === '/api/auth/me' && method === 'GET') {
      const user = authLib.getAuthUser(event);
      if (!user) {
        return json(200, { authenticated: false, user: null, mode: 'guest' });
      }
      return json(200, { authenticated: true, user: { id: user.id, username: user.username }, mode: 'authenticated' });
    }

    // ----------------- TOOLS -----------------
    if (path === '/api/tools' && method === 'POST') {
      const body = parseBody(event);
      if (!body) return json(400, { error: 'Malformed JSON payload.' });

      const { tool, query } = body;
      const cleanQuery = typeof query === 'string' ? query.trim() : '';

      if (tool === 'calculator') {
        try {
          const result = toolsLib.safeCalculate(cleanQuery);
          return json(200, { result, query: cleanQuery });
        } catch (err) {
          return json(400, { error: err.message });
        }
      }

      if (tool === 'weather') {
        try {
          const weather = await toolsLib.getWeather(cleanQuery);
          return json(200, weather);
        } catch (err) {
          return json(400, { error: err.message });
        }
      }

      if (tool === 'search') {
        try {
          const results = await toolsLib.searchWeb(cleanQuery);
          return json(200, results);
        } catch (err) {
          return json(502, { error: err.message || 'Web search is unavailable right now.' });
        }
      }

      if (tool === 'open_app') {
        return json(200, toolsLib.getOpenAppNotice(cleanQuery));
      }

      if (tool === 'remember') {
        if (!cleanQuery) return json(400, { error: 'Please specify what you would like JARVIS to remember.' });
        const user = authLib.getAuthUser(event);
        const userId = user ? user.id : 'guest_session';
        const memory = await db.addMemory(userId, cleanQuery);
        return json(201, { message: `I will remember: "${memory.content}"`, memory });
      }

      if (tool === 'recall') {
        const user = authLib.getAuthUser(event);
        const userId = user ? user.id : 'guest_session';
        const memories = await db.getMemories(userId);
        return json(200, { memories: memories.map(m => m.content) });
      }

      return json(400, { error: `Unknown tool "${tool}".` });
    }

    // ----------------- MEMORIES -----------------
    if (path === '/api/memories' && method === 'GET') {
      const user = authLib.getAuthUser(event);
      const userId = user ? user.id : 'guest_session';
      const memories = await db.getMemories(userId);
      return json(200, memories);
    }

    // ----------------- CONVERSATIONS -----------------
    if (path === '/api/conversations' && method === 'GET') {
      const user = authLib.getAuthUser(event);
      const userId = user ? user.id : 'guest_session';
      const rows = await db.getConversations(userId);
      return json(200, rows);
    }

    if (path === '/api/conversations' && method === 'POST') {
      const user = authLib.getAuthUser(event);
      const userId = user ? user.id : 'guest_session';
      const body = parseBody(event) || {};
      const conv = await db.createConversation(userId, body.title || 'New conversation');
      return json(201, conv);
    }

    // Match /api/conversations/:id
    const convIdMatch = path.match(/^\/api\/conversations\/([^/]+)$/);
    if (convIdMatch) {
      const convId = convIdMatch[1];
      const user = authLib.getAuthUser(event);
      const userId = user ? user.id : 'guest_session';

      if (method === 'GET') {
        const conv = await db.getConversation(userId, convId);
        if (!conv) return json(404, { error: 'Conversation not found or access denied.' });
        return json(200, conv);
      }

      if (method === 'DELETE') {
        const deleted = await db.deleteConversation(userId, convId);
        if (!deleted) return json(404, { error: 'Conversation not found or access denied.' });
        return json(200, { deleted: true });
      }
    }

    // Match /api/conversations/:id/messages
    const messagesMatch = path.match(/^\/api\/conversations\/([^/]+)\/messages$/);
    if (messagesMatch) {
      const convId = messagesMatch[1];
      const user = authLib.getAuthUser(event);
      const userId = user ? user.id : 'guest_session';

      if (method === 'GET') {
        const messages = await db.getMessages(userId, convId);
        if (messages === null) return json(404, { error: 'Conversation not found or access denied.' });
        return json(200, messages);
      }

      if (method === 'POST') {
        const body = parseBody(event);
        if (!body) return json(400, { error: 'Malformed JSON payload.' });

        const content = body.content;
        if (!content || typeof content !== 'string' || !content.trim()) {
          return json(400, { error: 'Message content is required.' });
        }
        if (content.trim().length > aiLib.MAX_INPUT_LENGTH) {
          return json(400, { error: `Message exceeds maximum limit of ${aiLib.MAX_INPUT_LENGTH} characters.` });
        }

        // Verify conversation ownership
        const conv = await db.getConversation(userId, convId);
        if (!conv) {
          return json(404, { error: 'Conversation not found or access denied.' });
        }

        // Fetch recent conversation history and user memories for AI context
        const [previousMessages, memories] = await Promise.all([
          db.getMessages(userId, convId),
          db.getMemories(userId),
        ]);

        const history = (previousMessages || []).slice(-12);
        const memoryTexts = (memories || []).map(m => m.content);

        const aiConfig = body.aiConfig && body.aiConfig.enabled === true ? body.aiConfig : null;

        // Generate AI reply (visitor aiConfig is used for this request only, never stored or logged)
        let aiResult;
        try {
          aiResult = await aiLib.generateAiReply({
            prompt: content.trim(),
            conversationId: convId,
            history,
            memories: memoryTexts,
            aiConfig,
          });
        } catch (err) {
          const safeMsg = aiLib.sanitizeErrorMessage(err.message);
          console.error('[API] AI generation error:', safeMsg);
          if (err.validationError) {
            return json(400, { error: safeMsg });
          }
          if (err.setupRequired) {
            return json(503, {
              setup_required: true,
              error: safeMsg,
              instructions:
                'Open Settings → AI Provider to use your own API key for this session, or configure provider environment variables in Netlify.',
            });
          }
          return json(502, {
            error: safeMsg || 'AI service is temporarily unavailable.',
            retryable: true,
          });
        }

        // Save user message and assistant reply to DB (never stores aiConfig)
        const userMsg = await db.addMessage(userId, convId, 'user', content.trim());
        const asstMsg = await db.addMessage(userId, convId, 'assistant', aiResult.text);

        return json(201, {
          user: userMsg,
          assistant: asstMsg,
          provider: aiResult.provider,
          label: aiResult.label,
          keySource: aiResult.keySource,
        });
      }
    }

    return json(404, { error: `Endpoint not found: ${method} ${path}` });
  } catch (err) {
    console.error('[API] Uncaught handler error:', err);
    return json(500, { error: 'An unexpected internal server error occurred.' });
  }
};
