const DEFAULT_SERVER_URLS = ["http://127.0.0.1:3220", "http://127.0.0.1:3210", "http://127.0.0.1:7654"];

function normalizeBaseUrl(rawUrl) {
  return (rawUrl || "").trim().replace(/\/+$/u, "");
}

async function getStoredServerUrl() {
  const stored = await chrome.storage.local.get(["codexlyServerUrl"]);
  return normalizeBaseUrl(stored.codexlyServerUrl);
}

async function resolveWorkingServerUrl() {
  const configured = await getStoredServerUrl();
  const candidates = configured ? [configured] : DEFAULT_SERVER_URLS;
  for (const baseUrl of candidates) {
    try {
      const res = await fetch(`${baseUrl}/v1/health`, { method: "GET" });
      if (res.ok) {
        if (!configured) {
          await chrome.storage.local.set({ codexlyServerUrl: baseUrl });
        }
        return baseUrl;
      }
    } catch {
      // Try next default local port.
    }
  }
  return configured || DEFAULT_SERVER_URLS[0];
}

async function apiRequest(path, init = {}) {
  const baseUrl = await resolveWorkingServerUrl();
  const response = await fetch(`${baseUrl}${path}`, init);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new Error((body && body.message) || `Codexly 返回错误 (${response.status})`);
  }
  return { baseUrl, body };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "codexly-push-selection",
      title: "推送选中内容到 Codexly 方案库",
      contexts: ["selection"],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "codexly-push-selection" || !info.selectionText) return;
  const text = info.selectionText.trim();
  if (!text) return;
  const pageUrl = (tab && tab.url) || info.pageUrl || "";
  const pageTitle = (tab && tab.title) || text.slice(0, 28);
  let source = "web";
  try {
    const host = new URL(pageUrl).hostname.toLowerCase();
    if (host.includes("chatgpt.com") || host.includes("openai.com")) source = "chatgpt";
    else if (host.includes("gemini.google.com")) source = "gemini";
    else if (host.includes("deepseek.com")) source = "deepseek";
  } catch {
    source = "web";
  }
  try {
    await apiRequest("/v1/external-chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source,
        sourceUrl: pageUrl,
        title: pageTitle,
        turns: [{ user: "网页划选内容", assistant: text }],
      }),
    });
    chrome.action.setBadgeBackgroundColor({ color: "#10b981" });
    chrome.action.setBadgeText({ text: "OK" });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 3000);
  } catch {
    chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
    chrome.action.setBadgeText({ text: "ERR" });
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 3000);
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    if (!message || !message.type) return { ok: false, error: "Invalid message" };

    if (message.type === "GET_CONFIG") {
      const serverUrl = (await getStoredServerUrl()) || (await resolveWorkingServerUrl());
      return { ok: true, serverUrl };
    }
    if (message.type === "SET_SERVER_URL") {
      const clean = normalizeBaseUrl(message.serverUrl);
      if (clean) await chrome.storage.local.set({ codexlyServerUrl: clean });
      return { ok: true, serverUrl: clean || DEFAULT_SERVER_URLS[0] };
    }
    if (message.type === "CHECK_HEALTH") {
      const { baseUrl, body } = await apiRequest("/v1/health");
      return { ok: true, serverUrl: baseUrl, health: body };
    }
    if (message.type === "PUSH_EXTERNAL_CHAT") {
      const { body } = await apiRequest("/v1/external-chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(message.payload),
      });
      return { ok: true, chat: body.chat };
    }
    if (message.type === "LIST_EXTERNAL_CHATS") {
      const { baseUrl, body } = await apiRequest("/v1/external-chats?limit=30");
      return { ok: true, serverUrl: baseUrl, data: body.data || [] };
    }
    if (message.type === "DELETE_EXTERNAL_CHAT") {
      await apiRequest(`/v1/external-chats/${encodeURIComponent(message.chatId)}`, {
        method: "DELETE",
      });
      return { ok: true };
    }
    return { ok: false, error: "Unsupported message type" };
  })()
    .then(sendResponse)
    .catch((error) => {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
    });
  return true;
});
