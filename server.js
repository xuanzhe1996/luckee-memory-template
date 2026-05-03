const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = path.join(ROOT, "data");
const CARDS_FILE = path.join(DATA_DIR, "cards.json");
const MEMORY_FILE = path.join(DATA_DIR, "memory.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const AUTH_COOKIE = "luckee_auth";
const SESSION_DAYS = 30;
const LOCAL_ACCESS_PASSWORD = process.env.ACCESS_PASSWORD || "";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function ensureFile(file, fallback) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
}

function readJson(file, fallback) {
  ensureFile(file, fallback);
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

function sendJson(res, value, status = 200) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendJsonWithHeaders(res, value, status = 200, headers = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 2_000_000) {
        reject(new Error("Body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
  });
}

function calculateNextStatus(previous, quality) {
  let repetition = previous?.repetition || 0;
  let interval = previous?.interval || 0;
  let efactor = previous?.efactor || 2.5;
  let lapses = previous?.lapses || 0;
  let successStreak = previous?.successStreak || 0;

  if (quality < 3) {
    repetition = 0;
    interval = quality === 1 ? 0.007 : 1;
    lapses += 1;
    successStreak = 0;
  } else {
    if (repetition === 0) interval = 1;
    else if (repetition === 1) interval = 3;
    else if (repetition === 2) interval = 6;
    else interval = Math.max(1, Math.round(interval * efactor));
    repetition += 1;
    successStreak += 1;
  }

  efactor = efactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  if (efactor < 1.3) efactor = 1.3;

  return {
    repetition,
    interval,
    efactor,
    lapses,
    successStreak,
    isWeak: lapses >= 2 && successStreak < 3,
    lastQuality: quality,
    lastReviewedAt: Date.now(),
    nextReviewDate: Date.now() + interval * 24 * 60 * 60 * 1000,
  };
}

function parseCookies(req) {
  const cookies = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (!rawKey) continue;
    cookies[rawKey] = decodeURIComponent(rest.join("=") || "");
  }
  return cookies;
}

function signSession(value) {
  const secret = process.env.ACCESS_SESSION_SECRET || LOCAL_ACCESS_PASSWORD;
  return crypto.createHmac("sha256", secret).update(String(value)).digest("hex");
}

function timingSafeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  if (leftBuffer.length !== rightBuffer.length) return false;
  return crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function isAuthenticated(req) {
  if (!LOCAL_ACCESS_PASSWORD) return true;
  const raw = parseCookies(req)[AUTH_COOKIE] || "";
  const [issuedAt, signature] = raw.split(".");
  if (!issuedAt || !signature) return false;
  const age = Date.now() - Number(issuedAt);
  if (!Number.isFinite(age) || age < 0 || age > SESSION_DAYS * 24 * 60 * 60 * 1000) return false;
  return timingSafeEqual(signature, signSession(issuedAt));
}

function makeSessionCookie() {
  const issuedAt = Date.now();
  const signature = signSession(issuedAt);
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  return `${AUTH_COOKIE}=${encodeURIComponent(`${issuedAt}.${signature}`)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`;
}

function dueCards(cards, memory, settings) {
  const now = Date.now();
  const review = [];
  const fresh = [];

  for (const card of cards) {
    const status = memory.cards[card.id];
    if (!status) fresh.push(card);
    else if (status.nextReviewDate <= now) review.push(card);
  }

  review.sort((a, b) => (memory.cards[a.id]?.nextReviewDate || 0) - (memory.cards[b.id]?.nextReviewDate || 0));
  return [
    ...review.slice(0, settings.maxReviewPerDay),
    ...fresh.slice(0, settings.maxNewPerDay),
  ];
}

function filterDeck(cards, deck) {
  if (!deck || deck === "__main") return cards.filter(card => String(card.deck || "").startsWith("main-"));
  if (deck === "__aux") return cards.filter(card => String(card.deck || "").startsWith("aux-"));
  if (deck === "__all") return cards;
  return cards.filter(card => card.deck === deck || card.parentId === deck);
}

function makeCardId(card) {
  const base = [
    card.deck || "deck",
    card.question || "",
    card.answer || "",
    Date.now(),
    Math.random(),
  ].join("|");
  return crypto.createHash("sha1").update(base).digest("hex").slice(0, 16);
}

