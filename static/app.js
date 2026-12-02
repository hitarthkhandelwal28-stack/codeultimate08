let activeChatId = null;
let selectedUploads = [];

const $ = (id) => document.getElementById(id);
const messagesEl = $("messages");
const promptEl = $("prompt");
const scrollBtn = $("scrollBottom");

/* ---------- ChatGPT-style scroll management ---------- */
let autoFollow = true; // true while user is pinned near the bottom

function isNearBottom() {
  return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 80;
}

function scrollToBottom(smooth = false) {
  messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

function updateScrollButton() {
  autoFollow = isNearBottom();          // resume following when back at bottom
  scrollBtn.hidden = autoFollow;        // show button only when scrolled up
}

messagesEl.addEventListener("scroll", updateScrollButton, { passive: true });

scrollBtn.addEventListener("click", () => {
  scrollToBottom(true);                 // smooth scroll to latest message
  autoFollow = true;
  scrollBtn.hidden = true;
});

function followOutput() {
  if (autoFollow) scrollToBottom();     // never yanks the page while user reads older messages
}

window.addEventListener("resize", () => { if (autoFollow) scrollToBottom(); });

/* ---------- core helpers ---------- */
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2600);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
}

function renderMarkdown(target, markdown) {
  const raw = window.marked
    ? marked.parse(markdown, { breaks: true, gfm: true })
    : `<p>${escapeHtml(markdown)}</p>`;
  target.innerHTML = window.DOMPurify ? DOMPurify.sanitize(raw) : escapeHtml(markdown);
  if (window.hljs) {
    target.querySelectorAll("pre code").forEach(block => hljs.highlightElement(block));
  }
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const label = button.querySelector(".copy-label");
    const original = label ? label.textContent : "Copy";
    if (label) label.textContent = "Copied!";
    else button.textContent = "Copied!";
    setTimeout(() => {
      if (label) label.textContent = original;
      else button.textContent = original;
    }, 1500);
  } catch (err) {
    toast("Could not copy: " + err.message);
  }
}

function makeCopyButton(text, title = "Copy") {
  const button = document.createElement("button");
  button.className = "copy-btn";
  button.title = title;
  button.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span class="copy-label">Copy</span>`;
  button.onclick = () => copyText(text, button);
  return button;
}

function addCodeCopyButtons(bubble) {
  bubble.querySelectorAll("pre").forEach(pre => {
    if (pre.querySelector(".code-copy")) return;
    const wrapper = document.createElement("div");
    wrapper.className = "code-block-wrap";
    pre.replaceWith(wrapper);
    wrapper.append(pre);
    const btn = document.createElement("button");
    btn.className = "copy-btn code-copy";
    btn.title = "Copy code";
    btn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg><span class="copy-label">Copy</span>`;
    const codeEl = pre.querySelector("code");
    btn.onclick = () => copyText(codeEl ? codeEl.innerText : pre.innerText, btn);
    wrapper.append(btn);
  });
}

function addMessage(role, content) {
  const row = document.createElement("div");
  row.className = `message ${role}`;
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "user" ? "U" : "⌘";
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (role === "assistant") renderMarkdown(bubble, content);
  else bubble.textContent = content;
  row.append(avatar, bubble);

  if (role === "assistant") {
    addCodeCopyButtons(bubble);
    const actions = document.createElement("div");
    actions.className = "message-actions";
    actions.append(makeCopyButton(content, "Copy AI response"));
    row.append(actions);
  } else {
    const actions = document.createElement("div");
    actions.className = "message-actions";
    actions.append(makeCopyButton(content, "Copy message"));
    row.append(actions);
  }

  messagesEl.appendChild(row);
  followOutput();
}

function showWelcome() {
  messagesEl.innerHTML = `
    <div class="welcome">
      <div class="welcome-mark">⌘</div>
      <h1>What are we building?</h1>
      <p>Describe a coding task, paste an error, or ask for a complete project.</p>
      <div class="suggestions">
        <button data-prompt="Build a Python calculator with a simple graphical interface.">Build a Python app</button>
        <button data-prompt="Explain and debug this code: ">Debug code</button>
        <button data-prompt="Create a responsive portfolio website with HTML, CSS and JavaScript.">Create a website</button>
        <button data-prompt="Explain recursion with a simple example.">Explain a concept</button>
      </div>
    </div>`;
}

