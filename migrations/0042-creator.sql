-- Creator (closed): Media Kit, Deals and Weekly Coach for people who earn from their audience. Run ONCE:  npm run db:migrate:creator
--   creator_pass: who has it and until when (like lab_pass). An admin switches it on (admin → user → Creator); a payment writes the same row.
--   plans 'creator' = the add-on bought on top of an active Pro; 'pro-creator' = Pro and Creator in one payment. Both stay OFF (not active,
--   not public) until you switch them on in /admin → Plans; the prices below are placeholders to be set there.
CREATE TABLE IF NOT EXISTS creator_pass (
  user_id             TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status              TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  current_period_end  INTEGER,                                                  -- NULL = no end date (granted by hand)
  provider            TEXT    NOT NULL DEFAULT 'manual',
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
);
-- The media kit: one page per person, public at /kit/<slug> only while `published` is 1 (and the pass is active).
CREATE TABLE IF NOT EXISTS creator_kits (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  slug        TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  title       TEXT    NOT NULL DEFAULT '',
  tagline     TEXT    NOT NULL DEFAULT '',
  bio         TEXT    NOT NULL DEFAULT '',
  niche       TEXT    NOT NULL DEFAULT '',
  email       TEXT    NOT NULL DEFAULT '',                                      -- the contact shown on the page (not the account e-mail)
  accent      TEXT    NOT NULL DEFAULT '#6366f1',
  rates       TEXT    NOT NULL DEFAULT '[]',                                    -- JSON [{label, price, note}]
  show        TEXT    NOT NULL DEFAULT '{}',                                    -- JSON {followers, reach, engagement, posts, top}
  top_posts   TEXT    NOT NULL DEFAULT '[]',                                    -- JSON [post ids chosen as highlights]
  published   INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
-- Brand deals: a pipeline with deliverables. `token` opens the read-only page for the brand (/deal/<token>).
CREATE TABLE IF NOT EXISTS creator_deals (
  id            TEXT    PRIMARY KEY,
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  brand         TEXT    NOT NULL,
  contact       TEXT    NOT NULL DEFAULT '',
  title         TEXT    NOT NULL DEFAULT '',
  stage         TEXT    NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead', 'negotiating', 'agreed', 'producing', 'published', 'paid', 'lost')),
  value_cents   INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  currency      TEXT    NOT NULL DEFAULT 'USD',
  due_at        INTEGER,
  notes         TEXT    NOT NULL DEFAULT '',
  deliverables  TEXT    NOT NULL DEFAULT '[]',                                  -- JSON [{id, text, done, postId?}]
  token         TEXT    NOT NULL UNIQUE,
  share         INTEGER NOT NULL DEFAULT 0 CHECK (share IN (0, 1)),
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_creator_deals_user ON creator_deals(user_id, stage);
-- The Weekly Coach: the plan of one week, kept so it can be opened again.
CREATE TABLE IF NOT EXISTS creator_weeks (
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start  TEXT    NOT NULL,                                                 -- the Monday, YYYY-MM-DD
  plan        TEXT    NOT NULL DEFAULT '{}',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, week_start)
);
INSERT OR IGNORE INTO plans (id, kind, name, tagline, price_cents, features, limits, cta_label, is_public, is_active, sort) VALUES
  ('creator', 'addon', 'Creator', 'For people who earn from their audience: a media kit, a brand deals pipeline and a weekly plan.', 799,
   '["Media Kit: a public page with live numbers and your rates","Deals: pipeline, deliverables and a brand report link","Weekly Coach: a plan for the week from your own results"]',
   '{}', 'Add Creator', 0, 0, 64),
  ('pro-creator', 'plan', 'Pro + Creator', 'Pro Dashboard and Creator in one payment.', 2099,
   '["Everything in Pro Dashboard: 1,000 posts a month, unlimited channels","Everything in Creator: media kit, deals, weekly coach"]',
   '{"postsPerMonth":1000,"aiCredits":30,"storageMb":100,"overagePostUsd":0.015,"overageAiPostUsd":0.045}', 'Get Pro + Creator', 0, 0, 65);
