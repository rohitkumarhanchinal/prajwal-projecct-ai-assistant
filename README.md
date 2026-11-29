# JARVIS — Personal AI Assistant

JARVIS is a local-first assistant dashboard with a Flask backend and SQLite history. It includes chat (demo replies by default, optional n8n/Gemini AI), browser speech input and spoken replies, web search, current weather, a safe calculator, saved memories, and an allowlist for opening Windows Calculator and Notepad. Search and weather need an internet connection. Speech recognition and speech synthesis depend on browser support; microphone access generally requires localhost or HTTPS. AI generated answers require the optional n8n workflow below.

## Cost and privacy

- Running this app locally: ₹0 hosting cost.
- Flask and SQLite: free/open-source.
- n8n: self-hosting the community edition can avoid a hosted subscription, but needs a computer/server that stays on. n8n Cloud is a separate paid service.
- Gemini API: Google currently lists a free tier for some models, with quotas and availability that can change. Free-tier data may be used to improve Google products; don't send sensitive personal data. Check the [official Gemini API pricing page](https://ai.google.dev/gemini-api/docs/pricing) before selecting a model. This project does not enable billing or use a paid model automatically.
- n8n or Gemini usage is not activated until you configure credentials and the webhook.

## Part A — Run the JARVIS web app

Windows 10/11 and Python 3.10+ are recommended.

1. Open PowerShell in this project folder.
2. Create and activate a Python environment:

   ```powershell
   py -3 -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

   If PowerShell blocks activation, run `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` in that terminal, then activate again.

3. Install Flask and start the server:

   ```powershell
   python -m pip install --upgrade pip
   pip install -r requirements.txt
   python app.py
   ```

4. Open <http://127.0.0.1:5000>. The page will say **DEMO MODE** until n8n is configured. Press `Ctrl+C` in PowerShell to stop the app.

### Deploy the full app on Render

This repository includes a `render.yaml` Blueprint for the Flask app. In Render, choose **New → Blueprint**, connect this GitHub repository, then create the service from the Blueprint. Render builds the Python app, starts it with Gunicorn, and checks `/api/health`. The generated `onrender.com` address serves both the dashboard and its API. Netlify can host the static dashboard files but cannot run this Flask backend, so it cannot host the complete app by itself.

The Blueprint uses `/tmp/jarvis.db`; chat and memory data on a free service can disappear when the service restarts or redeploys. Keep durable user data in a managed database before relying on it long term.

Use the toolbar under the chat box for Search, Weather, Calculate, Open app, and Remember. Calculator and Notepad are the only apps the backend will launch. Saved memories are stored in the same local SQLite database as chats. The Voice button transcribes a spoken message; Speak toggles spoken assistant replies.

## Part B — Build the n8n workflow

Create a workflow with this shape:

```text
Webhook (POST) → Basic LLM Chain → Respond to Webhook
                         ↑
                Google Gemini Chat Model
```

1. In n8n, create a **Webhook** node. Set method to `POST`, choose a path such as `jarvis-chat`, and configure it to respond using a **Respond to Webhook** node. Save the workflow.
2. Add a **Basic LLM Chain** node. Set its prompt to the incoming chat text. The webhook body contains `chatInput`, `message`, `conversationId`, and recent `history`. In n8n expressions, the webhook data may be under `$json.body`; use the input picker to select `body.chatInput` (or `chatInput` if your node exposes the body fields directly).
3. Add a **Google Gemini Chat Model** node to the chain's model input. Create/select Google Gemini credentials using a key from Google AI Studio. Keep this key in n8n credentials; never paste it into `static/app.js` or `index.html`.
4. Connect the chain output to **Respond to Webhook**. Return a JSON object with a string field called `output`, for example:

   ```json
   { "output": "The generated reply text" }
   ```

   Use the chain's output field from the n8n input picker when setting the response body. JARVIS also accepts `response`, `text`, `answer`, or `message` for convenience.
5. Activate the workflow. Copy its **Production URL** (not the Test URL). Test it from n8n first; it should accept JSON with a `chatInput` field and return the reply object.

Node labels and expression paths can differ slightly across n8n releases. Use the Webhook node's input picker to confirm whether fields appear under `body`.

## Part C — Connect the app to n8n

Stop Flask with `Ctrl+C`, then set the webhook URL in the same PowerShell window and restart:

```powershell
$env:N8N_WEBHOOK_URL = "PASTE_YOUR_N8N_PRODUCTION_WEBHOOK_URL"
python app.py
```

The dashboard should show **N8N · GEMINI**. The Flask server calls n8n; the browser does not call the webhook directly. The endpoint is not exposed in frontend source. For a public deployment, add authentication/rate limits and configure HTTPS.

Optional shared secret: set `$env:N8N_WEBHOOK_SECRET = "your-long-random-value"` before running the app, and configure the n8n workflow to reject requests whose `X-Jarvis-Token` header does not match. Do not share a real secret in screenshots or commit it to Git.

To return to demo mode, stop Flask and run `Remove-Item Env:N8N_WEBHOOK_URL` in PowerShell, then restart.

## Try the complete flow

1. Send a message in JARVIS.
2. Confirm an execution appears in n8n.
3. Confirm Gemini's reply appears in the JARVIS chat.
4. Refresh JARVIS; the conversation should still appear in Recent Conversations.
5. Open <http://127.0.0.1:5000/api/health>; it reports `assistant_mode` as `n8n` or `demo`.

SQLite stores the chat database in `instance/jarvis.db`. The app sends the current message, a conversation ID, and up to 12 recent turns to n8n so the workflow can provide context. It binds to `127.0.0.1` by default and is intended for local development/demo use.

## Files

```text
app.py                 Flask routes, SQLite history, n8n webhook proxy
static/index.html      JARVIS dashboard markup
static/styles.css      Responsive dark interface
static/app.js          Chat, history, and mode indicator
requirements.txt       Python dependency list
.env.example           Optional configuration reference
instance/jarvis.db     Created at runtime; local chat history
```

## Current capabilities and next steps

1. **Ready:** dashboard, local conversations and memories, browser voice, search, weather, calculator, and allowlisted app launching.
2. **Configure AI:** connect an n8n workflow and Gemini credentials using the instructions above.
3. **Optional next step:** package the web UI as a Windows desktop app and add authentication before any network-facing deployment.
