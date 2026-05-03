const DEFAULT_SETTINGS = { maxNewPerDay: 20, maxReviewPerDay: 80 };
const AUTH_COOKIE = "luckee_auth";
const SESSION_DAYS = 30;

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const pathname = url.pathname;

  try {
    if (request.method === "GET" && pathname === "/api/auth") {
      return json({ authenticated: await isAuthenticated(request, env) });
    }

    if (request.method === "POST" && pathname === "/api/login") {
      const body = await request.json();
      const password = getAccessPassword(env);
      if (!password) return json({ error: "ACCESS_PASSWORD is not configured" }, 500);
      if (String(body.password || "") !== password) {
        return json({ error: "Password is incorrect" }, 401);
      }
      const cookie = await makeSessionCookie(env);
      return json({ ok: true }, 200, { "Set-Cookie": cookie });
    }

    if (request.method === "POST" && pathname === "/api/logout") {
      return json({ ok: true }, 200, {
        "Set-Cookie": `${AUTH_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
      });
    }

    if (!(await isAuthenticated(request, env))) {
      return json({ error: "Authentication required" }, 401);
    }

    const cards = await loadCards(request, env);
    const settings = await getSettings(env);

    if (request.method === "GET" && pathname === "/api/summary") {
      const memory = await getMemoryMap(env);
      return json(summaryReport(cards, memory, settings));
    }

    if (request.method === "GET" && pathname === "/api/decks") {
      return json(deckReport(cards));
    }

    if (request.method === "GET" && pathname === "/api/cards") {
      return json(queryCards(cards, url));
    }

    if (request.method === "POST" && pathname === "/api/cards/seed") {
      const staticCards = await loadStaticCards(request, env);
      await replaceAllCards(env, staticCards.map(normalizeCard));
      return json({ imported: staticCards.length });
    }

    if ((request.method === "POST" || request.method === "PUT") && pathname === "/api/cards") {
      const body = await request.json();
      const incoming = Array.isArray(body)
        ? body
        : Array.isArray(body.cards)
          ? body.cards
          : [body];
      const imported = await upsertCards(env, cards, incoming, {
        preserveExistingText: body.preserveExistingText,
      });
      return json({ ok: true, imported });
    }

    if (request.method === "DELETE" && pathname === "/api/cards") {
      const body = await request.json();
      const id = String(body.id || "");
      if (!id) return json({ error: "Card id is required" }, 400);
      await env.DB.prepare("DELETE FROM cards WHERE id = ?").bind(id).run();
      return json({ ok: true, deleted: id });
    }

    if (request.method === "GET" && pathname === "/api/session") {
      const memory = await getMemoryMap(env);
      const deck = url.searchParams.get("deck");
      const pool = filterDeck(cards, deck);
      const weak = pool.filter(card => memory[card.id]?.isWeak);
      const weakDue = dueCards(weak, memory, { maxNewPerDay: 0, maxReviewPerDay: settings.maxReviewPerDay });
      const normalDue = dueCards(pool, memory, settings);
      const seen = new Set();
      return json([...weakDue, ...normalDue].filter(card => {
        if (seen.has(card.id)) return false;
        seen.add(card.id);
        return true;
      }));
    }

    if (request.method === "GET" && pathname === "/api/weak-cards") {
      const memory = await getMemoryMap(env);
      return json(cards
        .filter(card => memory[card.id]?.isWeak)
        .map(card => ({ ...card, memory: memory[card.id] })));
    }

    if (request.method === "GET" && pathname === "/api/progress") {
      const memory = await getFullMemory(env);
      return json(progressReport(cards, memory));
    }

    if (request.method === "POST" && pathname === "/api/review") {
      const body = await request.json();
      const card = cards.find(item => item.id === body.cardId);
      if (!card) return json({ error: "Card not found" }, 404);

      const quality = Number(body.quality);
      if (!Number.isFinite(quality) || quality < 1 || quality > 5) {
        return json({ error: "Quality must be 1-5" }, 400);
      }

      const previous = await getCardMemory(env, card.id);
      const next = calculateNextStatus(previous, quality);
      await saveReview(env, card.id, quality, body.note || "", next);
      return json(next);
    }

    if (request.method === "GET" && pathname === "/api/export") {
      const memory = await getFullMemory(env);
      return json({ memory, settings });
    }

    if (request.method === "POST" && pathname === "/api/settings") {
      const body = await request.json();
      const next = {
        maxNewPerDay: Math.max(1, Math.min(500, Number(body.maxNewPerDay) || settings.maxNewPerDay)),
        maxReviewPerDay: Math.max(1, Math.min(1000, Number(body.maxReviewPerDay) || settings.maxReviewPerDay)),
      };
      await saveSettings(env, next);
      return json(next);
    }

    return json({ error: "Not found" }, 404);
  } catch (error) {
    return json({ error: error.message }, 500);
  }
}

async function loadCards(request, env) {
  if (!env.DB) throw new Error("D1 binding DB is missing");
  try {
    const { results } = await env.DB.prepare("SELECT json FROM cards ORDER BY sort_order, id").all();
    if (results?.length) return results.map(row => JSON.parse(row.json));
  } catch (error) {
    if (!String(error.message || "").includes("no such table")) throw error;
  }
  return loadStaticCards(request, env);
}

async function loadStaticCards(request, env) {
  const cardsUrl = new URL("/data/cards.json", request.url);
  const response = await env.ASSETS.fetch(cardsUrl);
  if (!response.ok) throw new Error("cards.json not found in public/data");
  return response.json();
}

function makeCardId(card) {
  const raw = [
    card.deck || "deck",
    card.source || "",
    card.page || "",
    card.question || "",
  ].join("|");
  const text = new TextEncoder().encode(raw);
  let hash = 2166136261;
  for (const byte of text) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return `card-${(hash >>> 0).toString(16)}`;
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
      filtered = filtered.filter(card => [
        card.id,
        card.question,
        card.answer,
        card.mnemonic,
        card.chapter,
        card.section,
        card.deck,
        card.deckTitle,
      ].join("\n").toLowerCase().includes(q));
    }
  }

  const total = filtered.length;
  const start = (page - 1) * limit;
  return { cards: filtered.slice(start, start + limit), total, page, limit };
}

async function replaceAllCards(env, cards) {
  await env.DB.prepare("DELETE FROM cards").run();
  await upsertCards(env, [], cards);
}

async function upsertCards(env, existingCards, incoming, options = {}) {
  const preserveExistingText = Boolean(options.preserveExistingText);
  const existing = new Map(existingCards.map(card => [card.id, card]));
  const statements = [];
  let imported = 0;

  for (const raw of incoming) {
    const next = normalizeCard(raw);
    const prior = existing.get(next.id);
    const card = prior && preserveExistingText
      ? {
          ...prior,
          ...next,
          question: prior.question,
          answer: prior.answer,
          mnemonic: prior.mnemonic,
        }
      : { ...(prior || {}), ...next };
    statements.push(env.DB.prepare(`
      INSERT OR REPLACE INTO cards (id, deck, deck_title, json, updated_at, sort_order)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      card.id,
      card.deck || "",
      card.deckTitle || "",
      JSON.stringify(card),
      Date.now(),
      Number(card.sourceOrder || card.page || imported),
    ));
    imported += 1;
  }

  if (statements.length) await env.DB.batch(statements);
  return imported;
}

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function getAccessPassword(env) {
  return env.ACCESS_PASSWORD || "";
}

