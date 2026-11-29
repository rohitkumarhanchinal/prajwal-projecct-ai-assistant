"""JARVIS Stage 1: Flask web app and SQLite-backed text chat."""
from __future__ import annotations

import os
import json
import ast
import operator
import re
import subprocess
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory

ROOT = Path(__file__).resolve().parent
INSTANCE = ROOT / "instance"
DB_PATH = Path(os.environ.get("JARVIS_DB_PATH", INSTANCE / "jarvis.db"))
STATIC = ROOT / "static"

app = Flask(__name__, static_folder=None)


@contextmanager
def db_connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def initialize_db() -> None:
    with db_connect() as conn:
        conn.executescript("""
            CREATE TABLE IF NOT EXISTS conversations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL DEFAULT 'New conversation',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
                content TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                content TEXT NOT NULL UNIQUE,
                created_at TEXT NOT NULL
            );
        """)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def assistant_reply(text: str) -> str:
    """Offline fallback used until an n8n webhook is configured."""
    low = text.casefold()
    if any(word in low for word in ("hello", "hi jarvis", "hey jarvis")):
        return "Hello. JARVIS is online. I can keep this conversation in your local chat history."
    if "help" in low:
        return "I can chat when connected to your AI workflow, listen and speak in your browser, search the web, check weather, calculate expressions, open Calculator or Notepad, and remember notes you ask me to keep."
    return f"I have your message: “{text}”\n\nThis Stage 1 build saves chats locally. Connect an AI provider in a later stage to enable model-generated answers."


def n8n_reply(text: str, conversation_id: int, history: list[dict]) -> str:
    """Send a chat turn to an n8n Webhook node and normalize its response."""
    webhook_url = os.environ.get("N8N_WEBHOOK_URL", "").strip()
    if not webhook_url:
        return assistant_reply(text)

    with db_connect() as conn:
        memories = [row["content"] for row in conn.execute("SELECT content FROM memories ORDER BY id DESC LIMIT 20").fetchall()]
    payload = {
        # chatInput is compatible with common n8n chat workflow examples.
        "chatInput": text,
        "message": text,
        "conversationId": str(conversation_id),
        "history": history,
        "memories": memories,
    }
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    shared_token = os.environ.get("N8N_WEBHOOK_SECRET", "").strip()
    if shared_token:
        headers["X-Jarvis-Token"] = shared_token
    req = urllib.request.Request(webhook_url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=90) as response:
            body = response.read(1_000_000).decode("utf-8")
    except (urllib.error.URLError, TimeoutError) as exc:
        raise RuntimeError("Could not reach the n8n webhook. Check that the workflow is active and the URL is correct.") from exc
    try:
        result = json.loads(body)
    except json.JSONDecodeError:
        result = body
    if isinstance(result, list) and result:
        result = result[0]
    if isinstance(result, dict):
        answer = next((result.get(key) for key in ("output", "response", "text", "answer", "message") if isinstance(result.get(key), str)), "")
        if not answer and isinstance(result.get("data"), dict):
            answer = next((result["data"].get(key) for key in ("output", "response", "text", "answer") if isinstance(result["data"].get(key), str)), "")
    elif isinstance(result, str):
        answer = result
    else:
        answer = ""
    if not answer.strip():
        raise RuntimeError("n8n responded, but no text reply was found. Return a JSON field named output from the workflow.")
    return answer.strip()


@app.get("/")
def home():
    return send_from_directory(STATIC, "index.html")


@app.get("/static/<path:filename>")
def static_files(filename: str):
    return send_from_directory(STATIC, filename)


@app.get("/api/health")
def health():
    return jsonify({"status": "ok", "stage": 1, "assistant_mode": "n8n" if os.environ.get("N8N_WEBHOOK_URL", "").strip() else "demo"})


@app.get("/api/memories")
def list_memories():
    with db_connect() as conn:
        rows = conn.execute("SELECT id, content, created_at FROM memories ORDER BY id DESC LIMIT 30").fetchall()
    return jsonify([dict(row) for row in rows])


