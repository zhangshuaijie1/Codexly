(function () {
  if (window.__codexlyExtractorLoaded) return;
  window.__codexlyExtractorLoaded = true;

  function detectSource(hostname) {
    const host = (hostname || location.hostname || "").toLowerCase();
    if (host.includes("chatgpt.com") || host.includes("openai.com")) return "chatgpt";
    if (host.includes("gemini.google.com")) return "gemini";
    if (host.includes("deepseek.com")) return "deepseek";
    return "web";
  }

  function cleanTitle(rawTitle) {
    return (rawTitle || "")
      .replace(/\s+/g, " ")
      .replace(/\s*[-|·—]\s*(ChatGPT|OpenAI|DeepSeek|Google Gemini|Gemini)\s*$/i, "")
      .trim();
  }

  function isNoiseElement(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName.toLowerCase();
    if (["script", "style", "svg", "button", "noscript", "textarea", "input"].includes(tag)) {
      return true;
    }
    if (el.getAttribute("aria-hidden") === "true") return true;
    const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
    if (cls.includes("ds-think") || cls.includes("thought") || cls.includes("copy-")) return true;
    return false;
  }

  function extractCodeLanguage(preEl) {
    const code = preEl.querySelector("code");
    const cls = ((code && code.className) || preEl.className || "").toString();
    const match = /language-([a-z0-9_+-]+)/i.exec(cls);
    if (match) return match[1];
    const header = preEl.querySelector("div > span, header");
    if (header) {
      const label = header.textContent.trim();
      if (/^[a-z0-9_+-]{1,16}$/i.test(label)) return label;
    }
    return "";
  }

  function nodeToMarkdown(node) {
    if (!node) return "";
    if (node.nodeType === 3) return node.nodeValue || "";
    if (node.nodeType !== 1) return "";
    if (isNoiseElement(node)) return "";
    const tag = node.tagName.toLowerCase();
    if (tag === "br") return "\n";
    if (tag === "pre") {
      const lang = extractCodeLanguage(node);
      const codeEl = node.querySelector("code") || node;
      const body = (codeEl.innerText || codeEl.textContent || "").replace(/^\n+|\n+$/g, "");
      return body ? `\n\`\`\`${lang}\n${body}\n\`\`\`\n` : "";
    }
    if (tag === "code") {
      const text = (node.textContent || "").trim();
      return text ? `\`${text}\`` : "";
    }
    let out = "";
    for (const child of node.childNodes) {
      out += nodeToMarkdown(child);
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = "#".repeat(Number(tag[1]));
      const text = out.trim();
      return text ? `\n${level} ${text}\n` : "";
    }
    if (tag === "li") {
      const text = out.trim().replace(/\n+/g, "\n  ");
      return text ? `- ${text}\n` : "";
    }
    if (tag === "blockquote") {
      const text = out.trim().replace(/^/gm, "> ");
      return text ? `\n${text}\n` : "";
    }
    if (tag === "p" || tag === "div" || tag === "ul" || tag === "ol" || tag === "section" || tag === "article") {
      return `${out.trim()}\n\n`;
    }
    return out;
  }

  function cleanMarkdown(el) {
    if (!el) return "";
    const raw = nodeToMarkdown(el) || el.innerText || el.textContent || "";
    return raw.replace(/\n{3,}/g, "\n\n").trim();
  }

  function pairRoleMessages(entries) {
    const turns = [];
    for (const entry of entries) {
      const text = (entry.text || "").trim();
      if (!text) continue;
      if (entry.role === "user") {
        turns.push({ user: text, assistant: "" });
      } else {
        const last = turns[turns.length - 1];
        if (last && !last.assistant) {
          last.assistant = text;
        } else if (last && last.assistant) {
          last.assistant = `${last.assistant}\n\n${text}`;
        } else {
          turns.push({ user: "", assistant: text });
        }
      }
    }
    return turns.filter((turn) => turn.user || turn.assistant);
  }

  function extractChatGPT() {
    const nodes = Array.from(document.querySelectorAll("[data-message-author-role]"));
    const entries = nodes
      .map((el) => {
        const role = el.getAttribute("data-message-author-role");
        if (role !== "user" && role !== "assistant") return null;
        return { role, text: cleanMarkdown(el) };
      })
      .filter(Boolean);
    if (entries.length > 0) return pairRoleMessages(entries);

    const turnEls = Array.from(document.querySelectorAll('article[data-testid^="conversation-turn"]'));
    return pairRoleMessages(
      turnEls.map((el, index) => ({
        role: index % 2 === 0 ? "user" : "assistant",
        text: cleanMarkdown(el),
      })),
    );
  }

  function extractGemini() {
    const items = Array.from(
      document.querySelectorAll("user-query, model-response"),
    );
    if (items.length > 0) {
      return pairRoleMessages(
        items.map((el) => {
          const isUser = el.tagName.toLowerCase() === "user-query";
          const contentEl = isUser
            ? el.querySelector(".query-text, user-query-content") || el
            : el.querySelector("message-content, .markdown, .model-response-text") || el;
          return {
            role: isUser ? "user" : "assistant",
            text: cleanMarkdown(contentEl),
          };
        }),
      );
    }
    const containers = Array.from(document.querySelectorAll(".conversation-container"));
    const turns = [];
    for (const container of containers) {
      const userEl = container.querySelector(".query-text, [data-test-id*='user-query']");
      const modelEl = container.querySelector("message-content, .markdown");
      const user = cleanMarkdown(userEl);
      const assistant = cleanMarkdown(modelEl);
      if (user || assistant) turns.push({ user, assistant });
    }
    return turns;
  }

  function extractDeepSeek() {
    const markdownNodes = Array.from(document.querySelectorAll(".ds-markdown"));
    if (markdownNodes.length > 0) {
      const messageRoots = new Set();
      for (const md of markdownNodes) {
        const msg = md.closest('[data-testid*="message"], [class*="message"]') || md.parentElement;
        if (msg && msg.parentElement) messageRoots.add(msg.parentElement);
      }
      const root = Array.from(messageRoots)[0];
      if (root) {
        const entries = [];
        for (const child of Array.from(root.children)) {
          const md = child.querySelector(".ds-markdown");
          if (md) {
            const assistant = cleanMarkdown(md) || (md.innerText || "").trim();
            if (assistant) entries.push({ role: "assistant", text: assistant });
          } else {
            const userText = (child.innerText || "").trim();
            if (userText) entries.push({ role: "user", text: userText });
          }
        }
        const paired = pairRoleMessages(entries);
        if (paired.length > 0) return paired;
      }
      return markdownNodes
        .map((md) => ({ user: "", assistant: cleanMarkdown(md) || (md.innerText || "").trim() }))
        .filter((turn) => turn.assistant);
    }
    return [];
  }

  function pickTitle(source, turns) {
    const selectors =
      source === "chatgpt"
        ? ['nav a[aria-current="page"]', "header h1"]
        : source === "gemini"
          ? [".conversation-title", 'a[aria-current="page"]']
          : ['[class*="active"] [class*="title"]', "header h1"];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      const txt = cleanTitle(el && el.textContent);
      if (txt && txt.length >= 2) return txt.slice(0, 80);
    }
    const docTitle = cleanTitle(document.title);
    if (
      docTitle &&
      !["chatgpt", "new chat", "gemini", "deepseek", "google gemini", "新对话"].includes(docTitle.toLowerCase())
    ) {
      return docTitle.slice(0, 80);
    }
    const firstUser = turns.find((turn) => turn.user && turn.user.trim());
    if (firstUser) return firstUser.user.replace(/\s+/g, " ").trim().slice(0, 28);
    return "网页对话方案";
  }

  window.__codexlyExtractConversation = function (options) {
    const mode = (options && options.mode) || "all";
    const source = detectSource(location.hostname);
    const selectionText = (window.getSelection && window.getSelection().toString() || "").trim();

    if (mode === "selection") {
      if (!selectionText) {
        return { error: "请先在网页中划选一段文字，或切换为提取整段对话。" };
      }
      const turns = [{ user: "网页划选内容", assistant: selectionText }];
      return {
        source,
        sourceUrl: location.href,
        title: pickTitle(source, [{ user: selectionText, assistant: "" }]),
        turns,
        hasSelection: true,
      };
    }

    let turns = [];
    if (source === "chatgpt") turns = extractChatGPT();
    else if (source === "gemini") turns = extractGemini();
    else if (source === "deepseek") turns = extractDeepSeek();

    if (turns.length === 0) {
      if (selectionText) {
        turns = [{ user: "网页划选内容", assistant: selectionText }];
      } else {
        const mainEl = document.querySelector("main") || document.body;
        const fallbackText = (mainEl && mainEl.innerText ? mainEl.innerText : "").trim().slice(0, 24000);
        if (fallbackText) turns = [{ user: "网页正文摘录", assistant: fallbackText }];
      }
    }
    if (turns.length === 0) {
      return { error: "未检测到可提取的对话内容，请尝试划选文字后推送。" };
    }
    if (mode === "latest" && turns.length > 1) {
      turns = [turns[turns.length - 1]];
    }
    return {
      source,
      sourceUrl: location.href,
      title: pickTitle(source, turns),
      turns,
      hasSelection: selectionText.length > 0,
    };
  };
})();
