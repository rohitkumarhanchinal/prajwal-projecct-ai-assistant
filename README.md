# JARVIS — Personal AI Assistant (Netlify Web Edition)

An intelligent, futuristic personal AI assistant web application built for live deployment on **Netlify**. Designed to be shared with friends with zero server management, complete per-user privacy, speech input, text-to-speech, web search, weather, and a safe calculator.

---

## 🌟 Key Features

| Feature | Web Support | Implementation Details |
| :--- | :---: | :--- |
| **AI Chat** | ✅ Active | Powered by Google Gemini (or n8n) via serverless Netlify Functions. Secret keys are never exposed to clients. |
| **User Authentication** | ✅ Active | Multi-user accounts with cryptographically salted passwords (`scrypt`) and signed JWT session tokens. |
| **Private Chat & Memories** | ✅ Active | Strict access control ensures each user sees and modifies **only their own** conversations and memories. |
| **Voice Assistant** | ✅ Active | Browser Web Speech Recognition converts spoken queries to text. |
| **Text-to-Speech** | ✅ Active | Browser Speech Synthesis articulates assistant replies vocally (with an on/off toggle). |
| **Web Search** | ✅ Active | Real-time web topic lookup and reference search via server-side API proxy. |
| **Live Weather** | ✅ Active | Current temperature, humidity, wind speed, and conditions worldwide via Open-Meteo. |
| **Safe Calculator** | ✅ Active | Server-side mathematical AST parser evaluating expressions safely without `eval()`. |
| **Desktop App Launcher** | 🛡️ Disabled in Web | Web browsers run inside a secure sandbox that cannot spawn local `.exe` files on visitors' devices. |
| **Futuristic Dashboard** | ✅ Active | Dark HUD interface with responsive controls, typing indicators, and mobile support. |

---

## 🏗️ Architecture Overview

The project was migrated from a single-machine Python/Flask/local-SQLite setup into a modern, cloud-native **JAMstack** application tailored for Netlify:

```
prajwal/
├── public/                     # Static frontend published by Netlify
│   ├── index.html              # Responsive HUD dashboard & auth modals
│   ├── styles.css              # Dark theme styling, animations, mobile CSS
│   └── app.js                  # Frontend client, voice API, state manager
├── netlify/
│   └── functions/              # Serverless backend functions (Node.js)
│       ├── api.js              # Consolidated API router (/api/*)
│       ├── health.js           # Status & AI configuration diagnostics
│       ├── auth.js             # User registration, login, and session checks
│       ├── tools.js            # Calculator, weather, search, and app notice
│       ├── chat.js             # Message processing & AI orchestration
│       └── lib/
│           ├── auth.js         # Salted scrypt password hashing & JWT handling
│           ├── db.js           # Multi-backend data store (Netlify Blobs / Local)
│           ├── ai.js           # Google Gemini & n8n client with input validation
│           └── tools.js        # Safe arithmetic parser, weather, & search fetcher
├── scripts/
│   └── build.js                # Build script for asset synchronization
├── tests/                      # Automated test suite (node:test)
│   ├── auth.test.js            # Cryptography & token verification tests
│   ├── access.test.js          # Multi-user data isolation tests
│   ├── validation.test.js      # Input limits & payload validation tests
│   ├── tools.test.js           # Safe calculator & open app policy tests
│   └── ai.test.js              # AI setup mode & prompt formatting tests
├── netlify.toml                # Netlify build configuration & rewrite rules
├── server.js                   # Zero-dependency local development server
├── package.json                # Project dependencies and scripts
└── .env.example                # Reference environment variables
```

---

## 🚀 How to Deploy on Netlify

### Step 1: Push Code to GitHub
1. Create a new repository on your GitHub account (e.g. `jarvis-ai-assistant`).
2. In your terminal, initialize and push this project folder:
   ```bash
   git init
   git add .
   git commit -m "Deploy JARVIS on Netlify"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPOSITORY.git
   git push -u origin main
   ```