async function api(url, options = {}) {
  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") || "";
  const raw = await response.text();

  let data;
  if (contentType.includes("application/json")) {
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`Server returned malformed JSON (HTTP ${response.status}).`);
    }
  } else {
    const detail = raw.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
    throw new Error(
      `Server returned a non-JSON response (HTTP ${response.status}). ${detail || "Check the backend logs."}`
    );
  }

  if (!response.ok) throw new Error(data.error || `Request failed (HTTP ${response.status})`);
  return data;
}

async function downloadFile(url, fallbackName) {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) {
    const contentType = response.headers.get("content-type") || "";
    let message = `Download failed (HTTP ${response.status}).`;
    if (contentType.includes("application/json")) {
      const data = await response.json().catch(() => ({}));
      message = data.error || message;
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  if (!blob.size) throw new Error("The server returned an empty file.");

  const disposition = response.headers.get("content-disposition") || "";
  const match = disposition.match(/filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i);
  const filename = match
    ? decodeURIComponent(match[1] || match[2])
    : fallbackName;

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename || fallbackName || "download";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}

async function loadChats() {
  const chats = await api("/api/chats");
  const list = $("chatList");
  list.innerHTML = "";
  chats.forEach(chat => {
    const button = document.createElement("button");
    button.className = "chat-item" + (chat.id === activeChatId ? " active" : "");
    button.textContent = chat.title;
    button.title = chat.title;
    button.onclick = () => selectChat(chat.id);
    list.appendChild(button);
  });
}

async function newChat() {
  const chat = await api("/api/chats", { method: "POST" });
  await selectChat(chat.id);
  await loadChats();
}

async function selectChat(id) {
  activeChatId = id;
  messagesEl.innerHTML = "";
  try {
    const history = await api(`/api/chats/${id}/messages`);
    if (!history.length) showWelcome();
    else history.forEach(item => addMessage(item.role, item.content));
  } catch (err) {
    addMessage("assistant", `**Couldn't open this chat.** ${err.message}\n\nIf this is an older chat, its data may have been lost after the hosting service restarted. You can start a new chat.`);
    toast("Chat could not be loaded: " + err.message);
    return;
  }
  scrollToBottom();                      // always land on newest when switching chats
  selectedUploads = [];
  $("uploadList").innerHTML = "";
  try { await refreshFiles(); } catch (err) { toast("Project files could not load: " + err.message); }
  try { await loadAutomationMode(); } catch (err) { toast("Automation settings could not load: " + err.message); }
  $("sidebar").classList.remove("open");
  try { await loadChats(); } catch (err) { toast("Chat list refresh failed: " + err.message); }}

async function refreshFiles() {
  if (!activeChatId) return;
  const files = await api(`/api/chats/${activeChatId}/files`);
  $("fileCount").textContent = files.length;
  $("fileTree").innerHTML = "";
  if (!files.length) {
    $("fileTree").innerHTML = '<p class="empty-files">Generated project files will appear here.</p>';
    $("downloadZip").disabled = true;
    return;
  }
  $("downloadZip").disabled = false;
  files.forEach(path => {
    const row = document.createElement("div");
    row.className = "file-entry";

    const previewButton = document.createElement("button");
    previewButton.className = "file-button";
    previewButton.textContent = "▤  " + path;
    previewButton.onclick = async () => {
      try {
        const result = await api(`/api/chats/${activeChatId}/files/${path.split("/").map(encodeURIComponent).join("/")}`);
        $("filePreview").textContent = result.content;
      } catch (err) { toast(err.message); }
    };

    const downloadButton = document.createElement("button");
    downloadButton.type = "button";
    downloadButton.className = "file-download-button";
    downloadButton.textContent = "↓ DOWNLOAD";
    downloadButton.addEventListener("click", async () => {
      downloadButton.disabled = true;
      downloadButton.textContent = "DOWNLOADING...";
      try {
        const url = `/api/chats/${encodeURIComponent(activeChatId)}/file-download?path=${encodeURIComponent(path)}`;
        await downloadFile(url, path.split("/").pop());
        toast("Download started: " + path.split("/").pop());
      } catch (err) {
        toast(err.message);
      } finally {
        downloadButton.disabled = false;
        downloadButton.textContent = "↓ DOWNLOAD";
      }
    });

    row.append(previewButton, downloadButton);
    $("fileTree").appendChild(row);
  });
}

function requestedFilename(message) {
  const match = message.match(/\b(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:html?|css|js|jsx|tsx|ts|py|json|md|txt|java|cpp|c|h|cs|php|go|rs|sql|ya?ml|toml|xml|sh|csv)\b/i);
  return match ? match[0].split("/").pop() : null;
}

function isFileCreationRequest(message) {
  return /\b(create|make|generate|write|save)\b/i.test(message)
    && /\b(file|index\.html|\w+\.(html?|css|js|py|json|md|txt))\b/i.test(message)
    && Boolean(requestedFilename(message));
}

async function generateRequestedFile(message) {
  const expectedName = requestedFilename(message);
  const modeState = await api(`/api/automation/mode?chat_id=${encodeURIComponent(activeChatId)}`);
  const restoreAutomatic = modeState.mode === "automatic";
  if (restoreAutomatic) {
    await api("/api/automation/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: activeChatId, mode: "approval" })
    });
  }

  let plan;
  try {
    plan = await api("/api/automation/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: activeChatId, task:
        "Create only the requested file. The exact required filename is " + expectedName +
        ". Create this file in the current project workspace. Do not substitute another filename.\n\nUser request:\n" + message
      })
    });
  } finally {
    if (restoreAutomatic) {
      await api("/api/automation/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: activeChatId, mode: "automatic" })
      });
    }
  }

  if (plan.applied) {
    if (!plan.files.some(path => path.split("/").pop() === expectedName)) {
      addMessage("assistant", "**File generation stopped:** the planner did not create the exact requested filename.");
      return;
    }
    addMessage("assistant", "**File created successfully:** `" + expectedName +
      "`\n\nSaved in the Project Files panel. Select it to preview, or use Export ZIP to download it.");
    await refreshFiles();
    await loadChats();
    toast(expectedName + " created");
    return;
  }

  if (!Array.isArray(plan.actions) || !plan.actions.some(item => item.path.split("/").pop() === expectedName)) {
    await api("/api/automation/tasks/" + plan.task_id + "/reject", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: activeChatId })
    });
    addMessage("assistant", "**File generation stopped:** the AI did not return the exact filename `" + expectedName + "`. No file was saved.");
    return;
  }

  const preview = plan.actions.map(item =>
    "### " + item.path + "\n" + (item.reason || "Generated file") +
    "\n\n```text\n" + (item.preview || "") +
    (item.truncated ? "\n[Preview shortened]" : "") + "\n```"
  ).join("\n\n");
  addMessage("assistant", "**File ready for approval**\n\n" + plan.summary + "\n\n" + preview);
  const approved = window.confirm(
    "Approve file generation?\n\n" + plan.actions.map(item => item.path).join("\n") +
    "\n\nIf a file already exists, approving may replace its contents."
  );
  const endpoint = approved
    ? "/api/automation/tasks/" + plan.task_id + "/approve"
    : "/api/automation/tasks/" + plan.task_id + "/reject";
  const result = await api(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: activeChatId })
  });
  if (approved) {
    addMessage("assistant", "**File generated:** " + result.files.map(path => "`" + path + "`").join(", ") +
      "\n\nYou can preview it in Project Files or download the project ZIP.");
    await refreshFiles();
    await loadChats();
    toast(expectedName + " saved");
  } else {
    addMessage("assistant", "File generation cancelled. No files were changed.");
  }
}

