'use strict';

// ----------------- DOM Element Selectors -----------------
const historyEl = document.querySelector('#history');
const welcomeEl = document.querySelector('#welcome');
const messagesEl = document.querySelector('#messages');
const formEl = document.querySelector('#composer');
const promptEl = document.querySelector('#prompt');
const sendBtn = document.querySelector('#send-btn');
const newChatBtn = document.querySelector('#new-chat');
const modeLabel = document.querySelector('#mode-label');
const modeNote = document.querySelector('#mode-note');
const statusDot = document.querySelector('#status-dot');
const setupBanner = document.querySelector('#setup-banner');

// Auth elements
const userOrb = document.querySelector('#user-orb');
const userDisplayName = document.querySelector('#user-display-name');
const userAccountStatus = document.querySelector('#user-account-status');
const authActionBtn = document.querySelector('#auth-action-btn');
const authModal = document.querySelector('#auth-modal');
const closeAuthModalBtn = document.querySelector('#close-auth-modal');
const authForm = document.querySelector('#auth-form');
const authError = document.querySelector('#auth-error');
const authUsernameInput = document.querySelector('#auth-username');
const authPasswordInput = document.querySelector('#auth-password');
const authSubmitBtn = document.querySelector('#auth-submit-btn');
const tabLogin = document.querySelector('#tab-login');
const tabRegister = document.querySelector('#tab-register');
const authModalTitle = document.querySelector('#auth-modal-title');

// Modals & Tools
const desktopModal = document.querySelector('#desktop-modal');
const closeDesktopModalBtn = document.querySelector('#close-desktop-modal');
const dismissDesktopModalBtn = document.querySelector('#dismiss-desktop-modal');

const toolModal = document.querySelector('#tool-modal');
const toolModalTitle = document.querySelector('#tool-modal-title');
const toolInputLabel = document.querySelector('#tool-input-label');
const toolInput = document.querySelector('#tool-input');
const toolForm = document.querySelector('#tool-form');
const closeToolModalBtn = document.querySelector('#close-tool-modal');

const mobileMenuToggle = document.querySelector('#mobile-menu-toggle');
const sidebar = document.querySelector('#sidebar');

// Settings / AI Provider elements
const openSettingsBtn = document.querySelector('#open-settings-btn');
const bannerSettingsBtn = document.querySelector('#banner-settings-btn');
const settingsKeyPill = document.querySelector('#settings-key-pill');
const settingsModal = document.querySelector('#settings-modal');
const closeSettingsModalBtn = document.querySelector('#close-settings-modal');
const sharedKeyStatus = document.querySelector('#shared-key-status');
const sharedKeyDetail = document.querySelector('#shared-key-detail');
const useCustomKeyToggle = document.querySelector('#use-custom-key-toggle');
const customKeyFields = document.querySelector('#custom-key-fields');
const customProviderSelect = document.querySelector('#custom-provider');
const azureFields = document.querySelector('#azure-fields');
const modelField = document.querySelector('#model-field');
const customAzureEndpoint = document.querySelector('#custom-azure-endpoint');
const customAzureDeployment = document.querySelector('#custom-azure-deployment');
const customAzureVersion = document.querySelector('#custom-azure-version');
const customModelInput = document.querySelector('#custom-model');
const customApiKeyInput = document.querySelector('#custom-api-key');
const settingsError = document.querySelector('#settings-error');
const settingsForm = document.querySelector('#settings-form');
const clearCustomKeyBtn = document.querySelector('#clear-custom-key-btn');

// ----------------- Application State -----------------
let activeId = null;
let speakReplies = false;
let currentUser = null; // { id, username } or null
let currentAuthMode = 'login'; // 'login' | 'register'
let pendingToolAction = null; // { tool, resolve }
let serverHealth = null;
// Visitor API key is kept strictly in memory only (never localStorage, sessionStorage, or DB)
let visitorAiConfig = null;

// ----------------- API Helper -----------------
function getAuthToken() {
  return localStorage.getItem('jarvis_auth_token') || '';
}

function setAuthToken(token) {
  if (token) {
    localStorage.setItem('jarvis_auth_token', token);
  } else {
    localStorage.removeItem('jarvis_auth_token');
  }
}

