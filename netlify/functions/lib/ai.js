'use strict';

const https = require('https');
const http = require('http');

const MAX_INPUT_LENGTH = 4000;
const REQUEST_TIMEOUT_MS = 25000;
const VISITOR_PROVIDERS = new Set(['openai', 'gemini', 'azure_openai']);

/**
 * Mask sensitive values (like API keys) in URLs and error messages
 */
function sanitizeErrorMessage(msg, extraSecrets = []) {
  if (!msg || typeof msg !== 'string') return 'An unknown error occurred.';
  let clean = msg
    .replace(/key=([^&\s]+)/gi, 'key=[REDACTED]')
    .replace(/api-key:?\s*([^\s,]+)/gi, 'api-key: [REDACTED]')
    .replace(/Bearer\s+([^\s,]+)/gi, 'Bearer [REDACTED]');

  if (Array.isArray(extraSecrets)) {
    for (const secret of extraSecrets) {
      if (typeof secret === 'string' && secret.trim().length >= 6) {
        clean = clean.split(secret.trim()).join('[REDACTED]');
      }
    }
  }
  return clean;
}

/**
 * Validate visitor-supplied AI configuration (in-memory per-request only)
 */
function validateVisitorAiConfig(aiConfig) {
  if (!aiConfig || typeof aiConfig !== 'object' || aiConfig.enabled !== true) {
    return null;
  }

  const fail = message => {
    const err = new Error(message);
    err.validationError = true;
    err.statusCode = 400;
    throw err;
  };

  const provider = typeof aiConfig.provider === 'string' ? aiConfig.provider.trim() : '';
  if (!VISITOR_PROVIDERS.has(provider)) {
    fail('Unsupported AI provider. Choose OpenAI, Gemini, or Azure OpenAI.');
  }

  const apiKey = typeof aiConfig.apiKey === 'string' ? aiConfig.apiKey.trim() : '';
  if (!apiKey) {
    fail('An API key is required when "Use my own API key" is enabled.');
  }
  if (apiKey.length > 512 || /[\r\n\s]/.test(apiKey)) {
    fail('Invalid API key format.');
  }

  if (provider === 'azure_openai') {
    const rawEndpoint = typeof aiConfig.endpoint === 'string' ? aiConfig.endpoint.trim() : '';
    if (!rawEndpoint) {
      fail('Azure OpenAI requires an Endpoint URL.');
    }
    let parsedUrl;
    try {
      parsedUrl = new URL(rawEndpoint);
    } catch {
      fail('Azure OpenAI Endpoint must be a valid HTTPS URL (e.g. https://your-resource.openai.azure.com).');
    }
    if (parsedUrl.protocol !== 'https:') {
      fail('Azure OpenAI Endpoint must use HTTPS.');
    }

    const deploymentName = typeof aiConfig.deploymentName === 'string' ? aiConfig.deploymentName.trim() : '';
    if (!deploymentName || deploymentName.length > 128) {
      fail('Azure OpenAI requires a valid Deployment Name.');
    }

    const apiVersion =
      typeof aiConfig.apiVersion === 'string' && aiConfig.apiVersion.trim()
        ? aiConfig.apiVersion.trim()
        : '2024-08-01-preview';
    if (apiVersion.length > 64 || !/^[a-zA-Z0-9.-]+$/.test(apiVersion)) {
      fail('Invalid Azure OpenAI API Version.');
    }

    return {
      enabled: true,
      provider,
      apiKey,
      endpoint: parsedUrl.origin,
      deploymentName,
      apiVersion,
    };
  }

  const model = typeof aiConfig.model === 'string' ? aiConfig.model.trim() : '';
  if (model && (model.length > 128 || !/^[a-zA-Z0-9._-]+$/.test(model))) {
    fail('Invalid model name format.');
  }

  return {
    enabled: true,
    provider,
    apiKey,
    model: model || undefined,
  };
}

/**
 * Perform an HTTP/HTTPS POST request with strict timeout and no secret leakage
 */
function postJson(urlStr, payload, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, secretsToMask = []) {
  return new Promise((resolve, reject) => {
    let url;
    try {
      url = new URL(urlStr);
    } catch (err) {
      return reject(new Error('Invalid URL: ' + sanitizeErrorMessage(err.message, secretsToMask)));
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
      reject(new Error(sanitizeErrorMessage(err.message, secretsToMask)));
    });

    req.write(bodyStr);
    req.end();
  });
}

/**
 * Determine active AI provider from server environment variables
 */
function detectProvider() {
  const hasAzure = Boolean(
    (process.env.AZURE_OPENAI_ENDPOINT || '').trim() ||
    (process.env.AZURE_OPENAI_API_KEY || '').trim() ||
    (process.env.AZURE_OPENAI_DEPLOYMENT_NAME || '').trim()
  );
  if (hasAzure) return 'azure_openai';

  const hasGemini = Boolean((process.env.GEMINI_API_KEY || '').trim());
  if (hasGemini) return 'gemini';

  const hasOpenAI = Boolean((process.env.OPENAI_API_KEY || '').trim());
  if (hasOpenAI) return 'openai';

  const hasN8N = Boolean((process.env.N8N_WEBHOOK_URL || '').trim());
  if (hasN8N) return 'n8n';

  return 'none';
}

