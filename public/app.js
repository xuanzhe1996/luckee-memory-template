const state = {
  decks: [],
  session: [],
  index: 0,
  current: null,
  currentDeck: "",
  view: "overview",
  recognition: null,
  listening: false,
  voiceBaseText: "",
  voiceFinalText: "",
  maskProcessGroups: true,
  deckCards: [],
  deckCardsTotal: 0,
  seenCardIds: new Set(JSON.parse(sessionStorage.getItem("luckeeSeenCardIds") || "[]")),
};

const $ = id => document.getElementById(id);

async function api(path, options) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (res.status === 401) {
    showLogin();
    throw new Error("需要访问密码");
  }
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function showLogin(message = "") {
  document.body.classList.remove("auth-checking");
  document.body.classList.add("auth-locked");
  $("login-screen").classList.remove("hidden");
  $("login-error").textContent = message;
  $("access-password").focus();
}

function hideLogin() {
  document.body.classList.remove("auth-checking", "auth-locked");
  $("login-screen").classList.add("hidden");
  $("access-password").value = "";
  $("login-error").textContent = "";
}

function cloze(html) {
  let out = html || "";
  out = preserveAnswerLabels(out);
  out = maskParentheticals(out);
  out = out.replace(/<font[^>]*color=["']?(red|#ff0000)["']?[^>]*>(.*?)<\/font>/gi, (_, __, text) => mask(text));
  out = out.replace(/<font[^>]*color=["']?(#[0-9a-fA-F]{6})["']?[^>]*>(.*?)<\/font>/gi, (_, __, text) => mask(text));
  out = out.replace(/\*\*(.*?)\*\*/g, (_, text) => mask(text));
  out = out.replace(/<b>(.*?)<\/b>/gi, (_, text) => mask(text));
  if (!out.includes("cloze")) out = clozePlainLine(out);
  else out = maskLooseAnswerText(out);
  return out;
}

const ANSWER_LABELS = [
  "定义",
  "作用",
  "内容",
  "输入",
  "工具技术",
  "工具与技术",
  "输出",
  "主要输入",
  "主要工具和技术",
  "主要输出",
  "子过程",
  "知识领域",
  "过程组",
];

function isAnswerLabel(text) {
  return ANSWER_LABELS.includes(String(text || "").replace(/\s+/g, ""));
}

function preserveAnswerLabels(html) {
  const labels = ANSWER_LABELS.join("|");
  const pattern = new RegExp(`\\*\\*\\s*(${labels})\\s*\\*\\*`, "g");
  return String(html || "").replace(pattern, (_, label) => `<strong class="answer-label">${label}</strong>`);
}

function maskParentheticals(html) {
  const processGroups = new Set(["启动", "规划", "执行", "监控", "收尾"]);
  const render = (full, text, open, close) => {
    const content = String(text || "").trim();
    if (!content || content.includes("cloze") || /<[^>]+>/.test(content)) return full;
    if (processGroups.has(content) && !state.maskProcessGroups) return full;
    return `${open}${mask(content)}${close}`;
  };
  return String(html || "").split(/(<[^>]+>)/g).map(part => {
    if (part.startsWith("<") && part.endsWith(">")) return part;
    return part
      .replace(/\(([^()]{1,80})\)/g, (full, text) => render(full, text, "(", ")"))
      .replace(/（([^（）]{1,80})）/g, (full, text) => render(full, text, "（", "）"));
  }).join("");
}

function clozeSafe(text) {
  return cloze(escapeHtml(text));
}

function clozePlainLine(line) {
  const text = String(line || "").trim();
  if (!text) return "";
  const htmlLabelled = text.match(/^(<strong class="answer-label">([^<]+)<\/strong>)(\s*[：:]\s*)(.+)$/);
  if (htmlLabelled && isAnswerLabel(htmlLabelled[2])) {
    return `${htmlLabelled[1]}${htmlLabelled[3]}${clozePlainLine(htmlLabelled[4])}`;
  }
  if (isAnswerLabel(text)) return `<span class="answer-label">${escapeHtml(text)}</span>`;
  const labelled = text.match(/^([^：:]{1,14})(\s*[：:]\s*)(.+)$/);
  if (labelled && isAnswerLabel(labelled[1])) {
    return `<span class="answer-label">${escapeHtml(labelled[1].trim())}</span>${labelled[2]}${clozePlainLine(labelled[3])}`;
  }
  const numberedParts = text.match(/(?:^|[；;]\s*)(?:[0-9]+|[①②③④⑤⑥⑦⑧⑨⑩])、?[^；;]+[；;]?/g);
  if (numberedParts && numberedParts.length > 1) {
    return numberedParts.map(part => mask(part.trim())).join("");
  }
  const semicolonParts = text.split(/([；;])/);
  if (semicolonParts.length > 1) {
    let rendered = "";
    for (let i = 0; i < semicolonParts.length; i += 2) {
      const part = semicolonParts[i].trim();
      const punctuation = semicolonParts[i + 1] || "";
      if (part) rendered += mask(part + punctuation);
    }
    return rendered;
  }
  if (text.includes("、") && !/^\s*(?:[0-9]+|[①②③④⑤⑥⑦⑧⑨⑩])、/.test(text)) {
    return text.split("、").map(part => part.trim() ? mask(part.trim()) : "").join("、");
  }
  return mask(text);
}

function maskLooseAnswerText(html) {
  return String(html || "")
    .split(/(<span class="cloze"[\s\S]*?<\/span>)/g)
    .map(segment => {
      if (segment.startsWith(`<span class="cloze"`)) return segment;
      return segment
        .split(/(<[^>]+>)/g)
        .map(part => {
          if (part.startsWith("<") && part.endsWith(">")) return part;
          return maskLooseTextPart(part);
        })
        .join("");
    })
    .join("");
}

function maskLooseTextPart(text) {
  const value = String(text || "");
  if (!/[\u4e00-\u9fffA-Za-z0-9]/.test(value)) return value;
  if (isAnswerLabel(value.trim())) return value;
  const labelled = value.match(/^(\s*)([^：:\s]{1,14})(\s*[：:]\s*)([\s\S]+)$/);
  if (labelled && isAnswerLabel(labelled[2])) {
    return `${labelled[1]}<span class="answer-label">${escapeHtml(labelled[2])}</span>${labelled[3]}${clozePlainLine(labelled[4])}`;
  }
  return mask(value);
}

function mask(text) {
  return `<span class="cloze" onclick="this.classList.add('open')">${text}</span>`;
}

function maskEscaped(text) {
  return `<span class="cloze" onclick="this.classList.add('open')">${escapeHtml(text)}</span>`;
}

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function emphasis(text) {
  return escapeHtml(text).replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>");
}

function splitMnemonic(text) {
  const match = String(text || "").match(/(?:记忆|口诀|记)[:：]/);
  if (!match) return null;
  return {
    study: String(text || "").slice(0, match.index).trim(),
    hint: String(text || "").slice(match.index).trim(),
  };
}

function mnemonicHint(text, escape = true) {
  const body = escape ? maskEscaped(text) : mask(text);
  return `<span class="mnemonic-hint"><strong>口诀</strong>${body}</span>`;
}

function renderTextAnswer(answer) {
  return String(answer || "").split(/\r?\n/).map(line => {
    const parts = splitMnemonic(line);
    if (!parts) return cloze(line);
    const study = parts.study ? cloze(parts.study) : "";
    return `${study}${mnemonicHint(parts.hint, false)}`;
  }).join("<br>");
}

function renderMarkdown(md, concealed = false) {
  const lines = String(md || "").split(/\r?\n/);
  const html = [];
  let inList = false;
  let section = "";
  const closeList = () => {
    if (inList) {
      html.push("</ul>");
      inList = false;
    }
  };
  const renderTable = rows => {
    const parsed = rows
      .filter(row => !/^\|\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(row))
      .map(row => row.replace(/^\||\|$/g, "").split("|").map(cell => cell.trim()));
    if (!parsed.length) return;
    const [head, ...body] = parsed;
    const renderCell = (cell, tag) => `<${tag}>${concealed ? clozeSafe(cell) : emphasis(cell)}</${tag}>`;
    html.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${head.map(cell => renderCell(cell, "th")).join("")}</tr></thead><tbody>${body.map(row => `<tr>${row.map(cell => renderCell(cell, "td")).join("")}</tr>`).join("")}</tbody></table></div>`);
  };
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index];
    const line = raw.trim();
    if (!line) {
      closeList();
      continue;
    }
    if (line.startsWith("|")) {
      closeList();
      const rows = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        rows.push(lines[index].trim());
        index += 1;
      }
      index -= 1;
      renderTable(rows);
    } else if (line.startsWith("# ")) {
      closeList();
      html.push(`<h3>${escapeHtml(line.slice(2))}</h3>`);
    } else if (line.startsWith("## ")) {
      closeList();
      section = line.slice(3);
      html.push(`<h4>${escapeHtml(section)}</h4>`);
    } else if (line.startsWith("> ")) {
      closeList();
      html.push(`<p class="md-quote">${escapeHtml(line.slice(2))}</p>`);
    } else if (line.startsWith("- ")) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      const item = line.slice(2);
      const shouldConceal = concealed && section !== "默写提示";
      const mnemonic = splitMnemonic(item);
      if (shouldConceal && mnemonic) {
        const study = mnemonic.study ? clozeSafe(mnemonic.study) : "";
        html.push(`<li>${study}${mnemonicHint(mnemonic.hint)}</li>`);
      } else {
        html.push(`<li>${shouldConceal ? clozeSafe(item) : emphasis(item)}</li>`);
      }
    } else {
      closeList();
      const mnemonic = splitMnemonic(line);
      if (concealed && mnemonic) {
        const study = mnemonic.study ? clozeSafe(mnemonic.study) : "";
        html.push(`<p>${study}${mnemonicHint(mnemonic.hint)}</p>`);
      } else {
        html.push(`<p>${concealed ? clozeSafe(line) : emphasis(line)}</p>`);
      }
    }
  }
  closeList();
  return html.join("");
}

function assetUrl(absPath, page) {
  const cleaned = absPath.replace(/^\/Users\/xx\//, "");
  return `/assets/${encodeURIComponent(cleaned)}${page ? `#page=${page}` : ""}`;
}

function renderCard() {
  if (state.index >= state.session.length) {
    $("review-view").classList.add("hidden");
    document.body.classList.remove("study-mode");
    setDashboardView("overview");
    renderSessionComplete();
    refresh();
    return;
  }

  const card = state.session[state.index];
  state.current = card;
  $("card-deck").textContent = card.deckTitle || card.deck || "题库";
  $("card-counter").textContent = `${state.index + 1} / ${state.session.length}`;
  $("progress-fill").style.width = `${(state.index / state.session.length) * 100}%`;
  $("card-question").innerHTML = `${card.studyModeLabel ? `<span class="study-mode-badge">${escapeHtml(card.studyModeLabel)}</span>` : ""}${card.question}`;
  $("card-prompt").textContent = card.prompt || defaultPrompt(card);
  $("self-note").value = "";
  $("card-content").className = "card-content";
  $("answer-actions").classList.add("hidden");
  $("show-answer").classList.remove("hidden");

  if (card.type === "pdf-page") {
    $("card-content").innerHTML = `
      <div class="image-cover">
        先看题目，尝试默画/复述这页图表。点“显示答案”后会打开原 PDF 页面用于对照。
      </div>
      <div class="answer">
        <iframe class="pdf-frame" src="${assetUrl(card.asset.path, card.asset.page)}"></iframe>
      </div>
    `;
  } else if (card.type === "markdown") {
    $("card-content").innerHTML = `
      <div>${renderMarkdown(card.answer || "", true)}</div>
      <div class="answer">
        <iframe class="pdf-frame" src="${assetUrl(card.asset.path, card.asset.page)}"></iframe>
      </div>
    `;
  } else if (card.type === "essay") {
    $("card-content").innerHTML = `
      <div>${renderTextAnswer(card.answer || "")}</div>
      <div class="answer">${card.analysis || ""}</div>
    `;
  } else {
    $("card-content").innerHTML = `<div>${renderTextAnswer(card.answer || "")}</div>`;
  }
}

function renderSessionComplete() {
  $("empty-view").innerHTML = `
    <div class="welcome-scene session-complete">
      <div>
        <h2>今日队列背完了</h2>
        <p>记忆曲线安排的卡片已经清空。你可以收工，也可以自己加练一轮。</p>
        <div class="continue-actions">
          <button class="secondary" type="button" data-continue-mode="extra-new">继续背新卡<span>再取 30 张</span></button>
          <button class="secondary" type="button" data-continue-mode="weak">攻薄弱点<span>优先错过的卡</span></button>
          <button class="primary" type="button" data-continue-mode="all">自由继续<span>当前题库 30 张</span></button>
        </div>
      </div>
      <div class="garden-study" aria-label="自绘女孩在花园学习" role="img">
        <div class="sun-glow"></div>
        <div class="rose-arch"></div>
        <div class="study-book"></div>
        <div class="writing-pencil"></div>
        <img class="girl-asset girl-garden" src="./assets/study-girl.svg" alt="自绘女孩在花园学习">
        <div class="flower flower-a"></div>
        <div class="flower flower-b"></div>
        <div class="flower flower-c"></div>
      </div>
    </div>
  `;
}

function setDashboardView(view) {
  state.view = view;
  const isOverview = view === "overview";
  $("empty-view").classList.toggle("hidden", !isOverview);
  $("deck-browser").classList.toggle("hidden", !isOverview);
  $("progress-panel").classList.toggle("hidden", isOverview);
  $("review-view").classList.add("hidden");
  $("show-overview").classList.toggle("active", isOverview);
  $("show-progress").classList.toggle("active", !isOverview);
  document.body.classList.remove("study-mode");
  if (!isOverview) renderProgress();
}

function defaultPrompt(card) {
  if (card.studyMode === "name-recite+meaning-understand") return "先默写名称列表，再用自己的话说明含义；名称必须准，含义重理解。";
  if (card.studyMode === "name-recite") return "重点默写名称、数量和顺序，含义只作辅助理解。";
  if (card.studyMode === "meaning-understand") return "重点说清含义，不要求逐字背原句。";
  if (card.studyMode === "understanding-recite") return "先理解再复述，关键词要准，句子不必一字不差。";
  if (card.studyMode === "understand") return "理解型内容：看懂、能解释即可，不按死背处理。";
  if (card.studyMode === "recite") return "背诵型内容：按原文关键词默写，尽量接近原句。";
  if (card.type === "markdown") return "逐页 Markdown：先按标题和小节默写，再点答案对照原页。";
  if (card.type === "pdf-page") return "图片页默画：先复述图表标题、字段、顺序，再打开原图对照。";
  if (card.type === "essay") return "长答案输出：先写结构，再对照标准论点。";
  return "先回忆，再点黑框揭示答案。";
}

function speechRecognitionCtor() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function appendVoiceText(finalText, interimText = "") {
  const text = [state.voiceBaseText, state.voiceFinalText, interimText]
    .filter(Boolean)
    .join(state.voiceBaseText ? "\n" : "");
  $("self-note").value = text;
}

function setVoiceListening(active) {
  state.listening = active;
  $("voice-note").classList.toggle("listening", active);
  $("voice-note").setAttribute("aria-pressed", String(active));
  $("voice-note").textContent = active ? "停止转写" : "语音转文字";
}

function setupVoiceNote() {
  const Recognition = speechRecognitionCtor();
  if (!Recognition) {
    $("voice-note").disabled = true;
    $("voice-status").textContent = "当前浏览器不支持语音转文字，可用系统键盘听写。";
    return;
  }

  const recognition = new Recognition();
  recognition.lang = "zh-CN";
  recognition.continuous = true;
  recognition.interimResults = true;
  state.recognition = recognition;

  recognition.onstart = () => {
    setVoiceListening(true);
    $("voice-status").textContent = "正在听写，说完后点停止转写。";
  };

  recognition.onresult = event => {
    let interimText = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const transcript = event.results[index][0].transcript.trim();
      if (!transcript) continue;
      if (event.results[index].isFinal) {
        state.voiceFinalText = [state.voiceFinalText, transcript].filter(Boolean).join("\n");
      } else {
        interimText = [interimText, transcript].filter(Boolean).join(" ");
      }
    }
    appendVoiceText(state.voiceFinalText, interimText);
  };

  recognition.onerror = event => {
    setVoiceListening(false);
    const messages = {
      "not-allowed": "麦克风权限被拒绝，请在浏览器地址栏允许麦克风。",
      "no-speech": "没有听到声音，可以再点一次重试。",
      network: "语音服务连接失败，稍后再试。",
    };
    $("voice-status").textContent = messages[event.error] || `语音转写失败：${event.error}`;
  };

  recognition.onend = () => {
    setVoiceListening(false);
    if ($("voice-status").textContent === "正在听写，说完后点停止转写。") {
      $("voice-status").textContent = "转写已停止。";
    }
  };

  $("voice-note").addEventListener("click", () => {
    if (state.listening) {
      recognition.stop();
      return;
    }
    state.voiceBaseText = $("self-note").value.trim();
    state.voiceFinalText = "";
    try {
      recognition.start();
    } catch (error) {
      $("voice-status").textContent = "语音转写已经在启动中。";
    }
  });
}

async function refresh() {
  const summary = await api("/api/summary");
  $("stat-total").textContent = summary.total;
  $("stat-fresh").textContent = summary.fresh;
  $("stat-review").textContent = summary.review;
  $("stat-weak").textContent = summary.weak;
  $("stat-learned").textContent = summary.learned;
  $("max-new").value = summary.settings.maxNewPerDay;
  $("max-review").value = summary.settings.maxReviewPerDay;

  state.decks = await api("/api/decks");
  const selectableDecks = renderDeckSelect();
  const preferredDeck = selectableDecks.find(deck => deck.id === "main-must-know-ch1")?.id;
  const selectedDeck = state.currentDeck && selectableDecks.some(deck => deck.id === state.currentDeck)
    ? state.currentDeck
    : preferredDeck || selectableDecks[0]?.id || "";
  if (selectedDeck) $("deck-select").value = selectedDeck;
  state.currentDeck = selectedDeck;
  if (state.view === "overview" && !document.body.classList.contains("study-mode")) {
    loadDeckBrowser();
  }
  renderProgress();
}

function renderDeckSelect() {
  const realDecks = state.decks.filter(deck => !deck.id.startsWith("__"));
  const topDecks = realDecks.filter(deck => !deck.parentId);
  const childDecksByParent = new Map();
  for (const deck of realDecks) {
    if (!deck.parentId) continue;
    if (!childDecksByParent.has(deck.parentId)) childDecksByParent.set(deck.parentId, []);
    childDecksByParent.get(deck.parentId).push(deck);
  }
  const options = [];
  const selectableDecks = [];
  for (const deck of topDecks) {
    const children = childDecksByParent.get(deck.id) || [];
    if (deck.group && children.length) {
      options.push(`<option value="${escapeHtml(deck.id)}">全部：${escapeHtml(deck.title)} (${deck.count})</option>`);
      selectableDecks.push(deck);
      options.push(`
        <optgroup label="${escapeHtml(deck.title)} 小节">
          ${children.map(child => {
            selectableDecks.push(child);
            return `<option value="${escapeHtml(child.id)}">${escapeHtml(child.title)} (${child.count})</option>`;
          }).join("")}
        </optgroup>
      `);
    } else {
      options.push(`<option value="${escapeHtml(deck.id)}">${escapeHtml(deck.title)} (${deck.count})</option>`);
      selectableDecks.push(deck);
    }
  }
  $("deck-select").innerHTML = options.join("");
  return selectableDecks;
}

async function fetchAllCardsForDeck(deck) {
  const limit = 200;
  let page = 1;
  let total = 0;
  const cards = [];
  do {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) });
    if (deck) params.set("deck", deck);
    const result = await api(`/api/cards?${params.toString()}`);
    total = result.total || 0;
    cards.push(...(result.cards || []));
    page += 1;
  } while (cards.length < total);
  return { cards, total };
}

async function loadDeckBrowser() {
  const deck = $("deck-select").value || state.currentDeck;
  state.currentDeck = deck;
  const deckInfo = state.decks.find(item => item.id === deck);
  $("deck-browser-hint").textContent = deckInfo
    ? `${deckInfo.title}：点卡片即可从该处开始，适合回背某一小节。`
    : "选择左侧题库后，可以滚动查看卡片，点任意一张开始背。";
  $("deck-card-list").innerHTML = `<p class="muted">正在读取卡片……</p>`;
  try {
    const { cards, total } = await fetchAllCardsForDeck(deck);
    state.deckCards = cards;
    state.deckCardsTotal = total;
    if (!cards.length) {
      $("deck-card-list").innerHTML = `<p class="muted">这个题库暂时没有卡片。</p>`;
      return;
    }
    $("deck-card-list").innerHTML = cards.map((card, index) => `
      <button class="deck-card-row" type="button" data-card-index="${index}">
        <span class="deck-card-no">${index + 1}</span>
        <span>
          <strong>${card.studyModeLabel ? `<em>${escapeHtml(card.studyModeLabel)}</em>` : ""}${escapeHtml(card.question || "未命名卡片")}</strong>
          <small>${escapeHtml(card.section || card.deckTitle || card.deck || "")}</small>
        </span>
      </button>
    `).join("");
  } catch (error) {
    $("deck-card-list").innerHTML = `<p class="muted">卡片索引读取失败：${escapeHtml(error.message)}</p>`;
  }
}

async function loadDueDeckBrowser() {
  const deck = $("deck-select").value || state.currentDeck;
  state.currentDeck = deck;
  const deckInfo = state.decks.find(item => item.id === deck);
  $("deck-browser-hint").textContent = deckInfo
    ? `${deckInfo.title}：这里只显示当前到期的复习卡，点卡片即可从该处开始。`
    : "这里只显示当前到期的复习卡。";
  $("deck-card-list").innerHTML = `<p class="muted">正在读取待复习卡……</p>`;
  try {
    const params = new URLSearchParams();
    if (deck) params.set("deck", deck);
    const cards = await api(`/api/session${params.toString() ? `?${params.toString()}` : ""}`);
    state.deckCards = cards;
    state.deckCardsTotal = cards.length;
    if (!cards.length) {
      $("deck-card-list").innerHTML = `<p class="muted">这个题库现在没有到期复习卡。可以切换题库，或点刷新索引自由选择卡片。</p>`;
      return;
    }
    $("deck-card-list").innerHTML = cards.map((card, index) => `
      <button class="deck-card-row" type="button" data-card-index="${index}">
        <span class="deck-card-no">${index + 1}</span>
        <span>
          <strong>${card.studyModeLabel ? `<em>${escapeHtml(card.studyModeLabel)}</em>` : ""}${escapeHtml(card.question || "未命名卡片")}</strong>
          <small>${escapeHtml(card.section || card.deckTitle || card.deck || "")}</small>
        </span>
      </button>
    `).join("");
  } catch (error) {
    $("deck-card-list").innerHTML = `<p class="muted">待复习卡读取失败：${escapeHtml(error.message)}</p>`;
  }
}

function renderBars(days) {
  const max = Math.max(1, ...days.map(day => day.total));
  $("review-bars").innerHTML = days.map(day => {
    const height = Math.max(6, Math.round((day.total / max) * 92));
    return `
      <div class="bar-item" title="${day.date}: ${day.total} 次">
        <div class="bar-track"><div class="bar-fill" style="height:${height}%"></div></div>
        <span>${day.label}</span>
      </div>
    `;
  }).join("");
}

function renderAccuracy(days) {
  const width = 320;
  const height = 150;
  const pad = 18;
  const points = days.map((day, index) => {
    const x = pad + (index * (width - pad * 2)) / Math.max(1, days.length - 1);
    const y = height - pad - ((day.accuracy || 0) / 100) * (height - pad * 2);
    return { x, y, day };
  });
  const path = points.map((point, index) => `${index ? "L" : "M"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  $("accuracy-chart").innerHTML = `
    <line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" class="chart-axis"></line>
    <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${height - pad}" class="chart-axis"></line>
    <path d="${path}" class="chart-line"></path>
    ${points.map(point => `<circle cx="${point.x.toFixed(1)}" cy="${point.y.toFixed(1)}" r="4" class="chart-dot"><title>${point.day.label}: ${point.day.accuracy}%</title></circle>`).join("")}
    <text x="${pad}" y="14" class="chart-label">100%</text>
    <text x="${pad}" y="${height - 4}" class="chart-label">0%</text>
  `;
}

async function renderProgress() {
  const progress = await api("/api/progress");
  renderBars(progress.days || []);
  renderAccuracy(progress.days || []);
  $("progress-total").textContent = progress.totals?.reviews || 0;
  $("progress-remembered").textContent = progress.totals?.remembered || 0;
  $("progress-weak").textContent = progress.totals?.weakHits || 0;
  const weakCards = progress.weakCards || [];
  $("weak-list").innerHTML = weakCards.length
    ? `
      <h3>薄弱点回攻</h3>
      ${weakCards.map(card => `
        <div class="weak-item">
          <strong>${escapeHtml(card.deckTitle)}</strong>
          <span>${escapeHtml(card.question)}</span>
          <em>失手 ${card.lapses} 次</em>
        </div>
      `).join("")}
    `
    : `<h3>薄弱点回攻</h3><p>现在还没有稳定标记的薄弱卡，继续背几轮就会长出反馈。</p>`;
}

async function startSession(mode = "due") {
  const deck = $("deck-select").value || state.currentDeck;
  state.currentDeck = deck;
  const params = new URLSearchParams();
  if (deck) params.set("deck", deck);
  if (mode !== "due") {
    params.set("mode", mode);
    params.set("limit", "30");
    if (state.seenCardIds.size) params.set("exclude", [...state.seenCardIds].join(","));
  }
  state.session = await api(`/api/session${params.toString() ? `?${params.toString()}` : ""}`);
  rememberSeenCards(state.session);
  state.index = 0;
  $("empty-view").classList.add("hidden");
  $("deck-browser").classList.add("hidden");
  $("progress-panel").classList.add("hidden");
  $("review-view").classList.remove("hidden");
  document.body.classList.add("study-mode");
  if (!state.session.length) {
    $("review-view").classList.add("hidden");
    document.body.classList.remove("study-mode");
    setDashboardView("overview");
    renderNoSessionOptions(mode);
    refresh();
    return;
  }
  renderCard();
}

function startManualSession(startIndex = 0) {
  if (!state.deckCards.length) return;
  state.session = [...state.deckCards];
  rememberSeenCards(state.session);
  state.index = Math.max(0, Math.min(startIndex, state.session.length - 1));
  $("empty-view").classList.add("hidden");
  $("deck-browser").classList.add("hidden");
  $("progress-panel").classList.add("hidden");
  $("review-view").classList.remove("hidden");
  document.body.classList.add("study-mode");
  renderCard();
}

function rememberSeenCards(cards) {
  for (const card of cards || []) {
    if (card?.id) state.seenCardIds.add(card.id);
  }
  sessionStorage.setItem("luckeeSeenCardIds", JSON.stringify([...state.seenCardIds].slice(-500)));
}

function renderNoSessionOptions(mode) {
  const title = mode === "weak" ? "现在还没有薄弱点卡片" : "当前没有可继续背诵的卡片";
  const hint = mode === "weak"
    ? "薄弱点要等卡片错过两次左右才会稳定标记。现在可以继续新卡或自由练当前题库。"
    : "这个题库暂时没有符合条件的卡片。你可以换题库，或自由继续当前题库。";
  $("empty-view").innerHTML = `
    <div class="welcome-scene session-complete">
      <div>
        <h2>${title}</h2>
        <p>${hint}</p>
        <div class="continue-actions">
          <button class="secondary" type="button" data-continue-mode="extra-new">继续背新卡<span>再取 30 张</span></button>
          <button class="primary" type="button" data-continue-mode="all">自由继续<span>当前题库 30 张</span></button>
        </div>
      </div>
      <div class="garden-study" aria-label="自绘女孩在花园学习" role="img">
        <div class="sun-glow"></div>
        <div class="rose-arch"></div>
        <div class="study-book"></div>
        <div class="writing-pencil"></div>
        <img class="girl-asset girl-garden" src="./assets/study-girl.svg" alt="自绘女孩在花园学习">
        <div class="flower flower-a"></div>
        <div class="flower flower-b"></div>
        <div class="flower flower-c"></div>
      </div>
    </div>
  `;
}

$("start-session").addEventListener("click", () => {
  startSession();
});

$("deck-select").addEventListener("change", () => {
  state.currentDeck = $("deck-select").value;
  if (state.view === "overview" && !document.body.classList.contains("study-mode")) {
    loadDeckBrowser();
  }
});

$("refresh-deck-browser").addEventListener("click", loadDeckBrowser);
$("load-due-browser").addEventListener("click", loadDueDeckBrowser);

$("deck-card-list").addEventListener("click", event => {
  const row = event.target.closest("[data-card-index]");
  if (!row) return;
  startManualSession(Number(row.dataset.cardIndex));
});

$("empty-view").addEventListener("click", event => {
  const button = event.target.closest("[data-continue-mode]");
  if (!button) return;
  startSession(button.dataset.continueMode);
});

$("show-answer").addEventListener("click", () => {
  $("card-content").classList.add("revealed");
  document.querySelectorAll(".cloze").forEach(item => item.classList.add("open"));
  $("show-answer").classList.add("hidden");
  $("answer-actions").classList.remove("hidden");
});

$("skip-card").addEventListener("click", () => {
  state.index += 1;
  renderCard();
});

$("prev-card").addEventListener("click", () => {
  if (state.index <= 0) return;
  state.index -= 1;
  renderCard();
});

$("mask-process-groups").addEventListener("change", () => {
  state.maskProcessGroups = $("mask-process-groups").checked;
  renderCard();
});

document.querySelectorAll("[data-quality]").forEach(button => {
  button.addEventListener("click", async () => {
    await api("/api/review", {
      method: "POST",
      body: JSON.stringify({
        cardId: state.current.id,
        quality: Number(button.dataset.quality),
        note: $("self-note").value,
      }),
    });
    state.index += 1;
    renderCard();
  });
});

$("save-settings").addEventListener("click", async () => {
  await api("/api/settings", {
    method: "POST",
    body: JSON.stringify({
      maxNewPerDay: $("max-new").value,
      maxReviewPerDay: $("max-review").value,
    }),
  });
  refresh();
});

$("export-memory").addEventListener("click", async () => {
  $("export-box").value = JSON.stringify(await api("/api/export"));
});

$("refresh-progress").addEventListener("click", renderProgress);

$("back-dashboard").addEventListener("click", () => {
  setDashboardView(state.view === "progress" ? "progress" : "overview");
  refresh();
});

$("show-overview").addEventListener("click", () => setDashboardView("overview"));
$("show-progress").addEventListener("click", () => setDashboardView("progress"));

$("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("login-error").textContent = "";
  try {
    await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ password: $("access-password").value }),
    });
    hideLogin();
    await refresh();
  } catch (error) {
    showLogin("密码不对，或者线上还没有设置 ACCESS_PASSWORD。");
  }
});

api("/api/auth")
  .then(status => {
    if (status.authenticated) {
      hideLogin();
      return refresh();
    }
    showLogin();
    return null;
  })
  .catch(error => {
    $("empty-view").innerHTML = `<h2>启动失败</h2><p>${error.message}</p>`;
  });

setupVoiceNote();
