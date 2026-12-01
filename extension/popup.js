const SOURCE_LABELS = {
  chatgpt: "ChatGPT 网页",
  gemini: "Gemini 网页",
  deepseek: "DeepSeek 网页",
  web: "网页对话",
};

const connBadge = document.getElementById("connBadge");
const serverUrlInput = document.getElementById("serverUrlInput");
const saveUrlBtn = document.getElementById("saveUrlBtn");
const titleInput = document.getElementById("titleInput");
const modeSelect = document.getElementById("modeSelect");
const pushBtn = document.getElementById("pushBtn");
const statusMsg = document.getElementById("statusMsg");
const chatList = document.getElementById("chatList");

function sendBg(message) {
  return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}

function setStatus(text, isError = false) {
  statusMsg.textContent = text;
  statusMsg.classList.toggle("err", isError);
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function extractFromTab(mode) {
  const tab = await getActiveTab();
  if (!tab || !tab.id) return { error: "未找到当前标签页" };
  try {
    const res = await chrome.tabs.sendMessage(tab.id, {
      type: "EXTRACT_CONVERSATION",
      options: { mode },
    });
    if (res) return res;
  } catch {
    // Inject extractor on demand for non-matched websites (e.g. Kimi/Doubao/Qianwen/docs).
  }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["extractors.js"] });
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (m) => window.__codexlyExtractConversation({ mode: m }),
      args: [mode],
    });
    return result || { error: "无法提取当前网页内容" };
  } catch {
    return { error: "当前页面不支持脚本读取（如浏览器设置页）" };
  }
}

async function refreshHealthAndList() {
  const health = await sendBg({ type: "CHECK_HEALTH" });
  if (health && health.ok) {
    connBadge.textContent = "已连接";
    connBadge.className = "conn ok";
    if (!serverUrlInput.dataset.editing) serverUrlInput.value = health.serverUrl || "";
  } else {
    connBadge.textContent = "未连接";
    connBadge.className = "conn err";
    const cfg = await sendBg({ type: "GET_CONFIG" });
    if (cfg && cfg.serverUrl && !serverUrlInput.dataset.editing) {
      serverUrlInput.value = cfg.serverUrl;
    }
  }

  const listRes = await sendBg({ type: "LIST_EXTERNAL_CHATS" });
  chatList.innerHTML = "";
  if (!listRes || !listRes.ok || !listRes.data || listRes.data.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "暂无已同步的网页方案";
    chatList.appendChild(empty);
    return;
  }
  for (const chat of listRes.data) {
    const row = document.createElement("div");
    row.className = "item";

    const main = document.createElement("div");
    main.className = "item-main";

    const titleEl = document.createElement("div");
    titleEl.className = "item-title";
    titleEl.textContent = chat.title;

    const metaEl = document.createElement("div");
    metaEl.className = "item-meta";
    metaEl.textContent = `${SOURCE_LABELS[chat.source] || "网页对话"} · ${chat.turnCount} 轮`;

    main.appendChild(titleEl);
    main.appendChild(metaEl);

    const delBtn = document.createElement("button");
    delBtn.className = "del";
    delBtn.type = "button";
    delBtn.textContent = "删除";
    delBtn.addEventListener("click", async () => {
      await sendBg({ type: "DELETE_EXTERNAL_CHAT", chatId: chat.id });
      await refreshHealthAndList();
    });

    row.appendChild(main);
    row.appendChild(delBtn);
    chatList.appendChild(row);
  }
}

async function previewCurrentPage() {
  const extracted = await extractFromTab(modeSelect.value);
  if (extracted.error) {
    titleInput.value = "";
    setStatus(extracted.error, true);
    return null;
  }
  if (!titleInput.dataset.dirty) titleInput.value = extracted.title || "";
  setStatus(`已识别 ${SOURCE_LABELS[extracted.source] || "网页"} · ${extracted.turns.length} 轮`);
  return extracted;
}

saveUrlBtn.addEventListener("click", async () => {
  delete serverUrlInput.dataset.editing;
  await sendBg({ type: "SET_SERVER_URL", serverUrl: serverUrlInput.value });
  await refreshHealthAndList();
});

serverUrlInput.addEventListener("input", () => {
  serverUrlInput.dataset.editing = "1";
});

titleInput.addEventListener("input", () => {
  titleInput.dataset.dirty = "1";
});

modeSelect.addEventListener("change", () => {
  delete titleInput.dataset.dirty;
  void previewCurrentPage();
});

pushBtn.addEventListener("click", async () => {
  pushBtn.disabled = true;
  setStatus("正在提取并推送...");
  const extracted = await extractFromTab(modeSelect.value);
  if (extracted.error) {
    pushBtn.disabled = false;
    setStatus(extracted.error, true);
    return;
  }
  const title = titleInput.value.trim() || extracted.title;
  const res = await sendBg({
    type: "PUSH_EXTERNAL_CHAT",
    payload: {
      source: extracted.source,
      sourceUrl: extracted.sourceUrl,
      title,
      turns: extracted.turns,
    },
  });
  pushBtn.disabled = false;
  if (!res || !res.ok) {
    setStatus((res && res.error) || "推送失败，请检查 Codexly 是否已启动", true);
    return;
  }
  setStatus(`已同步「${res.chat.title}」，切回 Codexly 输入 @ 即可引用`);
  await refreshHealthAndList();
});

void refreshHealthAndList();
void previewCurrentPage();