async function streamChatReply(message) {
  const response = await fetch("/api/chat/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: activeChatId, message })
  });
  if (!response.ok) {
    const raw = await response.text();
    let detail = raw;
    try { detail = JSON.parse(raw).error || raw; } catch {}
    throw new Error(detail || `Request failed (HTTP ${response.status})`);
  }
  if (!response.body) throw new Error("Streaming is not supported by this browser.");

  addMessage("assistant", "");
  const row = messagesEl.lastElementChild;
  const bubble = row.querySelector(".bubble");
  const actions = row.querySelector(".message-actions");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let reply = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    reply += decoder.decode(value, { stream: true });
    renderMarkdown(bubble, reply);
    addCodeCopyButtons(bubble);
    followOutput();
  }
  reply += decoder.decode();
  renderMarkdown(bubble, reply);
  addCodeCopyButtons(bubble);
  actions.replaceChildren(makeCopyButton(reply, "Copy AI response"));
}

async function sendMessage(message) {
  if (!activeChatId) await newChat();
  autoFollow = true;
  addMessage("user", message);
  scrollToBottom(true);
  $("sendButton").disabled = true;
  try {
    if (isFileCreationRequest(message)) {
      await generateRequestedFile(message);
    } else {
      await streamChatReply(message);
      await loadChats();
    }
  } catch (err) {
    addMessage("assistant", `**Error:** ${err.message}`);
  } finally {
    $("sendButton").disabled = false;
    promptEl.focus();
  }
}