function getSigningSecret(env) {
  return env.ACCESS_SESSION_SECRET || env.ACCESS_PASSWORD || "";
}

function getCookie(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const found = cookie.split(";").map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return found ? decodeURIComponent(found.slice(name.length + 1)) : "";
}

async function makeSessionCookie(env) {
  const issuedAt = Date.now();
  const signature = await signSession(env, String(issuedAt));
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  return `${AUTH_COOKIE}=${encodeURIComponent(`${issuedAt}.${signature}`)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

async function isAuthenticated(request, env) {
  const password = getAccessPassword(env);
  if (!password) return false;
  const raw = getCookie(request, AUTH_COOKIE);
  const [issuedAt, signature] = raw.split(".");
  if (!issuedAt || !signature) return false;
  const age = Date.now() - Number(issuedAt);
  if (!Number.isFinite(age) || age < 0 || age > SESSION_DAYS * 24 * 60 * 60 * 1000) return false;
  const expected = await signSession(env, issuedAt);
  return timingSafeEqual(signature, expected);
}

async function signSession(env, value) {
  const secret = getSigningSecret(env);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(value));
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left, right) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let index = 0; index < left.length; index += 1) {
    diff |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return diff === 0;
}

async function getSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings").all();
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of results || []) {
    settings[row.key] = Number(row.value);
  }
  return settings;
}

async function saveSettings(env, settings) {
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('maxNewPerDay', ?)").bind(String(settings.maxNewPerDay)),
    env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('maxReviewPerDay', ?)").bind(String(settings.maxReviewPerDay)),
  ]);
}

async function getMemoryMap(env) {
  const { results } = await env.DB.prepare("SELECT * FROM card_memory").all();
  const memory = {};
  for (const row of results || []) {
    memory[row.card_id] = rowToMemory(row);
  }
  return memory;
}

async function getCardMemory(env, cardId) {
  const row = await env.DB.prepare("SELECT * FROM card_memory WHERE card_id = ?").bind(cardId).first();
  return row ? rowToMemory(row) : null;
}

async function getFullMemory(env) {
  const [cardRows, reviewRows] = await Promise.all([
    env.DB.prepare("SELECT * FROM card_memory").all(),
    env.DB.prepare("SELECT * FROM reviews ORDER BY at ASC").all(),
  ]);
  const cards = {};
  for (const row of cardRows.results || []) {
    cards[row.card_id] = rowToMemory(row);
  }
  const reviews = (reviewRows.results || []).map(row => ({
    id: row.id,
    cardId: row.card_id,
    quality: row.quality,
    at: row.at,
    note: row.note || "",
  }));
  return { cards, reviews };
}

function rowToMemory(row) {
  return {
    repetition: row.repetition,
    interval: row.interval_days,
    efactor: row.efactor,
    lapses: row.lapses,
    successStreak: row.success_streak,
    isWeak: Boolean(row.is_weak),
    lastQuality: row.last_quality,
    lastReviewedAt: row.last_reviewed_at,
    nextReviewDate: row.next_review_date,
  };
}

async function saveReview(env, cardId, quality, note, memory) {
  const reviewId = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(`
      INSERT OR REPLACE INTO card_memory
      (card_id, repetition, interval_days, efactor, lapses, success_streak, is_weak, last_quality, last_reviewed_at, next_review_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      cardId,
      memory.repetition,
      memory.interval,
      memory.efactor,
      memory.lapses,
      memory.successStreak,
      memory.isWeak ? 1 : 0,
      memory.lastQuality,
      memory.lastReviewedAt,
      memory.nextReviewDate,
    ),
    env.DB.prepare("INSERT INTO reviews (id, card_id, quality, at, note) VALUES (?, ?, ?, ?, ?)")
      .bind(reviewId, cardId, quality, Date.now(), note),
  ]);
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

function dueCards(cards, memory, settings) {
  const now = Date.now();
  const review = [];
  const fresh = [];

  for (const card of cards) {
    const status = memory[card.id];
    if (!status) fresh.push(card);
    else if (status.nextReviewDate <= now) review.push(card);
  }

  review.sort((a, b) => (memory[a.id]?.nextReviewDate || 0) - (memory[b.id]?.nextReviewDate || 0));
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

function summaryReport(cards, memory, settings) {
  const now = Date.now();
  let learned = 0;
  let review = 0;
  let fresh = 0;
  let weak = 0;
  for (const card of cards) {
    const status = memory[card.id];
    if (!status) fresh += 1;
    else if (status.nextReviewDate <= now) review += 1;
    else learned += 1;
    if (status?.isWeak) weak += 1;
  }
  return { total: cards.length, fresh, review, learned, weak, settings };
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