function buildConversationMessages(prompt, history = [], memories = []) {
  let memoryContext = '';
  if (Array.isArray(memories) && memories.length > 0) {
    memoryContext = '\n\nSaved user memories to keep in mind:\n' + memories.map(m => `- ${m}`).join('\n');
  }

  const systemMessage =
    'You are J.A.R.V.I.S. (Just A Rather Very Intelligent System), a sophisticated, polite, and helpful AI assistant. ' +
    'Provide thoughtful, accurate, and direct responses using standard markdown.' +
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

  return { systemMessage, messages };
}

/**
 * Query Azure OpenAI
 */
async function queryAzureOpenAI(prompt, history = [], memories = [], overrides = null) {
  const endpoint = (overrides?.endpoint || process.env.AZURE_OPENAI_ENDPOINT || '').trim().replace(/\/+$/, '');
  const apiKey = (overrides?.apiKey || process.env.AZURE_OPENAI_API_KEY || '').trim();
  const deploymentName = (overrides?.deploymentName || process.env.AZURE_OPENAI_DEPLOYMENT_NAME || '').trim();
  const apiVersion = (overrides?.apiVersion || process.env.AZURE_OPENAI_API_VERSION || '2024-08-01-preview').trim();

  if (!overrides) {
    const missing = [];
    if (!endpoint) missing.push('AZURE_OPENAI_ENDPOINT');
    if (!apiKey) missing.push('AZURE_OPENAI_API_KEY');
    if (!deploymentName) missing.push('AZURE_OPENAI_DEPLOYMENT_NAME');

    if (missing.length > 0) {
      throw new Error(
        `Azure OpenAI configuration incomplete. Please set the following environment variables in Netlify: ${missing.join(', ')}.`
      );
    }
  }

  const { messages } = buildConversationMessages(prompt, history, memories);
  const url = `${endpoint}/openai/deployments/${encodeURIComponent(deploymentName)}/chat/completions?api-version=${encodeURIComponent(apiVersion)}`;

  const body = {
    messages,
    temperature: 0.7,
    max_tokens: 2048,
  };

  let res;
  try {
    res = await postJson(url, body, { 'api-key': apiKey }, REQUEST_TIMEOUT_MS, [apiKey]);
  } catch (err) {
    throw new Error(`Failed to reach Azure OpenAI: ${sanitizeErrorMessage(err.message, [apiKey])}`);
  }

  if (res.status >= 400) {
    const errorMsg = res.data?.error?.message || `Azure OpenAI returned HTTP status ${res.status}`;
    throw new Error(`Azure OpenAI Error: ${sanitizeErrorMessage(errorMsg, [apiKey])}`);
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
async function queryGemini(prompt, history = [], memories = [], overrides = null) {
  const apiKey = (overrides?.apiKey || process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY environment variable is not configured.');
  }

  const model = (overrides?.model || process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
  const { systemMessage } = buildConversationMessages(prompt, history, memories);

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
      parts: [{ text: systemMessage }],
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
    res = await postJson(endpoint, body, {}, REQUEST_TIMEOUT_MS, [apiKey]);
  } catch (err) {
    throw new Error(`Failed to reach Google Gemini API: ${sanitizeErrorMessage(err.message, [apiKey])}`);
  }

  if (res.status === 404 && model !== 'gemini-1.5-flash' && !overrides?.model) {
    const fallbackEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      res = await postJson(fallbackEndpoint, body, {}, REQUEST_TIMEOUT_MS, [apiKey]);
    } catch (err) {
      throw new Error(`Gemini fallback error: ${sanitizeErrorMessage(err.message, [apiKey])}`);
    }
  }

  if (res.status >= 400) {
    const errorMsg = res.data?.error?.message || `Gemini API returned HTTP status ${res.status}`;
    throw new Error(`Gemini API Error: ${sanitizeErrorMessage(errorMsg, [apiKey])}`);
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
async function queryOpenAI(prompt, history = [], memories = [], overrides = null) {
  const apiKey = (overrides?.apiKey || process.env.OPENAI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY environment variable is not configured.');
  }

  const model = (overrides?.model || process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
  const { messages } = buildConversationMessages(prompt, history, memories);

  const url = 'https://api.openai.com/v1/chat/completions';
  const body = {
    model,
    messages,
    temperature: 0.7,
    max_tokens: 2048,
  };

  let res;
  try {
    res = await postJson(url, body, { Authorization: `Bearer ${apiKey}` }, REQUEST_TIMEOUT_MS, [apiKey]);
  } catch (err) {
    throw new Error(`Failed to reach OpenAI: ${sanitizeErrorMessage(err.message, [apiKey])}`);
  }

  if (res.status >= 400) {
    const errorMsg = res.data?.error?.message || `OpenAI returned HTTP status ${res.status}`;
    throw new Error(`OpenAI Error: ${sanitizeErrorMessage(errorMsg, [apiKey])}`);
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

  const res = await postJson(webhookUrl, payload, headers, REQUEST_TIMEOUT_MS, secret ? [secret] : []);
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
 * Unified generation entrypoint.
 * Uses visitor's aiConfig ONLY when aiConfig.enabled === true; otherwise uses server environment variables.
 * Never persists or logs keys, and never returns simulated answers.
 */
async function generateAiReply({ prompt, conversationId, history = [], memories = [], aiConfig = null }) {
  if (!prompt || typeof prompt !== 'string') {
    const err = new Error('Message content is required.');
    err.validationError = true;
    err.statusCode = 400;
    throw err;
  }

  const cleanPrompt = prompt.trim();
  if (cleanPrompt.length === 0) {
    const err = new Error('Message cannot be empty.');
    err.validationError = true;
    err.statusCode = 400;
    throw err;
  }
  if (cleanPrompt.length > MAX_INPUT_LENGTH) {
    const err = new Error(`Message exceeds maximum limit of ${MAX_INPUT_LENGTH} characters.`);
    err.validationError = true;
    err.statusCode = 400;
    throw err;
  }

  // Visitor "Use my own API key" mode
  if (aiConfig && aiConfig.enabled === true) {
    const validated = validateVisitorAiConfig(aiConfig);

    if (validated.provider === 'azure_openai') {
      return {
        text: await queryAzureOpenAI(cleanPrompt, history, memories, validated),
        provider: 'azure_openai',
        label: `PERSONAL KEY · AZURE (${validated.deploymentName})`,
        keySource: 'visitor',
      };
    }

    if (validated.provider === 'gemini') {
      return {
        text: await queryGemini(cleanPrompt, history, memories, validated),
        provider: 'gemini',
        label: 'PERSONAL KEY · GEMINI',
        keySource: 'visitor',
      };
    }

    if (validated.provider === 'openai') {
      return {
        text: await queryOpenAI(cleanPrompt, history, memories, validated),
        provider: 'openai',
        label: 'PERSONAL KEY · OPENAI',
        keySource: 'visitor',
      };
    }
  }

  // Shared server environment key mode
  const provider = detectProvider();

  if (provider === 'azure_openai') {
    return {
      text: await queryAzureOpenAI(cleanPrompt, history, memories),
      provider: 'azure_openai',
      label: 'AZURE OPENAI',
      keySource: 'server',
    };
  }

  if (provider === 'gemini') {
    return {
      text: await queryGemini(cleanPrompt, history, memories),
      provider: 'gemini',
      label: 'GOOGLE GEMINI',
      keySource: 'server',
    };
  }

  if (provider === 'openai') {
    return {
      text: await queryOpenAI(cleanPrompt, history, memories),
      provider: 'openai',
      label: 'OPENAI',
      keySource: 'server',
    };
  }

  if (provider === 'n8n') {
    return {
      text: await queryN8N(cleanPrompt, conversationId, history, memories),
      provider: 'n8n',
      label: 'N8N WORKFLOW',
      keySource: 'server',
    };
  }

  const setupError = new Error(
    'AI Provider Setup Required: No shared app key is configured on the server. ' +
    'Open Settings → AI Provider to use your own API key for this session, or configure provider environment variables in Netlify.'
  );
  setupError.setupRequired = true;
  setupError.statusCode = 503;
  throw setupError;
}

/**
 * Report current server AI configuration status (never exposes keys)
 */
function getAiStatus() {
  const provider = detectProvider();

  if (provider === 'azure_openai') {
    const deployment = process.env.AZURE_OPENAI_DEPLOYMENT_NAME || 'Not specified';
    return {
      configured: true,
      provider: 'azure_openai',
      label: `AZURE OPENAI (${deployment})`,
      keySource: 'shared',
      deployment,
    };
  }

  if (provider === 'gemini') {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    return {
      configured: true,
      provider: 'gemini',
      label: `GEMINI (${model})`,
      keySource: 'shared',
      model,
    };
  }

  if (provider === 'openai') {
    const model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    return {
      configured: true,
      provider: 'openai',
      label: `OPENAI (${model})`,
      keySource: 'shared',
      model,
    };
  }

  if (provider === 'n8n') {
    return {
      configured: true,
      provider: 'n8n',
      label: 'N8N WORKFLOW',
      keySource: 'shared',
    };
  }

  return {
    configured: false,
    provider: 'none',
    label: 'SETUP REQUIRED',
    keySource: 'none',
    setupInstructions:
      'Configure AI credentials in Netlify Site Configuration → Environment Variables, or enable "Use my own API key" in Settings → AI Provider.',
  };
}

module.exports = {
  generateAiReply,
  getAiStatus,
  detectProvider,
  validateVisitorAiConfig,
  sanitizeErrorMessage,
  MAX_INPUT_LENGTH,
};