$("autoDebugButton").addEventListener("click", async () => {
  const code = promptEl.value.trim();
  const debugPrompt = code
    ? "AUTO DEBUG: Review this code for syntax errors, bugs, runtime issues, and edge cases. Explain the issues and provide a corrected complete version. Do not claim to run or test it.\\n\\n" + code
    : "AUTO DEBUG: Analyze the code in the current conversation or attached files for syntax errors, bugs, runtime issues, and edge cases. Explain issues and give fixes. If there is no code available, ask me to paste or upload it. Do not claim to run or test code.";
  const button = $("autoDebugButton");
  button.disabled = true;
  button.textContent = "DEBUGGING...";
  try {
    if (code) promptEl.value = "";
    await sendMessage(debugPrompt);
  } finally {
    button.disabled = false;
    button.textContent = "AUTO DEBUG";
  }
});

// Enter sends the prompt; Shift+Enter inserts a new line.
promptEl.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!("requestSubmit" in $("composer"))) {
      $("sendButton").click();
    } else {
      $("composer").requestSubmit();
    }
  }
});

$("composer").addEventListener("submit", async event => {
  event.preventDefault();
  const message = promptEl.value.trim();
  if (!message) return;
  promptEl.value = "";
  await sendMessage(message);
});

$("newChat").onclick = newChat;
$("mobileMenu").onclick = () => $("sidebar").classList.toggle("open");

document.addEventListener("click", event => {
  const suggestion = event.target.closest("[data-prompt]");
  if (suggestion) {
    promptEl.value = suggestion.dataset.prompt;
    promptEl.focus();
  }
});

$("attachButton").onclick = () => $("fileInput").click();
$("fileInput").addEventListener("change", async event => {
  const files = Array.from(event.target.files || []);
  if (!activeChatId) await newChat();
  for (const file of files) {
    const form = new FormData();
    form.append("file", file);
    try {
      const result = await api(`/api/chats/${activeChatId}/upload`, { method: "POST", body: form });
      const chip = document.createElement("span");
      chip.className = "upload-chip";
      chip.textContent = "✓ " + result.filename;
      $("uploadList").appendChild(chip);
      toast(`${result.filename} uploaded`);
    } catch (err) { toast(err.message); }
  }
  event.target.value = "";
});

$("generateProject").onclick = async () => {
  const prompt = promptEl.value.trim();
  if (!prompt) {
    toast("Describe the project in the message box first.");
    promptEl.focus();
    return;
  }
  if (!activeChatId) await newChat();
  $("generateProject").disabled = true;
  $("generateProject").textContent = "Generating...";
  try {
    const result = await api("/api/projects/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: activeChatId, prompt })
    });
    addMessage("assistant", `**${result.project_name} generated.**\n\n${result.description}\n\nCreated ${result.files.length} files. Review them in the Project files panel, then download the ZIP.`);
    promptEl.value = "";
    await refreshFiles();
    await loadChats();
    toast("Project generated");
  } catch (err) {
    toast(err.message);
  } finally {
    $("generateProject").disabled = false;
    $("generateProject").textContent = "✦ Generate multi-file project";
  }
};

$("downloadZip").onclick = async () => {
  if (!activeChatId) return;
  const button = $("downloadZip");
  button.disabled = true;
  try {
    await downloadFile(`/api/chats/${encodeURIComponent(activeChatId)}/download`, "codeai_project.zip");
    toast("Project ZIP download started");
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
  }
};

(async function init() {
  try {
    const chats = await api("/api/chats");
    if (chats.length) await selectChat(chats[0].id);
    else await newChat();
  } catch (err) {
    toast(err.message);
  }
})();



/* ---------- bounded project automation ---------- */
async function loadAutomationMode() {
  if (!activeChatId) return;
  try {
    const result = await api(`/api/automation/mode?chat_id=${encodeURIComponent(activeChatId)}`);
    $("automationMode").value = result.mode;
  } catch (err) {
    toast(err.message);
  }
}

$("automationMode").addEventListener("change", async () => {
  if (!activeChatId) return;
  try {
    const result = await api("/api/automation/mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: activeChatId, mode: $("automationMode").value })
    });
    toast(result.mode === "automatic"
      ? "Automatic mode enabled: new files only"
      : "Approval mode enabled");
  } catch (err) {
    toast(err.message);
    await loadAutomationMode();
  }
});