function normalizeCard(card) {
  return {
    type: "text",
    kind: "main",
    ...card,
    id: card.id || makeCardId(card),
    deck: card.deck || "custom",
    deckTitle: card.deckTitle || card.deck || "自定义题库",
    question: card.question || "",
    answer: card.answer || "",
  };
}

function queryCards(cards, url) {
  const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
  const limit = Math.max(1, Math.min(500, Number(url.searchParams.get("limit")) || 50));
  const q = String(url.searchParams.get("q") || "").trim().toLowerCase();
  const deck = url.searchParams.get("deck");
  let filtered = filterDeck(cards, deck || "__all");

  if (q) {
    const exact = filtered.find(card => String(card.id || "").toLowerCase() === q);
    if (exact && limit === 1) filtered = [exact];
    else {
      filtered = filtered.filter(card => {
        const haystack = [
          card.id,
          card.question,
          card.answer,
          card.mnemonic,
          card.chapter,
          card.section,
          card.deck,
          card.deckTitle,
        ].join("\n").toLowerCase();
        return haystack.includes(q);
      });
    }
  }

  const total = filtered.length;
  const start = (page - 1) * limit;
  return { cards: filtered.slice(start, start + limit), total, page, limit };
}

function deckReport(cards) {
  const decks = {};
  for (const card of cards) {
    const deckId = card.deck || "default";
    decks[deckId] ||= {
      id: deckId,
      title: card.deckTitle || deckId,
      count: 0,
      parentId: card.parentId,
      group: card.group,
    };
    decks[deckId].count += 1;
    if (card.parentId) decks[deckId].parentId = card.parentId;
    if (card.group) decks[deckId].group = card.group;
  }
  const values = Object.values(decks).sort((a, b) => {
    const rank = id => id.startsWith("main-") ? 0 : id.startsWith("aux-") ? 1 : 2;
    return rank(a.id) - rank(b.id) || a.title.localeCompare(b.title, "zh-Hans-CN");
  });
  const mainCount = cards.filter(card => String(card.deck || "").startsWith("main-")).length;
  const auxCount = cards.filter(card => String(card.deck || "").startsWith("aux-")).length;
  return [
    { id: "__main", title: "全部主线资料", count: mainCount },
    { id: "__aux", title: "全部辅助资料", count: auxCount },
    { id: "__all", title: "全部资料", count: cards.length },
    ...values,
  ];
}

function upsertCards(cards, incoming, options = {}) {
  const preserveExistingText = Boolean(options.preserveExistingText);
  const byId = new Map(cards.map((card, index) => [card.id, { card, index }]));
  let imported = 0;

  for (const raw of incoming) {
    const next = normalizeCard(raw);
    const existing = byId.get(next.id);
    if (existing) {
      const merged = preserveExistingText
        ? {
            ...existing.card,
            ...next,
            question: existing.card.question,
            answer: existing.card.answer,
            mnemonic: existing.card.mnemonic,
          }
        : { ...existing.card, ...next };
      cards[existing.index] = merged;
    } else {
      cards.push(next);
    }
    imported += 1;
  }

  return imported;
}