async function api(path, options = {}) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  const token = getAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(path, { ...options, headers });
  let data;
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    const errorMsg = data.error || data.message || `Request failed (HTTP ${response.status})`;
    const error = new Error(errorMsg);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

// ----------------- Auth Handlers -----------------
async function checkAuthSession() {
  const token = getAuthToken();
  if (!token) {
    setGuestState();
    return;
  }

  try {
    const res = await api('/api/auth/me');
    if (res.authenticated && res.user) {
      setAuthenticatedState(res.user);
    } else {
      setGuestState();
    }
  } catch (err) {
    console.warn('[AUTH] Session verification failed, falling back to guest mode:', err.message);
    setGuestState();
  }
}

function setAuthenticatedState(user) {
  currentUser = user;
  const initial = user.username ? user.username[0].toUpperCase() : 'U';
  userOrb.textContent = initial;
  userDisplayName.textContent = user.username;
  userAccountStatus.textContent = 'Synced cloud account';
  authActionBtn.textContent = 'Sign Out';
  authActionBtn.title = 'Sign out of this account';
}

function setGuestState() {
  currentUser = null;
  setAuthToken(null);
  userOrb.textContent = 'G';
  userDisplayName.textContent = 'Guest User';
  userAccountStatus.textContent = 'Local browser storage';
  authActionBtn.textContent = 'Sign In';
  authActionBtn.title = 'Sign in or create a synced account';
}

function openAuthModal(mode = 'login') {
  currentAuthMode = mode;
  authError.hidden = true;
  authUsernameInput.value = '';
  authPasswordInput.value = '';

  if (mode === 'login') {
    tabLogin.classList.add('active');
    tabRegister.classList.remove('active');
    authModalTitle.textContent = 'Sign In to JARVIS';
    authSubmitBtn.textContent = 'Sign In';
  } else {
    tabRegister.classList.add('active');
    tabLogin.classList.remove('active');
    authModalTitle.textContent = 'Create JARVIS Account';
    authSubmitBtn.textContent = 'Create Account';
  }

  authModal.hidden = false;
  authUsernameInput.focus();
}

function closeAuthModal() {
  authModal.hidden = true;
}

tabLogin.addEventListener('click', () => openAuthModal('login'));
tabRegister.addEventListener('click', () => openAuthModal('register'));
closeAuthModalBtn.addEventListener('click', closeAuthModal);

authActionBtn.addEventListener('click', () => {
  if (currentUser) {
    if (confirm(`Sign out of account "${currentUser.username}"?`)) {
      setGuestState();
      activeId = null;
      messagesEl.replaceChildren();
      messagesEl.classList.remove('visible');
      welcomeEl.hidden = false;
      loadHistory();
    }
  } else {
    openAuthModal('login');
  }
});