$("automationButton").addEventListener("click", async () => {
  const task = promptEl.value.trim();
  if (!task) {
    toast("Describe the task in the message box first.");
    promptEl.focus();
    return;
  }
  if (!activeChatId) await newChat();
  const button = $("automationButton");
  button.disabled = true;
  button.textContent = "PLANNING...";
  try {
    const plan = await api("/api/automation/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: activeChatId, task })
    });

    if (plan.applied) {
      addMessage("assistant", `**Automation completed.** ${plan.summary}\n\nCreated files:\n${plan.files.map(path => "- `" + path + "`").join("\n")}\n\nAutomatic mode only creates new files; it does not run commands or overwrite existing files.`);
      promptEl.value = "";
      await refreshFiles();
      toast("Automation completed");
      return;
    }

    const preview = plan.actions.map(item => {
      const suffix = item.truncated ? "\n\n[Preview shortened. The complete file will be written only if approved.]" : "";
      return "### " + item.path + "\n" + (item.reason || "Planned file change") + "\n\n```text\n" + (item.preview || "") + suffix + "\n```";
    }).join("\n\n");
    addMessage("assistant", "**Automation plan ready for review**\n\n" + plan.summary + "\n\n" + preview);
    const details = plan.actions.map(item => "• " + item.path + " — " + (item.reason || "planned change")).join("\n");
    const approved = window.confirm(
      "Review the proposed files shown in the chat.\n\n" + plan.summary + "\n\n" + details + "\n\nApply these file changes?"
    );
    const endpoint = approved
      ? `/api/automation/tasks/${plan.task_id}/approve`
      : `/api/automation/tasks/${plan.task_id}/reject`;
    const result = await api(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: activeChatId })
    });
    if (approved) {
      addMessage("assistant", `**Approved and applied.**\n\n${plan.summary}\n\nUpdated files:\n${result.files.map(path => "- `" + path + "`").join("\n")}`);
      promptEl.value = "";
      await refreshFiles();
      toast("Approved changes applied");
    } else {
      toast("Automation plan rejected; no files changed");
    }
  } catch (err) {
    toast(err.message);
  } finally {
    button.disabled = false;
    button.textContent = "PLAN & RUN TASK";
  }
});


/* ---------- local folder + spreadsheet bridge ---------- */
let selectedDirectoryHandle = null;
const LOCAL_TEXT_EXTENSIONS = new Set([".py",".js",".ts",".jsx",".tsx",".html",".css",".json",".md",".txt",".java",".cpp",".c",".h",".cs",".php",".go",".rs",".sql",".yaml",".yml",".toml",".xml",".sh",".csv"]);

function fileExtension(name) {
  const index = name.lastIndexOf(".");
  return index >= 0 ? name.slice(index).toLowerCase() : "";
}

async function uploadTextToChat(name, text) {
  if (!activeChatId) await newChat();
  const file = new File([text], name, { type: name.toLowerCase().endsWith(".csv") ? "text/csv" : "text/plain" });
  const form = new FormData();
  form.append("file", file);
  const result = await api(`/api/chats/${activeChatId}/upload`, { method: "POST", body: form });
  const chip = document.createElement("span");
  chip.className = "upload-chip";
  chip.textContent = "✓ " + result.filename;
  $("uploadList").appendChild(chip);
}

$("chooseFolder").addEventListener("click", async () => {
  if (!window.showDirectoryPicker) {
    toast("Folder access needs a supported Chromium browser over HTTPS or localhost.");
    return;
  }
  try {
    selectedDirectoryHandle = await window.showDirectoryPicker({ mode: "readwrite" });
    $("folderStatus").textContent = "Selected: " + selectedDirectoryHandle.name;
    $("syncFolder").disabled = false;
    toast("Folder permission granted for this session");
    const importFolder = window.confirm("Import supported text/code/CSV files from this folder into the current chat?");
    if (!importFolder) return;
    if (!activeChatId) await newChat();
    let imported = 0;
    let skipped = 0;
    async function walk(directory, prefix = "") {
      for await (const entry of directory.values()) {
        if (imported >= 25) { skipped++; continue; }
        if (entry.kind === "directory") {
          await walk(entry, prefix + entry.name + "/");
        } else if (LOCAL_TEXT_EXTENSIONS.has(fileExtension(entry.name))) {
          const file = await entry.getFile();
          if (file.size > 1024 * 1024) { skipped++; continue; }
          const content = await file.text();
          await uploadTextToChat(prefix + entry.name, content);
          imported++;
        }
      }
    }
    await walk(selectedDirectoryHandle);
    toast(`Imported ${imported} files${skipped ? "; some files skipped" : ""}`);
  } catch (err) {
    if (err.name !== "AbortError") toast("Folder access failed: " + err.message);
  }
});

