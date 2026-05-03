CREATE TABLE IF NOT EXISTS card_memory (
  card_id TEXT PRIMARY KEY,
  repetition INTEGER NOT NULL DEFAULT 0,
  interval_days REAL NOT NULL DEFAULT 0,
  efactor REAL NOT NULL DEFAULT 2.5,
  lapses INTEGER NOT NULL DEFAULT 0,
  success_streak INTEGER NOT NULL DEFAULT 0,
  is_weak INTEGER NOT NULL DEFAULT 0,
  last_quality INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at INTEGER,
  next_review_date INTEGER
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL,
  quality INTEGER NOT NULL,
  at INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_reviews_at ON reviews(at);
CREATE INDEX IF NOT EXISTS idx_reviews_card_id ON reviews(card_id);
CREATE INDEX IF NOT EXISTS idx_card_memory_next_review ON card_memory(next_review_date);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES ('maxNewPerDay', '20');
INSERT OR IGNORE INTO settings (key, value) VALUES ('maxReviewPerDay', '80');

CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY,
  deck TEXT NOT NULL DEFAULT '',
  deck_title TEXT NOT NULL DEFAULT '',
  json TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  sort_order REAL NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_cards_deck ON cards(deck);
CREATE INDEX IF NOT EXISTS idx_cards_sort_order ON cards(sort_order);
