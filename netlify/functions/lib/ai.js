'use strict';

const https = require('https');
const http = require('http');

const MAX_INPUT_LENGTH = 4000;
const REQUEST_TIMEOUT_MS = 25000;

/**
 * Perform an HTTP/HTTPS POST request with a timeout
 */
function postJson(urlStr, payload, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (err) {
      return reject(new Error('Invalid URL: ' + err.message));
    }

    const isHttps = url.protocol === 'https:';
    const client = isHttps ? https : http;
    const bodyStr = JSON.stringify(payload);

    const reqHeaders = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(bodyStr),
      'User-Agent': 'JARVIS-AI-Assistant/2.0',
      ...headers,
    };

    const options = {
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      method: 'POST',
      headers: reqHeaders,
      timeout: timeoutMs,
    };

    const req = client.request(options, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > 2_000_000) {
          req.destroy(new Error('Response exceeded 2MB limit.'));
        }
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve({ status: res.statusCode, data: parsed, raw: data });
        } catch {
          resolve({ status: res.statusCode, data: null, raw: data });
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error(`AI service request timed out after ${Math.round(timeoutMs / 1000)} seconds.`));
    });

    req.on('error', err => {
      reject(err);
    });

    req.write(bodyStr);
    req.end();
  });
}

/**
 * Query Google Gemini API
 */
async function queryGemini(prompt, history = [], memories = []) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is not configured.');
  }

  const model = (process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();

  // Format memories context
  let memoryContext = '';
  if (Array.isArray(memories) && memories.length > 0) {
    memoryContext = '\n\nSaved user memories to keep in mind:\n' + memories.map(m => `- ${m}`).join('\n');
  }

  const systemPrompt =
    'You are J.A.R.V.I.S. (Just A Rather Very Intelligent System), a sophisticated, polite, concise, and helpful personal AI assistant. ' +
    'Provide thoughtful, accurate, and direct answers. Keep formatting clean with standard markdown.' +
    memoryContext;

  // Format contents array for Gemini API
  const contents = [];

  // Add recent history (up to last 10 messages)
  const recentTurns = (history || []).slice(-10);
  for (const turn of recentTurns) {
    if (turn.role && turn.content) {
      contents.push({
        role: turn.role === 'user' ? 'user' : 'model',
        parts: [{ text: String(turn.content).slice(0, MAX_INPUT_LENGTH) }],
      });
    }
  }

  // Add current prompt
  contents.push({
    role: 'user',
    parts: [{ text: prompt.slice(0, MAX_INPUT_LENGTH) }],
  });

  const body = {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents,
    generationConfig: {
      temperature: 0.7,
      maxOutputTokens: 2048,
    },
  };

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let res;
  try {
    res = await postJson(endpoint, body);
  } catch (err) {
    throw new Error(`Failed to connect to Google Gemini API: ${err.message}`);
  }

  if (res.status === 404 && model !== 'gemini-1.5-flash') {
    // Attempt fallback to gemini-1.5-flash
    const fallbackEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      res = await postJson(fallbackEndpoint, body);
    } catch (err) {
      throw new Error(`Gemini fallback error: ${err.message}`);
    }
  }

  if (res.status >= 400) {
    const errorMsg = res.data?.error?.message || `Gemini API returned HTTP status ${res.status}`;
    console.error('[AI] Gemini API error:', errorMsg);
    throw new Error(`Gemini API Error: ${errorMsg}`);
  }

  const candidate = res.data?.candidates?.[0];
  const replyText = candidate?.content?.parts?.[0]?.text;
  if (!replyText || !replyText.trim()) {
    throw new Error('Gemini returned an empty response. Please try again.');
  }

  return replyText.trim();
}

/**
 * Query n8n Webhook workflow
 */
async function queryN8N(prompt, conversationId, history = [], memories = []) {
  const webhookUrl = (process.env.N8N_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    throw new Error('N8N_WEBHOOK_URL is not set.');
  }

  const payload = {
    chatInput: prompt,
    message: prompt,
    conversationId: String(conversationId || 'default'),
    history: history.slice(-12),
    memories: memories.slice(0, 20),
  };

  const headers = {};
  const secret = (process.env.N8N_WEBHOOK_SECRET || '').trim();
  if (secret) {
    headers['X-Jarvis-Token'] = secret;
  }

  const res = await postJson(webhookUrl, payload, headers);
  if (res.status >= 400) {
    throw new Error(`n8n webhook returned HTTP ${res.status}`);
  }

  let answer = '';
  const data = res.data;
  if (typeof data === 'string') {
    answer = data;
  } else if (Array.isArray(data) && data.length > 0) {
    const first = data[0];
    answer = first.output || first.response || first.text || first.answer || first.message || '';
  } else if (data && typeof data === 'object') {
    answer = data.output || data.response || data.text || data.answer || data.message || '';
    if (!answer && data.data && typeof data.data === 'object') {
      answer = data.data.output || data.data.response || data.data.text || data.data.answer || '';
    }
  }

  if (!answer.trim()) {
    throw new Error('n8n responded, but no text reply was found. Return a JSON field named "output".');
  }

  return answer.trim();
}

