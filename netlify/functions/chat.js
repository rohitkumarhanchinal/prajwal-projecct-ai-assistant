'use strict';

const aiLib = require('./lib/ai');
const authLib = require('./lib/auth');
const db = require('./lib/db');

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Jarvis-Token',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    },
    body: JSON.stringify(body),
  };
}

exports.handler = async function (event) {
  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return json(204, '');
  }

  if (event.httpMethod !== 'POST') {
    return json(405, { error: 'Method Not Allowed. Use POST.' });
  }

  // Parse request body
  let body;
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return json(400, { error: 'Malformed JSON payload.' });
  }

  const prompt = (body.prompt || body.message || body.content || '').trim();
  if (!prompt) {
    return json(400, { error: 'Message content is required.' });
  }

  if (prompt.length > aiLib.MAX_INPUT_LENGTH) {
    return json(400, {
      error: `Message exceeds maximum limit of ${aiLib.MAX_INPUT_LENGTH} characters.`,
    });
  }

  // Check user authentication (if provided)
  const user = authLib.getAuthUser(event);
  const userId = user ? user.id : 'guest_session';
  const conversationId = body.conversationId || null;

  // Retrieve context history & memories if available
  let history = Array.isArray(body.history) ? body.history : [];
  let memories = Array.isArray(body.memories) ? body.memories : [];

  if (conversationId && userId !== 'guest_session') {
    try {
      const [dbMessages, dbMemories] = await Promise.all([
        db.getMessages(userId, conversationId),
        db.getMemories(userId),
      ]);
      if (dbMessages) {
        history = dbMessages.slice(-12);
      }
      if (dbMemories) {
        memories = dbMemories.map(m => m.content);
      }
    } catch {
      // Non-fatal: continue with provided history
    }
  }

  // Send request to AI provider (visitor aiConfig is used for this request only, never logged or stored)
  const aiConfig = body.aiConfig && body.aiConfig.enabled === true ? body.aiConfig : null;

  try {
    const result = await aiLib.generateAiReply({
      prompt,
      conversationId,
      history,
      memories,
      aiConfig,
    });

    let savedUserMsg = null;
    let savedAsstMsg = null;

    // If conversation is tracked in DB, save only the conversation text (never aiConfig)
    if (conversationId && userId !== 'guest_session') {
      try {
        savedUserMsg = await db.addMessage(userId, conversationId, 'user', prompt);
        savedAsstMsg = await db.addMessage(userId, conversationId, 'assistant', result.text);
      } catch (dbErr) {
        console.warn('[CHAT] Could not save message to DB:', dbErr.message);
      }
    }

    return json(200, {
      output: result.text,
      reply: result.text,
      provider: result.provider,
      label: result.label,
      keySource: result.keySource,
      userMessage: savedUserMsg,
      assistantMessage: savedAsstMsg,
    });
  } catch (err) {
    if (err.validationError) {
      return json(400, {
        error: aiLib.sanitizeErrorMessage(err.message),
      });
    }

    if (err.setupRequired) {
      return json(503, {
        setup_required: true,
        error: aiLib.sanitizeErrorMessage(err.message),
        instructions:
          'Open Settings → AI Provider to use your own API key for this session, or configure provider environment variables in Netlify.',
      });
    }

    // Provider error (timeout, rate limit, quota, invalid credentials)
    return json(502, {
      error: aiLib.sanitizeErrorMessage(err.message),
      retryable: true,
    });
  }
};