$("importSpreadsheet").addEventListener("click", () => $("spreadsheetInput").click());
$("spreadsheetInput").addEventListener("change", async event => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  try {
    if (!activeChatId) await newChat();
    let csv;
    if (fileExtension(file.name) === ".csv") {
      csv = await file.text();
    } else {
      if (!window.XLSX) throw new Error("Spreadsheet parser did not load. Refresh and try again.");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
      csv = workbook.SheetNames.map(name =>
        "# Sheet: " + name + "\n" + XLSX.utils.sheet_to_csv(workbook.Sheets[name])
      ).join("\n\n");
    }
    if (csv.length > 120000) throw new Error("Spreadsheet is too large to import (120,000 characters maximum).");
    await uploadTextToChat(file.name.replace(/\.(xlsx|xls)$/i, ".csv"), csv);
    toast("Spreadsheet imported into chat context");
  } catch (err) {
    toast("Spreadsheet import failed: " + err.message);
  } finally {
    event.target.value = "";
  }
});

async function getOrCreateDirectory(parent, name) {
  return parent.getDirectoryHandle(name, { create: true });
}

$("syncFolder").addEventListener("click", async () => {
  if (!selectedDirectoryHandle || !activeChatId) {
    toast("Select a local folder and an active chat first.");
    return;
  }
  if (!window.confirm("Sync generated project files into the selected folder? Existing files with matching names may be overwritten.")) return;
  const button = $("syncFolder");
  button.disabled = true;
  button.textContent = "SYNCING...";
  try {
    const paths = await api(`/api/chats/${activeChatId}/files`);
    let written = 0;
    for (const path of paths) {
      const result = await api(`/api/chats/${activeChatId}/files/${path.split("/").map(encodeURIComponent).join("/")}`);
      if (typeof result.content !== "string" || result.content.length > 200000) continue;
      const parts = path.split("/");
      const filename = parts.pop();
      let directory = selectedDirectoryHandle;
      for (const part of parts) directory = await getOrCreateDirectory(directory, part);
      const handle = await directory.getFileHandle(filename, { create: true });
      const writable = await handle.createWritable();
      await writable.write(result.content);
      await writable.close();
      written++;
    }
    toast(`Synced ${written} project files to ${selectedDirectoryHandle.name}`);
  } catch (err) {
    toast("Folder sync failed: " + err.message);
  } finally {
    button.disabled = !selectedDirectoryHandle;
    button.textContent = "SYNC PROJECT TO FOLDER";
  }
});


/* ---------- plugin manager: GitHub + Render ---------- */
const pluginManagerEl = $("pluginManager");

function openPluginManager() {
  pluginManagerEl.hidden = false;
  document.body.classList.add("plugin-open");
  loadPluginStatuses();
}

function closePluginManager() {
  pluginManagerEl.hidden = true;
  document.body.classList.remove("plugin-open");
}

$("pluginManagerOpen").addEventListener("click", openPluginManager);
$("pluginManagerClose").addEventListener("click", closePluginManager);
pluginManagerEl.addEventListener("click", event => {
  if (event.target === pluginManagerEl) closePluginManager();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !pluginManagerEl.hidden) closePluginManager();
});

async function loadPluginStatuses() {
  const cards = $("pluginCards");
  try {
    const result = await api("/api/plugins");
    result.plugins.forEach(plugin => {
      const button = cards.querySelector('[data-test-plugin="' + plugin.id + '"]');
      const card = button && button.closest(".plugin-card");
      if (!card) return;
      const status = card.querySelector(".plugin-status");
      const detail = card.querySelector(".plugin-result");
      status.textContent = plugin.configured ? "CONFIGURED" : "SETUP REQUIRED";
      status.classList.toggle("is-configured", plugin.configured);
      detail.textContent = plugin.configured
        ? "Server credential found. Test the connection to verify it."
        : "Add " + (plugin.id === "github" ? "GITHUB_TOKEN" : "RENDER_API_KEY") + " to server environment variables.";
    });
  } catch (err) {
    toast("Could not load plugins: " + err.message);
  }
}

$("refreshPlugins").addEventListener("click", loadPluginStatuses);