function dayKey(time) {
  const date = new Date(time);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function progressReport(cards, memory) {
  const byId = new Map(cards.map(card => [card.id, card]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = [];
  for (let index = 13; index >= 0; index -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - index);
    days.push({
      date: dayKey(date.getTime()),
      label: `${date.getMonth() + 1}/${date.getDate()}`,
      total: 0,
      remembered: 0,
      weakHits: 0,
      accuracy: 0,
    });
  }
  const dayMap = new Map(days.map(day => [day.date, day]));
  const deckTotals = {};
  const quality = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };

  for (const review of memory.reviews || []) {
    const key = dayKey(review.at);
    const day = dayMap.get(key);
    const card = byId.get(review.cardId);
    const deckTitle = card?.deckTitle || "未知题库";
    deckTotals[deckTitle] = (deckTotals[deckTitle] || 0) + 1;
    if (quality[String(review.quality)] !== undefined) quality[String(review.quality)] += 1;
    if (!day) continue;
    day.total += 1;
    if (review.quality >= 4) day.remembered += 1;
    if (review.quality < 3) day.weakHits += 1;
  }

  for (const day of days) {
    day.accuracy = day.total ? Math.round((day.remembered / day.total) * 100) : 0;
  }

  const weakCards = cards
    .filter(card => memory.cards[card.id]?.isWeak)
    .map(card => ({
      id: card.id,
      question: card.question,
      deckTitle: card.deckTitle,
      lapses: memory.cards[card.id].lapses || 0,
      lastQuality: memory.cards[card.id].lastQuality || 0,
    }))
    .sort((a, b) => b.lapses - a.lapses)
    .slice(0, 6);

  return {
    days,
    quality,
    deckTotals: Object.entries(deckTotals)
      .map(([title, count]) => ({ title, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6),
    totals: {
      reviews: (memory.reviews || []).length,
      remembered: (memory.reviews || []).filter(review => review.quality >= 4).length,
      weakHits: (memory.reviews || []).filter(review => review.quality < 3).length,
      weakCards: weakCards.length,
    },
    weakCards,
  };
}

function assetResponse(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const publicAsset = path.join(PUBLIC_DIR, path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ""));
  if (publicAsset.startsWith(PUBLIC_DIR) && fs.existsSync(publicAsset) && fs.statSync(publicAsset).isFile()) {
    const ext = path.extname(publicAsset).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    fs.createReadStream(publicAsset).pipe(res);
    return true;
  }

  const raw = decodeURIComponent(req.url.replace(/^\/assets\//, ""));
  const safeRoot = ROOT;
  const requested = path.resolve(ROOT, raw.replace(/^Users\/[^/]+\//, ""));
  if (!requested.startsWith(safeRoot) || !fs.existsSync(requested)) {
    sendJson(res, { error: "Asset not found" }, 404);
    return true;
  }

  const ext = path.extname(requested).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(requested).pipe(res);
  return true;
}

async function api(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "GET" && url.pathname === "/api/auth") {
    sendJson(res, { authenticated: isAuthenticated(req), passwordEnabled: Boolean(LOCAL_ACCESS_PASSWORD) });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/login") {
    const body = await readBody(req);
    if (!LOCAL_ACCESS_PASSWORD) {
      sendJson(res, { ok: true, passwordEnabled: false });
      return;
    }
    if (String(body.password || "") !== LOCAL_ACCESS_PASSWORD) {
      sendJson(res, { error: "Password is incorrect" }, 401);
      return;
    }
    sendJsonWithHeaders(res, { ok: true }, 200, { "Set-Cookie": makeSessionCookie() });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/logout") {
    sendJsonWithHeaders(res, { ok: true }, 200, {
      "Set-Cookie": `${AUTH_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
    });
    return;
  }

  if (!isAuthenticated(req)) {
    sendJson(res, { error: "Authentication required" }, 401);
    return;
  }

  const cards = readJson(CARDS_FILE, []);
  const memory = readJson(MEMORY_FILE, { cards: {}, reviews: [] });
  const settings = readJson(SETTINGS_FILE, { maxNewPerDay: 20, maxReviewPerDay: 80 });

  if (req.method === "GET" && url.pathname === "/api/summary") {
    const now = Date.now();
    let learned = 0;
    let review = 0;
    let fresh = 0;
    let weak = 0;
    for (const card of cards) {
      const status = memory.cards[card.id];
      if (!status) fresh += 1;
      else if (status.nextReviewDate <= now) review += 1;
      else learned += 1;
      if (status?.isWeak) weak += 1;
    }
    sendJson(res, { total: cards.length, fresh, review, learned, weak, settings });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/decks") {
    sendJson(res, deckReport(cards));
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/cards") {
    sendJson(res, queryCards(cards, url));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/cards/seed") {
    const staticCards = readJson(path.join(PUBLIC_DIR, "data", "cards.json"), []);
    writeJson(CARDS_FILE, staticCards.map(normalizeCard));
    sendJson(res, { imported: staticCards.length });
    return;
  }

  if ((req.method === "POST" || req.method === "PUT") && url.pathname === "/api/cards") {
    const body = await readBody(req);
    const incoming = Array.isArray(body)
      ? body
      : Array.isArray(body.cards)
        ? body.cards
        : [body];
    const imported = upsertCards(cards, incoming, {
      preserveExistingText: body.preserveExistingText,
    });
    writeJson(CARDS_FILE, cards);
    sendJson(res, { ok: true, imported });
    return;
  }

  if (req.method === "DELETE" && url.pathname === "/api/cards") {
    const body = await readBody(req);
    const id = String(body.id || "");
    const nextCards = cards.filter(card => card.id !== id);
    if (nextCards.length === cards.length) {
      sendJson(res, { error: "Card not found" }, 404);
      return;
    }
    writeJson(CARDS_FILE, nextCards);
    sendJson(res, { ok: true, deleted: id });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/session") {
    const deck = url.searchParams.get("deck");
    const pool = filterDeck(cards, deck);
    const weak = pool.filter(card => memory.cards[card.id]?.isWeak);
    const weakDue = dueCards(weak, memory, { maxNewPerDay: 0, maxReviewPerDay: settings.maxReviewPerDay });
    const normalDue = dueCards(pool, memory, settings);
    const seen = new Set();
    const session = [...weakDue, ...normalDue].filter(card => {
      if (seen.has(card.id)) return false;
      seen.add(card.id);
      return true;
    });
    sendJson(res, session);
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/weak-cards") {
    const weak = cards
      .filter(card => memory.cards[card.id]?.isWeak)
      .map(card => ({ ...card, memory: memory.cards[card.id] }));
    sendJson(res, weak);
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/progress") {
    sendJson(res, progressReport(cards, memory));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/review") {
    const body = await readBody(req);
    const card = cards.find(item => item.id === body.cardId);
    if (!card) {
      sendJson(res, { error: "Card not found" }, 404);
      return;
    }
    const quality = Number(body.quality);
    if (!Number.isFinite(quality) || quality < 1 || quality > 5) {
      sendJson(res, { error: "Quality must be 1-5" }, 400);
      return;
    }
    const next = calculateNextStatus(memory.cards[card.id], quality);
    memory.cards[card.id] = next;
    memory.reviews.push({
      id: crypto.randomUUID(),
      cardId: card.id,
      quality,
      at: Date.now(),
      note: body.note || "",
    });
    writeJson(MEMORY_FILE, memory);
    sendJson(res, next);
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/export") {
    sendJson(res, { memory, settings });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/settings") {
    const body = await readBody(req);
    const next = {
      maxNewPerDay: Math.max(1, Math.min(500, Number(body.maxNewPerDay) || settings.maxNewPerDay)),
      maxReviewPerDay: Math.max(1, Math.min(1000, Number(body.maxReviewPerDay) || settings.maxReviewPerDay)),
    };
    writeJson(SETTINGS_FILE, next);
    sendJson(res, next);
    return;
  }

  sendJson(res, { error: "Not found" }, 404);
}

function staticResponse(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let requested = url.pathname === "/" ? "/index.html" : url.pathname;
  if (requested === "/manage") requested = "/manage.html";
  if (requested === "/data/cards.json" && !isAuthenticated(req)) {
    sendJson(res, { error: "Authentication required" }, 401);
    return;
  }
  requested = path.normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const file = path.join(PUBLIC_DIR, requested);
  if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    sendJson(res, { error: "Not found" }, 404);
    return;
  }
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

ensureFile(CARDS_FILE, []);
ensureFile(MEMORY_FILE, { cards: {}, reviews: [] });
ensureFile(SETTINGS_FILE, { maxNewPerDay: 20, maxReviewPerDay: 80 });

const server = http.createServer((req, res) => {
  if (req.url.startsWith("/api/")) {
    api(req, res).catch(error => sendJson(res, { error: error.message }, 500));
    return;
  }
  if (req.url.startsWith("/assets/")) {
    assetResponse(req, res);
    return;
  }
  staticResponse(req, res);
});

const port = Number(process.env.PORT) || 4173;
server.listen(port, "127.0.0.1", () => {
  console.log(`Luckee App V2 running at http://127.0.0.1:${port}`);
});
