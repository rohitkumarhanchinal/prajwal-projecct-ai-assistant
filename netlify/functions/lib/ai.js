'use strict';

const https = require('https');
const http = require('http');

const MAX_INPUT_LENGTH = 4000;
const REQUEST_TIMEOUT_MS = 25000;

/**
 * Mask sensitive values (like API keys) in URLs and error messages
 */
function sanitizeErrorMessage(msg) {
  if (!msg || typeof msg !== 'string') return 'An unknown error occurred.';
  return msg
    .replace(/key=([^&\s]+)/gi, 'key=[REDACTED]')
    .replace(/api-key:?\s*([^\s,]+)/gi, 'api-key: [REDACTED]')
    .replace(/Bearer\s+([^\s,]+)/gi, 'Bearer [REDACTED]');
}

/**
 * Perform an HTTP/HTTPS POST request with strict timeout and no secret leakage
 */
function postJson(urlStr, payload, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (err) {
      return reject(new Error('Invalid URL: ' + sanitizeErrorMessage(err.message)));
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
      req.destroy(new Error(`AI request timed out after ${Math.round(timeoutMs / 1000)}s.`));
    });

    req.on('error', err => {
      reject(new Error(sanitizeErrorMessage(err.message)));
    });

    req.write(bodyStr);
    req.end();
  });
}

/**
 * Determine active AI provider from environment variables
 */
function detectProvider() {
  // 1. Azure OpenAI: requires endpoint, deployment name, and api key
  const hasAzure = Boolean(
    (process.env.AZURE_OPENAI_ENDPOINT || '').trim() ||
    (process.env.AZURE_OPENAI_API_KEY || '').trim() ||
    (process.env.AZURE_OPENAI_DEPLOYMENT_NAME || '').trim()
  );
  if (hasAzure) return 'azure_openai';

  // 2. Google Gemini
  const hasGemini = Boolean((process.env.GEMINI_API_KEY || '').trim());
  if (hasGemini) return 'gemini';

  // 3. OpenAI
  const hasOpenAI = Boolean((process.env.OPENAI_API_KEY || '').trim());
  if (hasOpenAI) return 'openai';

  // 4. n8n
  const hasN8N = Boolean((process.env.N8N_WEBHOOK_URL || '').trim());
  if (hasN8N) return 'n8n';

  return 'none';
}

/**
 * Query Azure OpenAI
 */