/**
 * Offline / Setup state fallback reply
 */
function getSetupReply(prompt) {
  const low = prompt.trim().toLowerCase();

  if (low.includes('hello') || low.includes('hi jarvis') || low.includes('hey jarvis')) {
    return (
      "Hello! I am JARVIS, your personal intelligence assistant.\n\n" +
      "⚠️ **Setup Note:** I am currently running in **Setup Mode** because no AI API key has been added yet. " +
      "I can still perform calculations, search the web, fetch weather, and store your private notes and memories.\n\n" +
      "To unlock full conversational intelligence, add `GEMINI_API_KEY` to your Netlify site settings (Site configuration → Environment variables) and trigger a redeploy!"
    );
  }

  if (low.includes('who are you') || low.includes('what can you do') || low.includes('help')) {
    return (
      "I am **J.A.R.V.I.S.** (Just A Rather Very Intelligent System).\n\n" +
      "**Current Capabilities:**\n" +
      "- 💬 **Private Chat & History:** Per-user isolated conversations\n" +
      "- 🎤 **Voice Assistant:** Real-time speech recognition and text-to-speech\n" +
      "- ⌕ **Web Search:** Instant topic and reference lookup\n" +
      "- ☼ **Live Weather:** Global weather forecasts\n" +
      "- ＋ **Calculator:** Safe mathematical computation\n" +
      "- ♡ **Personal Memory:** Secure, private notes stored per user\n" +
      "- 🌐 **Netlify Web Deployment:** Shareable live web app with friends\n\n" +
      "*(To enable unlimited AI answers, set `GEMINI_API_KEY` in Netlify Environment Variables.)*"
    );
  }

  return (
    `I received your message: *"${prompt}"*\n\n` +
    "⚙️ **AI Provider Required for Full Answers:**\n" +
    "This JARVIS web app needs an AI provider configured in Netlify to generate dynamic answers.\n\n" +
    "**Quick Setup Steps:**\n" +
    "1. Get a free API key from [Google AI Studio](https://aistudio.google.com/)\n" +
    "2. In your Netlify Dashboard, navigate to **Site configuration → Environment variables**\n" +
    "3. Add a new variable: `GEMINI_API_KEY` = your API key\n" +
    "4. Trigger a **Deploy site**\n\n" +
    "Once deployed, JARVIS will intelligently answer any question!"
  );
}

/**
 * Unified generation entrypoint
 */
async function generateAiReply({ prompt, conversationId, history = [], memories = [] }) {
  if (!prompt || typeof prompt !== 'string') {
    throw new Error('Message content is required.');
  }

  const cleanPrompt = prompt.trim();
  if (cleanPrompt.length === 0) {
    throw new Error('Message cannot be empty.');
  }
  if (cleanPrompt.length > MAX_INPUT_LENGTH) {
    throw new Error(`Message is too long. Maximum allowed length is ${MAX_INPUT_LENGTH} characters.`);
  }

  const hasGemini = Boolean((process.env.GEMINI_API_KEY || '').trim());
  const hasN8N = Boolean((process.env.N8N_WEBHOOK_URL || '').trim());

  if (hasGemini) {
    return await queryGemini(cleanPrompt, history, memories);
  }

  if (hasN8N) {
    return await queryN8N(cleanPrompt, conversationId, history, memories);
  }

  // No provider configured -> graceful setup fallback
  return getSetupReply(cleanPrompt);
}

/**
 * Report current AI configuration status
 */
function getAiStatus() {
  const hasGemini = Boolean((process.env.GEMINI_API_KEY || '').trim());
  const hasN8N = Boolean((process.env.N8N_WEBHOOK_URL || '').trim());

  if (hasGemini) {
    return {
      configured: true,
      provider: 'gemini',
      label: 'GEMINI AI',
      model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    };
  }

  if (hasN8N) {
    return {
      configured: true,
      provider: 'n8n',
      label: 'N8N WORKFLOW',
    };
  }

  return {
    configured: false,
    provider: 'none',
    label: 'SETUP MODE',
    setupInstructions: 'Add GEMINI_API_KEY to your Netlify Environment Variables to activate live AI answers.',
  };
}

module.exports = {
  generateAiReply,
  getAiStatus,
  MAX_INPUT_LENGTH,
};