def safe_calculate(expression: str) -> str:
    expression = expression.strip().replace("×", "*").replace("÷", "/").replace("−", "-").replace("^", "**")
    if len(expression) > 120 or not re.fullmatch(r"[\d\s.+*/()%\-]+", expression):
        raise ValueError("Use numbers and basic operators only.")
    tree = ast.parse(expression, mode="eval")
    def evaluate(node):
        if isinstance(node, ast.Expression): return evaluate(node.body)
        if isinstance(node, ast.Constant) and type(node.value) in (int, float): return node.value
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            return evaluate(node.operand) * (-1 if isinstance(node.op, ast.USub) else 1)
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow)):
            a, b = evaluate(node.left), evaluate(node.right)
            if isinstance(node.op, ast.Pow) and abs(b) > 10: raise ValueError("Exponent is too large.")
            return {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow}[type(node.op)](a, b)
        raise ValueError("That expression is not supported.")
    value = evaluate(tree)
    if not isinstance(value, (int, float)) or abs(value) > 1e100: raise ValueError("Result is out of range.")
    return str(value)


@app.post("/api/tools")
def run_tool():
    data = request.get_json(silent=True) or {}
    tool, query = data.get("tool"), str(data.get("query", "")).strip()[:300]
    if tool == "calculator":
        try: return jsonify({"result": safe_calculate(query)})
        except (ValueError, SyntaxError, ZeroDivisionError, OverflowError) as exc: return jsonify({"error": str(exc) or "Could not calculate that."}), 400
    if tool == "search":
        if not query: return jsonify({"error": "Enter something to search for."}), 400
        url = "https://api.duckduckgo.com/?q=" + urllib.parse.quote(query) + "&format=json&no_html=1&skip_disambig=1"
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent":"JARVIS/1.0"}), timeout=12) as response: result = json.loads(response.read(1_000_000))
            items = []
            if result.get("AbstractText"): items.append({"title":result.get("Heading") or query,"text":result["AbstractText"],"url":result.get("AbstractURL","")})
            for item in result.get("RelatedTopics", []):
                if isinstance(item, dict) and item.get("Text"): items.append({"title":item["Text"].split(" - ")[0],"text":item["Text"],"url":item.get("FirstURL","")})
                if len(items) >= 5: break
            return jsonify({"results": items, "query":query})
        except Exception: return jsonify({"error":"Web search is unavailable right now."}), 502
    if tool == "weather":
        if not query: return jsonify({"error":"Enter a city name."}), 400
        try:
            geo = "https://geocoding-api.open-meteo.com/v1/search?name=" + urllib.parse.quote(query) + "&count=1&language=en&format=json"
            with urllib.request.urlopen(geo, timeout=10) as response: place = json.loads(response.read(500_000)).get("results", [])
            if not place: return jsonify({"error":f"I couldn't find {query}."}), 404
            p=place[0]; forecast=f"https://api.open-meteo.com/v1/forecast?latitude={p['latitude']}&longitude={p['longitude']}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto"
            with urllib.request.urlopen(forecast, timeout=10) as response: current=json.loads(response.read(500_000)).get("current", {})
            labels={0:"Clear",1:"Mostly clear",2:"Partly cloudy",3:"Overcast",45:"Fog",48:"Fog",51:"Drizzle",61:"Rain",63:"Rain",65:"Heavy rain",71:"Snow",80:"Showers",95:"Thunderstorm"}
            current["condition"]=labels.get(current.get("weather_code"),"Current conditions")
            return jsonify({"place":f"{p['name']}, {p.get('country','')}","current":current})
        except Exception: return jsonify({"error":"Weather is unavailable right now."}), 502
    if tool == "open_app":
        allowed={"calculator":"calc.exe","notepad":"notepad.exe"}
        if query.casefold() not in allowed: return jsonify({"error":"Allowed apps: Calculator and Notepad."}), 400
        try: subprocess.Popen([allowed[query.casefold()]], shell=False); return jsonify({"message":f"Opening {query.title()}."})
        except OSError: return jsonify({"error":f"Could not open {query.title()} on this device."}), 500
    if tool == "remember":
        if not query: return jsonify({"error":"Tell me what to remember."}), 400
        with db_connect() as conn: conn.execute("INSERT OR IGNORE INTO memories(content,created_at) VALUES(?,?)", (query,now_iso()))
        return jsonify({"message":f"I'll remember: {query}"})
    if tool == "recall":
        with db_connect() as conn: rows=conn.execute("SELECT content FROM memories ORDER BY id DESC LIMIT 20").fetchall()
        return jsonify({"memories":[row["content"] for row in rows]})
    return jsonify({"error":"Unknown tool."}),400