async function queryAzureOpenAI(prompt, history = [], memories = []) {
  const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.AZURE_OPENAI_API_KEY || '').trim();
  const deploymentName = (process.env.AZURE_OPENAI_DEPLOYMENT_NAME || '').trim();
  const apiVersion = (process.env.AZURE_OPENAI_API_VERSION || '2024-08-01-preview').trim();

  // Validate all required Azure parameters
  const missing = [];
  if (!endpoint) missing.push('AZURE_OPENAI_ENDPOINT');
  if (!apiKey) missing.push('AZURE_OPENAI_API_KEY');
  if (!deploymentName) missing.push('AZURE_OPENAI_DEPLOYMENT_NAME');

  if (missing.length > 0) {
    throw new Error(
      `Azure OpenAI configuration incomplete. Please set the following environment variables in Netlify: ${missing.join(', ')}.`
    );
  }

  let memoryContext = '';
  if (Array.isArray(memories) && memories.length > 0) {
    memoryContext = '\n\nSaved user memories to keep in mind:\n' + memories.map(m => `- ${m}`).join('\n');
  }

  const systemMessage =
    'You are J.A.R.V.I.S. (Just A Rather Very Intelligent System), a sophisticated, polite, and helpful AI assistant. ' +
    'Provide thoughtful, accurate, and direct responses using standard markdown.' +
    memoryContext;

  const messages = [{ role: 'system', content: systemMessage }];

  // Append recent turns
  const recentTurns = (history || []).slice(-10);
  for (const turn of recentTurns) {
    if (turn.role && turn.content) {
      messages.push({
        role: turn.role === 'user' ? 'user' : 'assistant',
        content: String(turn.content).slice(0, MAX_INPUT_LENGTH),
      });
    }
  }

  // Current prompt
  messages.push({
    role: 'user',
    content: prompt.slice(0, MAX_INPUT_LENGTH),
  });

  const url = `${endpoint}/openai/deployments/${encodeURIComponent(deploymentName)}/chat/completions?api-version=${encodeURIComponent(apiVersion)}`;

  const body = {
    messages,
    temperature: 0.7,
    max_tokens: 2048,
  };

  const headers = {
    'api-key': apiKey,
  };

  let res;
  try {
    res = await postJson(url, body, headers);
  } catch (err) {
    throw new Error(`Failed to reach Azure OpenAI: ${sanitizeErrorMessage(err.message)}`);
  }

  if (res.status >= 400) {
    const errorMsg = res.data?.error?.message || `Azure OpenAI returned HTTP status ${res.status}`;
    throw new Error(`Azure OpenAI Error: ${sanitizeErrorMessage(errorMsg)}`);
  }

  const replyText = res.data?.choices?.[0]?.message?.content;
  if (!replyText || !replyText.trim()) {
    throw new Error('Azure OpenAI returned an empty response. Please try again.');
  }

  return replyText.trim();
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

  let memoryContext = '';
  if (Array.isArray(memories) && memories.length > 0) {
    memoryContext = '\n\nSaved user memories to keep in mind:\n' + memories.map(m => `- ${m}`).join('\n');
  }

  const systemPrompt =
    'You are J.A.R.V.I.S. (Just A Rather Very Intelligent System), a sophisticated, polite, and helpful personal AI assistant. ' +
    'Provide thoughtful, accurate, and direct answers using standard markdown.' +
    memoryContext;

  const contents = [];

  const recentTurns = (history || []).slice(-10);
  for (const turn of recentTurns) {
    if (turn.role && turn.content) {
      contents.push({
        role: turn.role === 'user' ? 'user' : 'model',
        parts: [{ text: String(turn.content).slice(0, MAX_INPUT_LENGTH) }],
      });
    }
  }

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
    throw new Error(`Failed to reach Google Gemini API: ${sanitizeErrorMessage(err.message)}`);
  }

  if (res.status === 404 && model !== 'gemini-1.5-flash') {
    const fallbackEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      res = await postJson(fallbackEndpoint, body);
    } catch (err) {
      throw new Error(`Gemini fallback error: ${sanitizeErrorMessage(err.message)}`);
    }
  }

  if (res.status >= 400) {
    const errorMsg = res.data?.error?.message || `Gemini API returned HTTP status ${res.status}`;
    throw new Error(`Gemini API Error: ${sanitizeErrorMessage(errorMsg)}`);
  }

  const candidate = res.data?.candidates?.[0];
  const replyText = candidate?.content?.parts?.[0]?.text;
  if (!replyText || !replyText.trim()) {
    throw new Error('Gemini returned an empty response. Please try again.');
  }

  return replyText.trim();
}

/**
 * Query standard OpenAI API
 */
