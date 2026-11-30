'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const ai = require('../netlify/functions/lib/ai');

describe('AI Provider & Setup Handling', () => {
  it('reports setup mode when no API keys are configured', () => {
    const originalGeminiKey = process.env.GEMINI_API_KEY;
    const originalN8nUrl = process.env.N8N_WEBHOOK_URL;
    delete process.env.GEMINI_API_KEY;
    delete process.env.N8N_WEBHOOK_URL;

    try {
      const status = ai.getAiStatus();
      assert.equal(status.configured, false);
      assert.equal(status.provider, 'none');
      assert.equal(status.label, 'SETUP MODE');
      assert.ok(status.setupInstructions.includes('GEMINI_API_KEY'));
    } finally {
      if (originalGeminiKey) process.env.GEMINI_API_KEY = originalGeminiKey;
      if (originalN8nUrl) process.env.N8N_WEBHOOK_URL = originalN8nUrl;
    }
  });

  it('provides an intelligent and helpful setup reply in offline/setup mode', async () => {
    delete process.env.GEMINI_API_KEY;
    delete process.env.N8N_WEBHOOK_URL;

    // Greeting
    const greetingReply = await ai.generateAiReply({ prompt: 'Hello JARVIS' });
    assert.match(greetingReply, /JARVIS/i);
    assert.match(greetingReply, /Setup Mode/i);

    // Capabilities inquiry
    const helpReply = await ai.generateAiReply({ prompt: 'What can you do?' });
    assert.match(helpReply, /Current Capabilities/i);
    assert.match(helpReply, /Voice Assistant/i);
    assert.match(helpReply, /Web Search/i);

    // General question setup guide
    const setupGuide = await ai.generateAiReply({ prompt: 'Explain quantum entanglement' });
    assert.match(setupGuide, /AI Provider Required/i);
    assert.match(setupGuide, /Google AI Studio/i);
    assert.match(setupGuide, /GEMINI_API_KEY/i);
  });
});
