const $ = (id) => document.getElementById(id);
const messagesEl = $("messages");
const factsEl = $("facts");
const input = $("input");
const sendBtn = $("send");

function newSessionId() {
  return crypto.randomUUID();
}
let sessionId = localStorage.getItem("sessionId") || newSessionId();
localStorage.setItem("sessionId", sessionId);

function addMessage(role, text) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  div.textContent = text; // textContent, never innerHTML: model output is untrusted
  messagesEl.appendChild(div);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return div;
}

function renderFacts(facts) {
  factsEl.replaceChildren();
  if (!facts.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "Nothing yet";
    factsEl.appendChild(li);
    return;
  }
  for (const f of facts) {
    const li = document.createElement("li");
    li.textContent = f;
    factsEl.appendChild(li);
  }
}

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function loadHistory() {
  const { messages, facts } = await api(`/api/history?sessionId=${sessionId}`);
  messagesEl.replaceChildren();
  for (const m of messages) addMessage(m.role, m.content);
  renderFacts(facts);
}

async function refreshFacts() {
  const { facts } = await api(`/api/history?sessionId=${sessionId}`);
  renderFacts(facts);
}

$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  addMessage("user", message);
  const pending = addMessage("assistant pending", "Thinking…");
  sendBtn.disabled = true;
  try {
    const { reply } = await api("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId, message }),
    });
    pending.textContent = reply;
    pending.className = "msg assistant";
    // The memory Workflow runs asynchronously; poll briefly for newly extracted facts.
    setTimeout(refreshFacts, 3000);
    setTimeout(refreshFacts, 8000);
  } catch (err) {
    pending.textContent = `Error: ${err.message}`;
    pending.className = "msg error";
  } finally {
    sendBtn.disabled = false;
    input.focus();
  }
});

$("new-session").addEventListener("click", () => {
  sessionId = newSessionId();
  localStorage.setItem("sessionId", sessionId);
  messagesEl.replaceChildren();
  renderFacts([]);
});

// Voice input via the browser's Web Speech API (Chrome/Edge); hidden where unsupported.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Recognition) {
  const mic = $("mic");
  mic.hidden = false;
  const rec = new Recognition();
  rec.lang = "en-US";
  rec.interimResults = false;
  rec.onresult = (e) => {
    input.value = e.results[0][0].transcript;
    $("composer").requestSubmit();
  };
  rec.onend = () => mic.classList.remove("listening");
  mic.addEventListener("click", () => {
    mic.classList.add("listening");
    rec.start();
  });
}

loadHistory().catch((err) => addMessage("error", `Could not load history: ${err.message}`));
