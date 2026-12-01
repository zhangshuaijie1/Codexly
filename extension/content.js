(function () {
  if (document.getElementById("codexly-sync-root")) return;

  const HOST_ID = "codexly-sync-root";
  const SOURCE_BADGES = {
    chatgpt: "ChatGPT 网页",
    gemini: "Gemini 网页",
    deepseek: "DeepSeek 网页",
    web: "网页对话",
  };

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText = "all: initial; position: fixed; right: 20px; bottom: 24px; z-index: 2147483647; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;";
  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      * { box-sizing: border-box; font-family: inherit; }
      .wrap { position: relative; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }
      .fab {
        display: inline-flex; align-items: center; gap: 6px;
        height: 34px; padding: 0 13px; border-radius: 999px;
        border: 1px solid rgba(15, 23, 42, 0.14);
        background: rgba(255, 255, 255, 0.96); color: #0f172a;
        font-size: 12px; font-weight: 600; cursor: pointer;
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
        transition: transform 0.12s ease, box-shadow 0.12s ease;
      }
      .fab:hover { transform: translateY(-1px); box-shadow: 0 6px 18px rgba(15, 23, 42, 0.18); }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: #10b981; }
      .panel {
        width: 310px; border-radius: 12px; padding: 12px;
        border: 1px solid rgba(15, 23, 42, 0.14);
        background: #ffffff; color: #0f172a;
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.2);
        display: none; flex-direction: column; gap: 10px;
      }
      .panel.open { display: flex; }
      .head { display: flex; align-items: center; justify-content: space-between; font-size: 13px; font-weight: 600; }
      .badge { font-size: 11px; padding: 2px 7px; border-radius: 6px; background: #f1f5f9; color: #475569; font-weight: 500; }
      .label { font-size: 11px; color: #64748b; margin-bottom: 4px; display: block; }
      .input, .select {
        width: 100%; height: 32px; padding: 0 9px; border-radius: 7px;
        border: 1px solid #cbd5e1; background: #ffffff; color: #0f172a; font-size: 12px; outline: none;
      }
      .input:focus, .select:focus { border-color: #2563eb; }
      .meta { font-size: 11px; color: #475569; }
      .actions { display: flex; gap: 8px; }
      .btn {
        flex: 1; height: 32px; border-radius: 7px; border: none; font-size: 12px; font-weight: 600; cursor: pointer;
      }
      .btn-primary { background: #0f172a; color: #ffffff; }
      .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }
      .btn-ghost { flex: 0 0 auto; padding: 0 10px; background: #f1f5f9; color: #334155; }
      .status { font-size: 11px; line-height: 1.4; min-height: 16px; color: #0f766e; }
      .status.err { color: #dc2626; }
    </style>
    <div class="wrap">
      <div class="panel" id="panel">
        <div class="head">
          <span>推送到 Codexly</span>
          <span class="badge" id="sourceBadge">网页对话</span>
        </div>
        <div>
          <label class="label" for="titleInput">会话标题（回车直接推送）</label>
          <input class="input" id="titleInput" type="text" placeholder="输入便于 @ 搜索的标题" />
        </div>
        <div>
          <label class="label" for="modeSelect">提取范围</label>
          <select class="select" id="modeSelect">
            <option value="all">整段对话</option>
            <option value="latest">仅最近一轮</option>
            <option value="selection">当前划选文字</option>
          </select>
        </div>
        <div class="meta" id="metaInfo">准备就绪</div>
        <div class="actions">
          <button class="btn btn-primary" id="pushBtn" type="button">确认推送</button>
          <button class="btn btn-ghost" id="closeBtn" type="button">收起</button>
        </div>
        <div class="status" id="statusMsg"></div>
      </div>
      <button class="fab" id="fabBtn" type="button" title="同步当前对话到 Codexly 方案库">
        <span class="dot"></span>
        <span>推送到 Codexly</span>
      </button>
    </div>
  `;

  (document.body || document.documentElement).appendChild(host);

  const panel = shadow.getElementById("panel");
  const fabBtn = shadow.getElementById("fabBtn");
  const closeBtn = shadow.getElementById("closeBtn");
  const pushBtn = shadow.getElementById("pushBtn");
  const titleInput = shadow.getElementById("titleInput");
  const modeSelect = shadow.getElementById("modeSelect");
  const sourceBadge = shadow.getElementById("sourceBadge");
  const metaInfo = shadow.getElementById("metaInfo");
  const statusMsg = shadow.getElementById("statusMsg");

  // Block host page hotkeys while typing in the floating title field.
  panel.addEventListener("keydown", (event) => {
    event.stopPropagation();
  });

  function refreshPreview() {
    statusMsg.textContent = "";
    statusMsg.classList.remove("err");
    const result = window.__codexlyExtractConversation({ mode: modeSelect.value });
    if (result.error) {
      metaInfo.textContent = result.error;
      return null;
    }
    sourceBadge.textContent = SOURCE_BADGES[result.source] || "网页对话";
    if (!titleInput.dataset.dirty) {
      titleInput.value = result.title || "";
    }
    metaInfo.textContent = `已识别 ${result.turns.length} 轮对话，保存后可在 Codexly 按 @ 引用`;
    return result;
  }

  function openPanel() {
    const selection = (window.getSelection && window.getSelection().toString() || "").trim();
    modeSelect.value = selection ? "selection" : "all";
    delete titleInput.dataset.dirty;
    panel.classList.add("open");
    refreshPreview();
    titleInput.focus();
  }

  fabBtn.addEventListener("click", () => {
    if (panel.classList.contains("open")) {
      panel.classList.remove("open");
    } else {
      openPanel();
    }
  });
  closeBtn.addEventListener("click", () => panel.classList.remove("open"));
  titleInput.addEventListener("input", () => {
    titleInput.dataset.dirty = "1";
  });
  modeSelect.addEventListener("change", () => {
    delete titleInput.dataset.dirty;
    refreshPreview();
  });

  async function submitPush() {
    const extracted = window.__codexlyExtractConversation({ mode: modeSelect.value });
    if (extracted.error) {
      statusMsg.textContent = extracted.error;
      statusMsg.classList.add("err");
      return;
    }
    pushBtn.disabled = true;
    statusMsg.classList.remove("err");
    statusMsg.textContent = "正在推送到 Codexly...";
    const title = titleInput.value.trim() || extracted.title;
    chrome.runtime.sendMessage(
      {
        type: "PUSH_EXTERNAL_CHAT",
        payload: {
          source: extracted.source,
          sourceUrl: extracted.sourceUrl,
          title,
          turns: extracted.turns,
        },
      },
      (response) => {
        pushBtn.disabled = false;
        if (chrome.runtime.lastError || !response || !response.ok) {
          statusMsg.classList.add("err");
          statusMsg.textContent =
            (response && response.error) ||
            (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
            "推送失败，请确认本地 Codexly 已启动";
          return;
        }
        statusMsg.classList.remove("err");
        statusMsg.textContent = `已推送「${response.chat.title}」，回 Codexly 输入 @ 即可引用`;
      },
    );
  }

  pushBtn.addEventListener("click", () => void submitPush());
  titleInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void submitPush();
    } else if (event.key === "Escape") {
      panel.classList.remove("open");
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message && message.type === "EXTRACT_CONVERSATION") {
      sendResponse(window.__codexlyExtractConversation(message.options || { mode: "all" }));
      return true;
    }
    return false;
  });
})();