$("pluginCards").addEventListener("click", async event => {
  const button = event.target.closest("[data-test-plugin]");
  if (!button) return;
  const pluginId = button.dataset.testPlugin;
  const resultEl = $(pluginId + "PluginResult");
  button.disabled = true;
  button.textContent = "TESTING...";
  resultEl.textContent = "Checking provider connection…";
  resultEl.classList.remove("plugin-success");
  try {
    const result = await api("/api/plugins/" + pluginId + "/test", { method: "POST" });
    resultEl.textContent = result.account
      ? "Connected as " + result.account + ". " + result.message
      : result.message;
    resultEl.classList.add("plugin-success");
    toast(pluginId + " connected");
  } catch (err) {
    resultEl.textContent = err.message;
    toast(pluginId + " connection failed");
  } finally {
    button.disabled = false;
    button.textContent = "TEST CONNECTION";
    await loadPluginStatuses();
  }
});


/* ---------- 1000-recipe multi-language code library ---------- */
const codeLibraryOverlay = $("codeLibraryOverlay");
let codeLibraryCatalog = null;

function closeCodeLibrary() {
  codeLibraryOverlay.hidden = true;
  document.body.classList.remove("plugin-open");
}

function renderCodeLibrary() {
  const query = $("codeLibrarySearch").value.trim().toLowerCase();
  const list = $("codeLibraryList");
  const matches = (codeLibraryCatalog?.recipes || []).filter((recipe, index) =>
    recipe.toLowerCase().includes(query) || String(index + 1).includes(query)
  );
  list.innerHTML = "";
  if (!matches.length) {
    list.innerHTML = '<p class="empty-files">No matching recipes found.</p>';
    return;
  }
  matches.forEach(recipe => {
    const originalIndex = codeLibraryCatalog.recipes.indexOf(recipe);
    const item = document.createElement("article");
    item.className = "code-recipe";
    const title = document.createElement("div");
    title.className = "code-recipe-title";
    title.innerHTML = '<span>' + String(originalIndex + 1).padStart(3, "0") + '</span><strong></strong>';
    title.querySelector("strong").textContent = recipe;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "GENERATE";
    button.addEventListener("click", async () => {
      const language = $("codeLibraryLanguage").value;
      const prompt = "Write a complete, beginner-friendly " + language + " solution for: " + recipe +
        ". Include clear comments, explain how it works, and show how to run or use it. " +
        "Use safe input handling and standard-library features where practical. Return the code in a fenced code block.";
      closeCodeLibrary();
      promptEl.value = prompt;
      await sendMessage(prompt);
      promptEl.value = "";
    });
    item.append(title, button);
    list.appendChild(item);
  });
}

async function openCodeLibrary() {
  codeLibraryOverlay.hidden = false;
  document.body.classList.add("plugin-open");
  if (!codeLibraryCatalog) {
    try {
      codeLibraryCatalog = await api("/api/code-library");
      const count = codeLibraryCatalog.recipes.length;
      const languageCount = codeLibraryCatalog.languages.length;
      $("codeLibraryOpen").querySelector("span:nth-child(2)").textContent = `Code Library · ${count.toLocaleString()} recipes`;
      $("codeLibraryTitle").nextElementSibling.textContent = `${count.toLocaleString()} coding recipes · ${languageCount} programming languages`;
      $("codeLibrarySearch").placeholder = `Search ${count.toLocaleString()} recipes...`;
      $("codeLibraryOverlay").querySelector(".code-library-footer span").textContent = `${count.toLocaleString()} RECIPES AVAILABLE FOR EACH LANGUAGE`;
      const select = $("codeLibraryLanguage");
      select.innerHTML = "";
      codeLibraryCatalog.languages.forEach(language => {
        const option = document.createElement("option");
        option.value = language;
        option.textContent = language;
        select.appendChild(option);
      });
    } catch (err) {
      closeCodeLibrary();
      toast("Could not load code library: " + err.message);
      return;
    }
  }
  renderCodeLibrary();
}