@app.get("/api/conversations")
def list_conversations():
    with db_connect() as conn:
        rows = conn.execute("SELECT id, title, created_at, updated_at FROM conversations ORDER BY updated_at DESC").fetchall()
    return jsonify([dict(row) for row in rows])


@app.post("/api/conversations")
def create_conversation():
    stamp = now_iso()
    with db_connect() as conn:
        cur = conn.execute("INSERT INTO conversations(title, created_at, updated_at) VALUES (?, ?, ?)", ("New conversation", stamp, stamp))
        conversation_id = cur.lastrowid
    return jsonify({"id": conversation_id, "title": "New conversation", "created_at": stamp, "updated_at": stamp}), 201


@app.get("/api/conversations/<int:conversation_id>/messages")
def get_messages(conversation_id: int):
    with db_connect() as conn:
        exists = conn.execute("SELECT 1 FROM conversations WHERE id = ?", (conversation_id,)).fetchone()
        if not exists:
            return jsonify({"error": "Conversation not found"}), 404
        rows = conn.execute("SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY id", (conversation_id,)).fetchall()
    return jsonify([dict(row) for row in rows])


@app.post("/api/conversations/<int:conversation_id>/messages")
def add_message(conversation_id: int):
    data = request.get_json(silent=True) or {}
    content = data.get("content", "")
    if not isinstance(content, str) or not content.strip():
        return jsonify({"error": "Message content is required"}), 400
    content = content.strip()[:4000]
    stamp = now_iso()
    with db_connect() as conn:
        conversation = conn.execute("SELECT id, title FROM conversations WHERE id = ?", (conversation_id,)).fetchone()
        if not conversation:
            return jsonify({"error": "Conversation not found"}), 404
        previous = conn.execute("SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 12", (conversation_id,)).fetchall()
        history = [dict(row) for row in reversed(previous)]
    try:
        reply = n8n_reply(content, conversation_id, history)
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 502
    with db_connect() as conn:
        conn.execute("INSERT INTO messages(conversation_id, role, content, created_at) VALUES (?, 'user', ?, ?)", (conversation_id, content, stamp))
        conn.execute("INSERT INTO messages(conversation_id, role, content, created_at) VALUES (?, 'assistant', ?, ?)", (conversation_id, reply, stamp))
        title = conversation["title"]
        if title == "New conversation":
            title = content[:42] + ("…" if len(content) > 42 else "")
        conn.execute("UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?", (title, stamp, conversation_id))
    return jsonify({"user": {"role": "user", "content": content, "created_at": stamp}, "assistant": {"role": "assistant", "content": reply, "created_at": stamp}}), 201


@app.delete("/api/conversations/<int:conversation_id>")
def delete_conversation(conversation_id: int):
    with db_connect() as conn:
        cur = conn.execute("DELETE FROM conversations WHERE id = ?", (conversation_id,))
    if cur.rowcount == 0:
        return jsonify({"error": "Conversation not found"}), 404
    return jsonify({"deleted": True})


initialize_db()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "5000")), debug=os.environ.get("FLASK_DEBUG") == "1")