authForm.addEventListener('submit', async event => {
  event.preventDefault();
  authError.hidden = true;
  authSubmitBtn.disabled = true;
  authSubmitBtn.textContent = 'Processing…';

  const username = authUsernameInput.value.trim();
  const password = authPasswordInput.value;
  const endpoint = currentAuthMode === 'login' ? '/api/auth/login' : '/api/auth/register';

  try {
    const res = await api(endpoint, {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    if (res.token) {
      setAuthToken(res.token);
      setAuthenticatedState(res.user);
      closeAuthModal();
      activeId = null;
      await loadHistory();
      if (historyEl.children.length > 0) {
        historyEl.children[0].click();
      } else {
        newConversation();
      }
    }
  } catch (err) {
    authError.textContent = err.message;
    authError.hidden = false;
  } finally {
    authSubmitBtn.disabled = false;
    authSubmitBtn.textContent = currentAuthMode === 'login' ? 'Sign In' : 'Create Account';
  }
});

// ----------------- Conversation & History -----------------
function renderHistory(rows) {
  historyEl.replaceChildren();
  if (!rows || rows.length === 0) {
    const emptyNotice = document.createElement('div');
    emptyNotice.style.padding = '12px 10px';
    emptyNotice.style.fontSize = '11px';
    emptyNotice.style.color = '#62768a';
    emptyNotice.textContent = 'No conversations yet.';
    historyEl.append(emptyNotice);
    return;
  }

  rows.forEach(row => {
    const container = document.createElement('button');
    container.title = row.title;

    const titleSpan = document.createElement('span');
    titleSpan.className = 'title';
    titleSpan.textContent = row.title;

    const delBtn = document.createElement('span');
    delBtn.className = 'del-btn';
    delBtn.textContent = '✕';
    delBtn.title = 'Delete conversation';

    delBtn.onclick = async ev => {
      ev.stopPropagation();
      if (confirm(`Delete conversation "${row.title}"?`)) {
        try {
          await api(`/api/conversations/${row.id}`, { method: 'DELETE' });
          if (activeId === row.id) {
            activeId = null;
            messagesEl.replaceChildren();
            messagesEl.classList.remove('visible');
            welcomeEl.hidden = false;
          }
          await loadHistory();
        } catch (err) {
          alert('Could not delete conversation: ' + err.message);
        }
      }
    };

    container.append(titleSpan, delBtn);

    container.onclick = () => {
      openConversation(row.id);
      if (window.innerWidth <= 768) {
        sidebar.classList.remove('open');
      }
    };

    if (row.id === activeId) {
      container.classList.add('selected');
    }
    historyEl.append(container);
  });
}

async function loadHistory() {
  try {
    const rows = await api('/api/conversations');
    renderHistory(rows);
    return rows;
  } catch (err) {
    console.warn('[HISTORY] Could not load conversations:', err.message);
    return [];
  }
}

function addBubble(role, content) {
  const item = document.createElement('div');
  item.className = `message ${role}`;

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? 'YOU' : 'J';

  const body = document.createElement('div');
  body.className = 'message-body';

  const name = document.createElement('div');
  name.className = 'message-name';
  name.textContent = role === 'user' ? (currentUser ? currentUser.username.toUpperCase() : 'YOU') : 'JARVIS';

  const text = document.createElement('div');
  text.textContent = content;

  body.append(name, text);
  item.append(avatar, body);
  messagesEl.append(item);

  // Vocal feedback if enabled
  if (role === 'assistant' && speakReplies && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    // Clean markdown symbols for cleaner speech
    const cleanSpeech = content.replace(/[*#_`~[\]]/g, '');
    const utterance = new SpeechSynthesisUtterance(cleanSpeech);
    utterance.lang = navigator.language || 'en-US';
    speechSynthesis.speak(utterance);
  }
}

function showTypingBubble() {
  const item = document.createElement('div');
  item.className = 'message assistant';
  item.id = 'typing-indicator';

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = 'J';

  const body = document.createElement('div');
  body.className = 'message-body';

  const bubble = document.createElement('div');
  bubble.className = 'typing-bubble';
  bubble.innerHTML = '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span><span style="margin-left:6px">JARVIS is thinking…</span>';

  body.append(bubble);
  item.append(avatar, body);
  messagesEl.append(item);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function removeTypingBubble() {
  const el = document.querySelector('#typing-indicator');
  if (el) el.remove();
}

function showErrorBubble(errorMessage, retryText = null, isSetupRequired = false) {
  const wrap = document.createElement('div');
  wrap.className = 'error-bubble';

  const heading = document.createElement('strong');
  heading.textContent = isSetupRequired ? '⚙️ AI Provider Setup Required' : '⚠️ Request Issue';

  const msg = document.createElement('div');
  msg.textContent = errorMessage;

  wrap.append(heading, msg);

  if (isSetupRequired) {
    const setupBtn = document.createElement('button');
    setupBtn.className = 'retry-btn';
    setupBtn.style.marginRight = '8px';
    setupBtn.textContent = '⚙ Open Settings → AI Provider';
    setupBtn.onclick = () => openSettingsModal();
    wrap.append(setupBtn);
  }

  if (retryText) {
    const retryBtn = document.createElement('button');
    retryBtn.className = 'retry-btn';
    retryBtn.innerHTML = '🔄 Retry Prompt';
    retryBtn.onclick = () => {
      wrap.remove();
      sendMessage(retryText);
    };
    wrap.append(retryBtn);
  }

  messagesEl.append(wrap);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function openConversation(id) {
  activeId = id;
  try {
    const rows = await api(`/api/conversations/${id}/messages`);
    messagesEl.replaceChildren();
    rows.forEach(row => addBubble(row.role, row.content));
    welcomeEl.hidden = rows.length > 0;
    messagesEl.classList.toggle('visible', rows.length > 0);
    await loadHistory();
    messagesEl.scrollTop = messagesEl.scrollHeight;
  } catch (err) {
    showErrorBubble(`Could not load conversation: ${err.message}`);
  }
}

async function newConversation() {
  try {
    const row = await api('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title: 'New conversation' }),
    });
    activeId = row.id;
    messagesEl.replaceChildren();
    messagesEl.classList.remove('visible');
    welcomeEl.hidden = false;
    await loadHistory();
    promptEl.focus();
  } catch (err) {
    alert('Could not start new conversation: ' + err.message);
  }
}

async function sendMessage(text) {
  if (!text.trim()) return;
  const promptText = text.trim();

  if (!activeId) {
    try {
      const row = await api('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ title: 'New conversation' }),
      });
      activeId = row.id;
    } catch (err) {
      showErrorBubble('Could not initialize conversation: ' + err.message);
      return;
    }
  }

  welcomeEl.hidden = true;
  messagesEl.classList.add('visible');

  addBubble('user', promptText);
  promptEl.value = '';
  promptEl.style.height = 'auto';
  messagesEl.scrollTop = messagesEl.scrollHeight;

  // Show loading state
  showTypingBubble();
  sendBtn.disabled = true;

  try {
    const payload = { content: promptText };
    if (visitorAiConfig && visitorAiConfig.enabled === true) {
      payload.aiConfig = visitorAiConfig;
    }

    const result = await api(`/api/conversations/${activeId}/messages`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    removeTypingBubble();
    if (result.assistant && result.assistant.content) {
      addBubble('assistant', result.assistant.content);
    }
    await loadHistory();
  } catch (error) {
    removeTypingBubble();
    const isSetupRequired = Boolean(error.data && error.data.setup_required);
    showErrorBubble(error.message, promptText, isSetupRequired);
  } finally {
    sendBtn.disabled = false;
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
}

newChatBtn.addEventListener('click', newConversation);

formEl.addEventListener('submit', async event => {
  event.preventDefault();
  const text = promptEl.value;
  await sendMessage(text);
});

promptEl.addEventListener('input', () => {
  promptEl.style.height = 'auto';
  promptEl.style.height = `${Math.min(promptEl.scrollHeight, 130)}px`;
});

promptEl.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    formEl.requestSubmit();
  }
});

document.querySelectorAll('.suggestion').forEach(button => {
  button.addEventListener('click', () => {
    promptEl.value = button.dataset.prompt;
    formEl.requestSubmit();
  });
});

// ----------------- Interactive Tool Prompt Dialog -----------------
function promptToolInput(title, label, placeholder) {
  return new Promise(resolve => {
    toolModalTitle.textContent = title;
    toolInputLabel.textContent = label;
    toolInput.placeholder = placeholder;
    toolInput.value = '';
    pendingToolAction = resolve;
    toolModal.hidden = false;
    toolInput.focus();
  });
}

toolForm.addEventListener('submit', event => {
  event.preventDefault();
  const val = toolInput.value.trim();
  toolModal.hidden = true;
  if (pendingToolAction) {
    pendingToolAction(val);
    pendingToolAction = null;
  }
});

closeToolModalBtn.addEventListener('click', () => {
  toolModal.hidden = true;
  if (pendingToolAction) {
    pendingToolAction(null);
    pendingToolAction = null;
  }
});

// ----------------- Tool Runners -----------------
async function runTool(tool, query) {
  const wrap = document.createElement('div');
  wrap.className = 'tool-result';
  wrap.textContent = '⚙️ JARVIS is processing tool request…';
  messagesEl.append(wrap);
  welcomeEl.hidden = true;
  messagesEl.classList.add('visible');

  try {
    const data = await api('/api/tools', {
      method: 'POST',
      body: JSON.stringify({ tool, query }),
    });

    wrap.replaceChildren();

    if (tool === 'search') {
      const heading = document.createElement('strong');
      heading.textContent = `⌕ Web results for "${data.query}"`;
      wrap.append(heading);

      if (!data.results || data.results.length === 0) {
        const none = document.createElement('p');
        none.textContent = 'No instant search results found. Try refining your keywords.';
        wrap.append(none);
      } else {
        data.results.forEach(item => {
          const a = document.createElement('a');
          a.href = item.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.innerHTML = `<strong>${item.title}</strong><span>${item.text}</span>`;
          wrap.append(a);
        });
      }
    } else if (tool === 'weather') {
      const c = data.current;
      wrap.innerHTML = `<strong>☼ Weather Report · ${data.place}</strong>` +
        `Condition: ${c.condition}<br>` +
        `Temperature: ${c.temperature_2m}°C (Feels like ${c.apparent_temperature}°C)<br>` +
        `Relative Humidity: ${c.relative_humidity_2m}%<br>` +
        `Wind Speed: ${c.wind_speed_10m} km/h`;
    } else if (tool === 'calculator') {
      wrap.innerHTML = `<strong>＋ Calculation Result</strong><code>${data.query} = ${data.result}</code>`;
    } else if (tool === 'open_app') {
      desktopModal.hidden = false;
      wrap.innerHTML = `<strong>🛡️ Desktop Feature Notice</strong>${data.reason}`;
    } else if (tool === 'remember') {
      wrap.innerHTML = `<strong>♡ Memory Stored</strong>${data.message}`;
    } else if (tool === 'recall') {
      if (data.memories && data.memories.length > 0) {
        wrap.innerHTML = `<strong>▤ Saved Private Memories</strong><ul>${data.memories.map(m => `<li>${m}</li>`).join('')}</ul>`;
      } else {
        wrap.innerHTML = '<strong>▤ Saved Private Memories</strong>No memories saved yet. Use the <em>Remember</em> tool to store useful notes.';
      }
    } else {
      wrap.textContent = data.message || JSON.stringify(data);
    }
  } catch (error) {
    wrap.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = '⚠️ Tool Execution Error';
    const msg = document.createElement('div');
    msg.textContent = error.message;
    wrap.append(heading, msg);
  }

  messagesEl.scrollTop = messagesEl.scrollHeight;
}

// Tool Chips Event Listeners
document.querySelectorAll('.tool-chip[data-tool]').forEach(button => {
  button.addEventListener('click', async () => {
    const tool = button.dataset.tool;

    if (tool === 'open_app') {
      desktopModal.hidden = false;
      return;
    }

    let title = 'Tool Request';
    let label = 'Enter query';
    let placeholder = 'Type here…';

    if (tool === 'search') {
      title = 'Web Search';
      label = 'Search topic or query:';
      placeholder = 'e.g. quantum computing breakthrough';
    } else if (tool === 'weather') {
      title = 'Live Weather';
      label = 'City or location:';
      placeholder = 'e.g. London, Tokyo, New York';
    } else if (tool === 'calculator') {
      title = 'Calculator';
      label = 'Mathematical expression:';
      placeholder = 'e.g. (45 * 12) + 2^4';
    } else if (tool === 'remember') {
      title = 'Save Memory';
      label = 'Note to remember:';
      placeholder = 'e.g. Project deadline is next Friday';
    }

    const query = await promptToolInput(title, label, placeholder);
    if (query) {
      await runTool(tool, query);
    }
  });
});

document.querySelector('#recall-button').addEventListener('click', () => runTool('recall', ''));

// Desktop Modal close
closeDesktopModalBtn.addEventListener('click', () => { desktopModal.hidden = true; });
dismissDesktopModalBtn.addEventListener('click', () => { desktopModal.hidden = true; });

// Vocal Speech Synthesis Toggle
document.querySelector('#speak-button').addEventListener('click', event => {
  speakReplies = !speakReplies;
  event.currentTarget.innerHTML = `♫ <span>Speak: ${speakReplies ? 'on' : 'off'}</span>`;
  if (!speakReplies && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
  }
});

// Voice Input (Speech-to-Text)
const voiceBtn = document.querySelector('#voice-button');
voiceBtn.addEventListener('click', () => {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    alert('Voice recognition is not supported in this browser. Please try Google Chrome or Microsoft Edge.');
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = navigator.language || 'en-US';
  recognition.interimResults = false;

  voiceBtn.classList.add('listening');

  recognition.onresult = event => {
    const transcript = event.results[0][0].transcript;
    promptEl.value = transcript;
    formEl.requestSubmit();
  };

  recognition.onerror = event => {
    console.warn('[VOICE] Recognition error:', event.error);
    if (event.error === 'not-allowed') {
      alert('Microphone permission was denied. Please allow microphone access in your browser settings to use voice input.');
    } else {
      alert(`Could not hear voice input (${event.error}). Please check microphone connection and try again.`);
    }
  };

  recognition.onend = () => {
    voiceBtn.classList.remove('listening');
  };

  try {
    recognition.start();
  } catch (err) {
    voiceBtn.classList.remove('listening');
    console.error('[VOICE] Start error:', err);
  }
});

// Mobile menu toggle
mobileMenuToggle.addEventListener('click', () => {
  sidebar.classList.toggle('open');
});

// Setup Banner Dismiss & Open Settings
const dismissSetupBtn = document.querySelector('#dismiss-setup');
if (dismissSetupBtn) {
  dismissSetupBtn.addEventListener('click', () => {
    setupBanner.hidden = true;
  });
}

// ----------------- Settings: AI Provider (Memory-Only Visitor Key) -----------------
function syncProviderFieldsVisibility() {
  const provider = customProviderSelect.value;
  const isAzure = provider === 'azure_openai';
  azureFields.hidden = !isAzure;
  modelField.hidden = isAzure;
}

function updateAiModeDisplay() {
  if (visitorAiConfig && visitorAiConfig.enabled === true) {
    const labelMap = {
      openai: 'PERSONAL KEY · OPENAI',
      gemini: 'PERSONAL KEY · GEMINI',
      azure_openai: `PERSONAL KEY · AZURE (${visitorAiConfig.deploymentName})`,
    };
    const label = labelMap[visitorAiConfig.provider] || 'PERSONAL KEY';
    modeLabel.textContent = label;
    statusDot.className = '';
    modeNote.textContent = 'Using your personal API key (in memory only for this session) · Private per-user chat history';
    setupBanner.hidden = true;
    settingsKeyPill.textContent = 'Personal Key';
    settingsKeyPill.classList.add('custom-active');
    return;
  }

  settingsKeyPill.classList.remove('custom-active');
  if (serverHealth && serverHealth.ai_configured) {
    modeLabel.textContent = serverHealth.ai_label || serverHealth.assistant_mode.toUpperCase();
    statusDot.className = '';
    modeNote.textContent = `Using shared app key (${serverHealth.ai_label || serverHealth.assistant_mode}) · Private per-user chat history`;
    setupBanner.hidden = true;
    settingsKeyPill.textContent = 'Shared Key';
  } else {
    modeLabel.textContent = 'SETUP REQUIRED';
    statusDot.className = 'status-amber';
    modeNote.textContent = 'Setup required · Open Settings → AI Provider to use your own key, or configure Netlify env vars';
    setupBanner.hidden = false;
    settingsKeyPill.textContent = 'Setup';
  }
}

function openSettingsModal() {
  settingsError.hidden = true;

  if (serverHealth && serverHealth.ai_configured) {
    sharedKeyStatus.textContent = `ACTIVE · ${serverHealth.ai_label}`;
    sharedKeyStatus.className = 'status-badge configured';
    sharedKeyDetail.textContent = 'Shared app key is configured on Netlify. Server keys are never exposed to the browser.';
  } else {
    sharedKeyStatus.textContent = 'NOT CONFIGURED';
    sharedKeyStatus.className = 'status-badge unconfigured';
    sharedKeyDetail.textContent = 'No shared app key is configured in Netlify. Enable "Use my own API key" below to chat.';
  }

  const enabled = Boolean(visitorAiConfig && visitorAiConfig.enabled);
  useCustomKeyToggle.checked = enabled;
  customKeyFields.hidden = !enabled;

  if (visitorAiConfig) {
    customProviderSelect.value = visitorAiConfig.provider || 'openai';
    customApiKeyInput.value = visitorAiConfig.apiKey || '';
    customModelInput.value = visitorAiConfig.model || '';
    customAzureEndpoint.value = visitorAiConfig.endpoint || '';
    customAzureDeployment.value = visitorAiConfig.deploymentName || '';
    customAzureVersion.value = visitorAiConfig.apiVersion || '2024-08-01-preview';
  } else {
    customApiKeyInput.value = '';
  }

  syncProviderFieldsVisibility();
  settingsModal.hidden = false;
}

function clearVisitorKey() {
  visitorAiConfig = null;
  customApiKeyInput.value = '';
  customAzureEndpoint.value = '';
  customAzureDeployment.value = '';
  customModelInput.value = '';
  useCustomKeyToggle.checked = false;
  customKeyFields.hidden = true;
  settingsError.hidden = true;
  updateAiModeDisplay();
}

openSettingsBtn.addEventListener('click', () => {
  openSettingsModal();
  if (window.innerWidth <= 768) {
    sidebar.classList.remove('open');
  }
});

if (bannerSettingsBtn) {
  bannerSettingsBtn.addEventListener('click', openSettingsModal);
}

closeSettingsModalBtn.addEventListener('click', () => {
  settingsModal.hidden = true;
});

useCustomKeyToggle.addEventListener('change', () => {
  settingsError.hidden = true;
  customKeyFields.hidden = !useCustomKeyToggle.checked;
  syncProviderFieldsVisibility();
});

customProviderSelect.addEventListener('change', () => {
  settingsError.hidden = true;
  syncProviderFieldsVisibility();
});

clearCustomKeyBtn.addEventListener('click', () => {
  clearVisitorKey();
  settingsModal.hidden = true;
});

settingsForm.addEventListener('submit', event => {
  event.preventDefault();
  settingsError.hidden = true;

  if (!useCustomKeyToggle.checked) {
    clearVisitorKey();
    settingsModal.hidden = true;
    return;
  }

  const provider = customProviderSelect.value;
  const apiKey = customApiKeyInput.value.trim();

  if (!apiKey) {
    settingsError.textContent = 'Please enter your API key.';
    settingsError.hidden = false;
    return;
  }

  if (provider === 'azure_openai') {
    const endpoint = customAzureEndpoint.value.trim();
    const deploymentName = customAzureDeployment.value.trim();
    const apiVersion = customAzureVersion.value.trim() || '2024-08-01-preview';

    try {
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:') throw new Error('Must be HTTPS');
    } catch {
      settingsError.textContent = 'Please enter a valid HTTPS Azure OpenAI Endpoint URL.';
      settingsError.hidden = false;
      return;
    }

    if (!deploymentName) {
      settingsError.textContent = 'Please enter your Azure OpenAI Deployment Name.';
      settingsError.hidden = false;
      return;
    }

    visitorAiConfig = {
      enabled: true,
      provider: 'azure_openai',
      apiKey,
      endpoint: endpoint.replace(/\/+$/, ''),
      deploymentName,
      apiVersion,
    };
  } else {
    const model = customModelInput.value.trim();
    visitorAiConfig = {
      enabled: true,
      provider,
      apiKey,
      model: model || undefined,
    };
  }

  updateAiModeDisplay();
  settingsModal.hidden = true;
});

// Ensure in-memory visitor key is wiped on page unload
window.addEventListener('pagehide', clearVisitorKey);
window.addEventListener('beforeunload', clearVisitorKey);

// ----------------- App Initialization -----------------
(async () => {
  try {
    // Check user auth session
    await checkAuthSession();

    // Check backend health & AI provider status
    serverHealth = await api('/api/health');
    updateAiModeDisplay();

    // Load initial conversations
    const rows = await loadHistory();
    if (rows && rows.length > 0) {
      await openConversation(rows[0].id);
    }
  } catch (error) {
    console.error('[JARVIS] Initialization error:', error);
    modeLabel.textContent = 'OFFLINE';
    statusDot.className = 'status-amber';
    modeNote.textContent = 'Backend is currently offline or unreachable.';
  }
})();
