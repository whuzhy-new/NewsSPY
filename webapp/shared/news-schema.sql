PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS pool_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS news (
  uid TEXT PRIMARY KEY,
  newsID TEXT NOT NULL, title TEXT NOT NULL, translated_title TEXT NOT NULL,
  media TEXT NOT NULL, publish_time TEXT NOT NULL, body TEXT NOT NULL,
  translated_body TEXT NOT NULL, news_img TEXT NOT NULL, url TEXT NOT NULL,
  canonical_url TEXT NOT NULL UNIQUE,
  classification_status TEXT NOT NULL DEFAULT 'pending' CHECK(classification_status IN ('pending','classified','manual')),
  classification_error TEXT NOT NULL DEFAULT '', classification_model TEXT NOT NULL DEFAULT '',
  classified_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS news_categories (
  uid TEXT NOT NULL REFERENCES news(uid) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK(category IN ('global','china','taiwan','finance','ai')),
  PRIMARY KEY (uid, category)
);
CREATE TABLE IF NOT EXISTS news_aliases (
  alias TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES news(uid) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS invalid_news (
  file TEXT NOT NULL, row_number INTEGER NOT NULL, payload TEXT NOT NULL,
  PRIMARY KEY(file, row_number)
);
CREATE INDEX IF NOT EXISTS news_published ON news(publish_time DESC, uid);
CREATE INDEX IF NOT EXISTS news_pending ON news(classification_status, publish_time DESC);
CREATE INDEX IF NOT EXISTS category_news ON news_categories(category, uid);
