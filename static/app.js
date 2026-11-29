const historyEl = document.querySelector('#history');
const welcome = document.querySelector('#welcome');
const messagesEl = document.querySelector('#messages');
const form = document.querySelector('#composer');
const promptEl = document.querySelector('#prompt');
let activeId = null;
let speakReplies = false;

async function api(path, options = {}) {
  const response = await fetch(path, { headers: {'Content-Type':'application/json'}, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function renderHistory(rows) {
  historyEl.replaceChildren();
  rows.forEach(row => {
    const button = document.createElement('button');
    button.textContent = row.title;
    button.title = row.title;
    button.onclick = () => openConversation(row.id);
    if (row.id === activeId) button.classList.add('selected');
    historyEl.append(button);
  });
}
async function loadHistory() {
  renderHistory(await api('/api/conversations'));
}
function addBubble(role, content) {
  const item = document.createElement('div');
  item.className = `message ${role}`;
  const avatar = document.createElement('div'); avatar.className = 'avatar'; avatar.textContent = role === 'user' ? 'R' : 'J';
  const body = document.createElement('div'); body.className = 'message-body';
  const name = document.createElement('div'); name.className = 'message-name'; name.textContent = role === 'user' ? 'YOU' : 'JARVIS';
  const text = document.createElement('div'); text.textContent = content;
  body.append(name, text); item.append(avatar, body); messagesEl.append(item);
  if (role === 'assistant' && speakReplies && 'speechSynthesis' in window) { speechSynthesis.cancel(); const utterance = new SpeechSynthesisUtterance(content); utterance.lang = navigator.language || 'en-US'; speechSynthesis.speak(utterance); }
}
async function openConversation(id) {
  activeId = id;
  const rows = await api(`/api/conversations/${id}/messages`);
  messagesEl.replaceChildren();
  rows.forEach(row => addBubble(row.role, row.content));
  welcome.hidden = rows.length > 0;
  messagesEl.classList.toggle('visible', rows.length > 0);
  await loadHistory();
  messagesEl.scrollTop = messagesEl.scrollHeight;
}
async function newConversation() {
  const row = await api('/api/conversations', {method:'POST', body:'{}'});
  activeId = row.id;
  messagesEl.replaceChildren(); messagesEl.classList.remove('visible'); welcome.hidden = false;
  await loadHistory(); promptEl.focus();
}
async function sendMessage(text) {
  if (!text.trim()) return;
  if (!activeId) await newConversation();
  welcome.hidden = true; messagesEl.classList.add('visible');
  const result = await api(`/api/conversations/${activeId}/messages`, {method:'POST', body:JSON.stringify({content:text.trim()})});
  addBubble('user', result.user.content); addBubble('assistant', result.assistant.content);
  promptEl.value = ''; promptEl.style.height = 'auto';
  messagesEl.scrollTop = messagesEl.scrollHeight;
  await loadHistory();
}
document.querySelector('#new-chat').addEventListener('click', newConversation);
form.addEventListener('submit', async event => {
  event.preventDefault(); const text = promptEl.value;
  try { await sendMessage(text); } catch (error) { alert(error.message); }
});
promptEl.addEventListener('input', () => { promptEl.style.height = 'auto'; promptEl.style.height = `${Math.min(promptEl.scrollHeight,130)}px`; });
promptEl.addEventListener('keydown', event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); form.requestSubmit(); } });
document.querySelectorAll('.suggestion').forEach(button => button.addEventListener('click', () => { promptEl.value = button.dataset.prompt; form.requestSubmit(); }));
async function runTool(tool, query) {
  const wrap = document.createElement('div'); wrap.className = 'tool-result'; wrap.textContent = 'Working…'; messagesEl.append(wrap); welcome.hidden = true; messagesEl.classList.add('visible');
  try {
    const data = await api('/api/tools', {method:'POST', body:JSON.stringify({tool,query})});
    wrap.replaceChildren();
    if (tool === 'search') {
      const heading = document.createElement('strong'); heading.textContent = `Web results for “${data.query}”`; wrap.append(heading);
      if (!data.results.length) { const none = document.createElement('p'); none.textContent = 'No instant results found. Try a more specific search.'; wrap.append(none); }
      data.results.forEach(item => { const a=document.createElement('a'); a.href=item.url; a.target='_blank'; a.rel='noopener noreferrer'; a.textContent=item.text; wrap.append(a); });
    } else if (tool === 'weather') { const c=data.current; wrap.textContent=`${data.place} · ${c.condition}, ${c.temperature_2m}°C (feels ${c.apparent_temperature}°C) · humidity ${c.relative_humidity_2m}% · wind ${c.wind_speed_10m} km/h`; }
    else if (tool === 'recall') wrap.textContent=data.memories.length ? `I remember:\n${data.memories.map(x=>'• '+x).join('\n')}` : 'No saved memories yet. Use Remember to save a note.';
    else wrap.textContent=data.result ? `${query} = ${data.result}` : data.message;
  } catch (error) { wrap.textContent=error.message; }
  messagesEl.scrollTop=messagesEl.scrollHeight;
}
document.querySelectorAll('.tool-chip[data-tool]').forEach(button => button.addEventListener('click', async () => {
  const tool=button.dataset.tool; let question=tool==='search'?'What should I search the web for?':tool==='weather'?'Which city’s weather?':tool==='calculator'?'What should I calculate?':tool==='open_app'?'Open which app? (Calculator or Notepad)': 'What should I remember?';
  const query=window.prompt(question); if (query?.trim()) await runTool(tool,query.trim());
}));
document.querySelector('#speak-button').addEventListener('click', event => { speakReplies=!speakReplies; event.currentTarget.innerHTML=`♫ <span>Speak: ${speakReplies?'on':'off'}</span>`; if (!speakReplies && 'speechSynthesis' in window) speechSynthesis.cancel(); });
document.querySelector('#recall-button').addEventListener('click', () => runTool('recall',''));
document.querySelector('#voice-button').addEventListener('click', () => {
  const Recognition=window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) { alert('Voice input is not supported in this browser. Try Microsoft Edge or Chrome.'); return; }
  const recognition=new Recognition(); recognition.lang=navigator.language || 'en-US'; recognition.interimResults=false;
  document.querySelector('#voice-button').classList.add('listening');
  recognition.onresult=event=>{ promptEl.value=event.results[0][0].transcript; form.requestSubmit(); };
  recognition.onerror=()=>alert('Could not hear that. Check microphone access and try again.');
  recognition.onend=()=>document.querySelector('#voice-button').classList.remove('listening'); recognition.start();
});
(async () => {
  try {
    const [rows, health] = await Promise.all([api('/api/conversations'), api('/api/health')]);
    renderHistory(rows);
    if (health.assistant_mode === 'n8n') {
      document.querySelector('#mode-label').textContent = 'N8N · GEMINI';
      document.querySelector('#mode-note').textContent = 'Connected through your n8n workflow · chat history is saved locally.';
    }
    if (rows.length) await openConversation(rows[0].id);
  }
  catch (error) { console.error(error); }
})();