async function queryOpenAI(prompt, history = [], memories = []) {
  const apiKey = (process.env.OPENAI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY environment variable is not configured.');
  }

  const model = (process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();

  let memoryContext = '';
  if (Array.isArray(memories) && memories.length > 0) {
    memoryContext = '\n\nSaved user memories to keep in mind:\n' + memories.map(m => `- ${m}`).join('\n');
  }

  const systemMessage =
    'You are J.A.R.V.I.S., a sophisticated, polite, and helpful AI assistant. ' +
    'Provide thoughtful, accurate, and direct answers using clean markdown.' +
    memoryContext;

  const messages = [{ role: 'system', content: systemMessage }];

  const recentTurns = (history || []).slice(-10);
  for (const turn of recentTurns) {
    if (turn.role && turn.content) {
      messages.push({
        role: turn.role === 'user' ? 'user' : 'assistant',
        content: String(turn.content).slice(0, MAX_INPUT_LENGTH),
      });
    }
  }

  messages.push({
    role: 'user',
    content: prompt.slice(0, MAX_INPUT_LENGTH),
  });

  const url = 'https://api.openai.com/v1/chat/completions';
  const body = {
    model,
    messages,
    temperature: 0.7,
    max_tokens: 2048,
  };

  const headers = {
    Authorization: `Bearer ${apiKey}`,
  };

  const res = await postJson(url, body, headers);
  if (res.status >= 400) {
    const errorMsg = res.data?.error?.message || `OpenAI returned HTTP status ${res.status}`;
    throw new Error(`OpenAI Error: ${sanitizeErrorMessage(errorMsg)}`);
  }

  const replyText = res.data?.choices?.[0]?.message?.content;
  if (!replyText || !replyText.trim()) {
    throw new Error('OpenAI returned an empty response. Please try again.');
  }

  return replyText.trim();
}

/**
 * Query n8n Webhook workflow
 */
async function queryN8N(prompt, conversationId, history = [], memories = []) {
  const webhookUrl = (process.env.N8N_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    throw new Error('N8N_WEBHOOK_URL is not configured.');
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
 * Unified generation entrypoint
 * Does NOT return hard-coded or simulated answers.
 * If credentials are missing, throws a clear setup error describing required environment variables.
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
    throw new Error(`Message exceeds maximum limit of ${MAX_INPUT_LENGTH} characters.`);
  }

  const provider = detectProvider();

  if (provider === 'azure_openai') {
    return {
      text: await queryAzureOpenAI(cleanPrompt, history, memories),
      provider: 'azure_openai',
      label: 'AZURE OPENAI',
    };
  }

  if (provider === 'gemini') {
    return {
      text: await queryGemini(cleanPrompt, history, memories),
      provider: 'gemini',
      label: 'GOOGLE GEMINI',
    };
  }

  if (provider === 'openai') {
    return {
      text: await queryOpenAI(cleanPrompt, history, memories),
      provider: 'openai',
      label: 'OPENAI',
    };
  }

  if (provider === 'n8n') {
    return {
      text: await queryN8N(cleanPrompt, conversationId, history, memories),
      provider: 'n8n',
      label: 'N8N WORKFLOW',
    };
  }

  // No provider configured: reject with clear setup instructions (no simulated fake answers)
  const setupError = new Error(
    'AI Provider Setup Required: No AI provider credentials configured in Netlify. ' +
    'Please set AZURE_OPENAI_API_KEY (with AZURE_OPENAI_ENDPOINT & AZURE_OPENAI_DEPLOYMENT_NAME), ' +
    'or GEMINI_API_KEY in Netlify Site Configuration → Environment Variables, then redeploy.'
  );
  setupError.setupRequired = true;
  setupError.statusCode = 503;
  throw setupError;
}

/**
 * Report current AI configuration status
 */
function getAiStatus() {
  const provider = detectProvider();

  if (provider === 'azure_openai') {
    const deployment = process.env.AZURE_OPENAI_DEPLOYMENT_NAME || 'Not specified';
    return {
      configured: true,
      provider: 'azure_openai',
      label: `AZURE OPENAI (${deployment})`,
      deployment,
    };
  }

  if (provider === 'gemini') {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    return {
      configured: true,
      provider: 'gemini',
      label: `GEMINI (${model})`,
      model,
    };
  }

  if (provider === 'openai') {
    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    return {
      configured: true,
      provider: 'openai',
      label: `OPENAI (${model})`,
      model,
    };
  }

  if (provider === 'n8n') {
    return {
      configured: true,
      provider: 'n8n',
      label: 'N8N WORKFLOW',
    };
  }

  return {
    configured: false,
    provider: 'none',
    label: 'SETUP REQUIRED',
    setupInstructions:
      'Configure AI credentials in Netlify Site Configuration → Environment Variables. ' +
      'Supported: Azure OpenAI (AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, AZURE_OPENAI_DEPLOYMENT_NAME) or Google Gemini (GEMINI_API_KEY).',
  };
}

module.exports = {
  generateAiReply,
  getAiStatus,
  detectProvider,
  sanitizeErrorMessage,
  MAX_INPUT_LENGTH,
};