$("codeLibraryOpen").addEventListener("click", openCodeLibrary);
$("codeLibraryClose").addEventListener("click", closeCodeLibrary);
$("codeLibraryLanguage").addEventListener("change", renderCodeLibrary);
$("codeLibrarySearch").addEventListener("input", renderCodeLibrary);
codeLibraryOverlay.addEventListener("click", event => {
  if (event.target === codeLibraryOverlay) closeCodeLibrary();
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !codeLibraryOverlay.hidden) closeCodeLibrary();
});
/* ---------- Daily code spotlight ---------- */
async function initializeDailyCode() {
  const titleEl = $("dailyCodeTitle");
  const metaEl = $("dailyCodeMeta");
  const languageSelect = $("dailyCodeLanguage");
  const generateButton = $("dailyCodeGenerate");
  try {
    const catalog = codeLibraryCatalog || await api("/api/code-library");
    codeLibraryCatalog = catalog;
    if (!catalog.languages?.length || !catalog.recipes?.length) throw new Error("Library is empty");
    languageSelect.innerHTML = "";
    catalog.languages.forEach(language => {
      const option = document.createElement("option");
      option.value = language;
      option.textContent = language;
      languageSelect.appendChild(option);
    });
    const dayNumber = Math.floor(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime() / 86400000);
    const recipeIndex = ((dayNumber % catalog.recipes.length) + catalog.recipes.length) % catalog.recipes.length;
    const languageIndex = dayNumber % catalog.languages.length;
    const dailyRecipe = catalog.recipes[recipeIndex];
    languageSelect.value = catalog.languages[languageIndex];
    titleEl.textContent = dailyRecipe;
    metaEl.textContent = "Today's featured recipe · " + new Date().toLocaleDateString(undefined, {weekday:"long", month:"long", day:"numeric"}) + " · " + catalog.recipes.length.toLocaleString() + " recipes in the library";
    generateButton.addEventListener("click", async () => {
      const language = languageSelect.value || catalog.languages[languageIndex];
      const prompt = "Generate a complete, beginner-friendly " + language + " code example for today's CodeAI Daily Code topic: " + dailyRecipe + ". Include a short explanation, well-commented code, a sample input/output if relevant, and safe instructions to run it. Do not execute the code. Use a fenced code block.";
      generateButton.disabled = true;
      const originalText = generateButton.textContent;
      generateButton.textContent = "GENERATING…";
      try { await sendMessage(prompt); }
      finally { generateButton.disabled = false; generateButton.textContent = originalText; }
    });
  } catch (error) {
    titleEl.textContent = "Daily Code is temporarily unavailable";
    metaEl.textContent = "Open the Code Library and try again later.";
    generateButton.disabled = true;
  }
}
initializeDailyCode();


/* ---------- on-demand local location snapshot ---------- */
(() => {
  const getButton = $("getLocationButton");
  const copyButton = $("copyLocationButton");
  const mapButton = $("openMapButton");
  const status = $("locationStatus");
  const coords = $("locationCoordinates");
  const stamp = $("locationTimestamp");
  let latest = null;

  if (!getButton || !navigator.geolocation) {
    if (status) status.textContent = "Geolocation is unavailable in this browser.";
    if (getButton) getButton.disabled = true;
    return;
  }

  getButton.addEventListener("click", () => {
    latest = null;
    copyButton.disabled = true;
    mapButton.href = "#";
    mapButton.setAttribute("aria-disabled", "true");
    coords.textContent = "Requesting permission…";
    stamp.textContent = "";
    status.textContent = "Waiting for device location";
    getButton.disabled = true;
    getButton.textContent = "LOCATING…";

    navigator.geolocation.getCurrentPosition(
      (position) => {
        latest = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy
        };
        coords.textContent = latest.latitude.toFixed(6) + ", " + latest.longitude.toFixed(6);
        stamp.textContent = "Updated " + new Date(position.timestamp).toLocaleString() +
          " · Accuracy ±" + Math.round(latest.accuracy) + " m";
        status.textContent = "Location received on this device";
        copyButton.disabled = false;
        mapButton.href = "https://www.openstreetmap.org/?mlat=" + encodeURIComponent(latest.latitude) +
          "&mlon=" + encodeURIComponent(latest.longitude) + "#map=16/" + latest.latitude + "/" + latest.longitude;
        mapButton.setAttribute("aria-disabled", "false");
      },
      (error) => {
        const messages = {
          1: "Permission denied. Allow location access in your browser settings.",
          2: "Device location is unavailable. Check GPS/location settings.",
          3: "Location request timed out. Try again."
        };
        status.textContent = messages[error.code] || "Could not get location.";
        coords.textContent = "No coordinates available";
        stamp.textContent = "";
        toast(status.textContent);
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 }
    );

    const restoreButton = () => { getButton.disabled = false; getButton.textContent = "GET MY LOCATION"; };
    // Re-enable after the request's maximum timeout, including error callbacks.
    window.setTimeout(restoreButton, 16000);
  });

  copyButton.addEventListener("click", async () => {
    if (!latest) return;
    const text = latest.latitude.toFixed(6) + ", " + latest.longitude.toFixed(6);
    try {
      await navigator.clipboard.writeText(text);
      toast("Coordinates copied");
    } catch {
      toast("Clipboard access unavailable");
    }
  });
})();