### Step 2: Connect Repository in Netlify
1. Log in to [Netlify](https://app.netlify.com/).
2. Click **"Add new site"** → **"Import an existing project"**.
3. Select **GitHub** and authorize access to your repository.
4. Netlify will automatically detect settings from `netlify.toml`:
   - **Build command:** `npm run build`
   - **Publish directory:** `public`
   - **Functions directory:** `netlify/functions`
5. Click **"Deploy site"**.

### Step 3: Configure Environment Variables
To enable full Google Gemini AI responses:
1. In your Netlify dashboard, go to **Site configuration → Environment variables**.
2. Click **"Add a variable"** and configure:
   - `GEMINI_API_KEY`: Your API key from [Google AI Studio](https://aistudio.google.com/) *(Free tier available)*.
   - `JWT_SECRET`: A long random secret string (e.g. 32 characters) for signing user session tokens.
   - *(Optional)* `GEMINI_MODEL`: `gemini-2.5-flash` *(default)* or `gemini-1.5-flash`.
3. Go to the **Deploys** tab and click **"Trigger deploy" → "Clear cache and deploy site"**.

Once deployed, your live `*.netlify.app` URL is ready to share with friends!

---

## 🔑 Environment Variables Reference

Configure **one** AI provider in Netlify (**Site configuration → Environment variables**). Do not expose any secret key in frontend code.

### AI Provider Options

| Provider | Required Variables | Optional Variables |
| :--- | :--- | :--- |
| **Azure OpenAI** | `AZURE_OPENAI_ENDPOINT`<br>`AZURE_OPENAI_API_KEY`<br>`AZURE_OPENAI_DEPLOYMENT_NAME` | `AZURE_OPENAI_API_VERSION` *(defaults to `2024-08-01-preview`)* |
| **Google Gemini** | `GEMINI_API_KEY` | `GEMINI_MODEL` *(defaults to `gemini-2.5-flash`, fallback `gemini-1.5-flash`)* |
| **OpenAI** | `OPENAI_API_KEY` | `OPENAI_MODEL` *(defaults to `gpt-4o-mini`)* |
| **n8n Webhook** | `N8N_WEBHOOK_URL` | `N8N_WEBHOOK_SECRET` *(sent as `X-Jarvis-Token` header)* |

### Security & Runtime Variables

| Variable Name | Required | Default | Description |
| :--- | :---: | :---: | :--- |
| `JWT_SECRET` | Recommended | Dev fallback | Random 32+ character secret used to sign HMAC-SHA256 user session tokens. |
| `PORT` | Optional | `5000` | Port used when running local development server (`server.js`). |

---

## ⚙️ Settings → AI Provider ("Use my own API key")

If no shared app key is configured in Netlify (or if a visitor prefers to use their own credentials), visitors can open **Settings → AI Provider** in the sidebar and enable **Use my own API key**:

- **Supported Providers:** **OpenAI**, **Google Gemini**, and **Azure OpenAI** (with Endpoint, Deployment Name, and API Version).
- **Memory-Only Handling:** The visitor's API key is masked in the input field and kept strictly in browser memory for the current session. It is **never** saved to `localStorage`, `sessionStorage`, or any database, and is cleared when the page closes or when the user clicks **Clear Key**.
- **Serverless Proxy:** When the visitor sends a message, their key is sent over HTTPS to this site's Netlify function solely for that request, never logged or returned in responses/errors, and forwarded to the selected AI provider.
- **Usage Responsibility:** Visitors using their own key are responsible for their provider's API usage charges.
- **Shared App Key Priority:** When a shared key is configured in Netlify environment variables, it stays on the server (never exposed to the browser) and is used unless the visitor explicitly enables **Use my own API key**.

---

## 🔒 Privacy, Authentication & Database Persistence

### 1. Cryptographic Security
- Passwords are **never** stored in plain text.
- Passwords are salted with a 16-byte cryptographically random salt and hashed using Node's native `scryptSync` with timing-safe comparison to prevent timing attacks.
- User sessions are authenticated with signed JWT tokens (`Authorization: Bearer <token>`).

### 2. Multi-User Data Isolation
- Every conversation, message, and memory record is stamped with the authenticated user's ID.
- Access control logic rejects any attempt by User A to read or delete User B's conversations or memories.
- Visitors who prefer not to create an account can use **Guest Mode**, which operates locally without sharing data with other users.

### 3. Serverless Storage Backend
- **On Netlify:** Uses `@netlify/blobs` serverless key-value storage. It initializes automatically on your Netlify site with zero external database configuration.
- **In Local Development:** Automatically persists to `.data/jarvis-db.json`.

---

## 🛡️ Web vs. Desktop Feature Matrix

| Feature | Browser / Web Deployment | Local Desktop App |
| :--- | :--- | :--- |
| **Local App Execution** (`calc.exe`, `notepad.exe`) | **Disabled with clear notice:** Web browsers run in a secure sandbox preventing code execution on client machines. | **Enabled:** Python subprocesses can spawn permitted desktop applications. |
| **Microphone Input** | **Requires HTTPS or localhost:** Modern browsers mandate secure contexts for `SpeechRecognition`. Netlify provides HTTPS by default. | **Native OS Access:** Directly accesses input audio devices. |
| **Spoken Replies (TTS)** | Supported in all modern browsers (`window.speechSynthesis`). | Supported via browser or native OS speech synthesis (`pyttsx3`). |

---

## 💻 Local Development & Testing

You can run and test JARVIS locally using the included zero-dependency dev server:

### Run the Dev Server
```bash
npm start
```
Open **[http://localhost:5000](http://localhost:5000)** in your browser.

### Run Automated Tests
```bash
npm test
```
Executes all 25 unit and integration tests across authentication, access control, input validation, tool calculations, and AI fallbacks.

---

## ❓ Troubleshooting

1. **"JARVIS is running in Setup Mode" banner in top bar:**
   - **Reason:** `GEMINI_API_KEY` has not been set yet.
   - **Fix:** Add `GEMINI_API_KEY` in Netlify **Site configuration → Environment variables**, then redeploy.
2. **Microphone button does nothing or reports error:**
   - **Reason:** Microphone permission was blocked, or the browser does not support `webkitSpeechRecognition`.
   - **Fix:** Use Google Chrome or Microsoft Edge, and ensure you have allowed microphone permissions for the site.
3. **Conversations reset on page reload in Guest Mode:**
   - **Fix:** Click **"Sign In"** in the sidebar to create a free account. Authenticated accounts persist across browsers and devices.
