-- Vane — D1 schema (SQLite)
-- Apply:  npx wrangler d1 execute vane-db --file=./schema.sql            (local: add --local)
-- Timestamps are unix epoch seconds (UTC).

PRAGMA foreign_keys = ON;

-- ───────────────────────── Waitlist ─────────────────────────
CREATE TABLE IF NOT EXISTS waitlist (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Users ─────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id                  TEXT    PRIMARY KEY,                  -- uuid
  email               TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash       TEXT,                                 -- null if passwordless / OAuth
  name                TEXT,
  timezone            TEXT    NOT NULL DEFAULT 'UTC',
  plan                TEXT    NOT NULL DEFAULT 'free'
                      CHECK (plan IN ('free', 'pro')),
  stripe_customer_id  TEXT,
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Sign in with GitHub / Google ─────────────────────────
-- One row = one provider account linked to a user (the provider's stable id, never the email, identifies the person)
CREATE TABLE IF NOT EXISTS oauth_identities (
  provider    TEXT    NOT NULL CHECK (provider IN ('github', 'google')),
  subject     TEXT    NOT NULL,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS idx_oauth_user ON oauth_identities(user_id);

-- ───────────────────────── Channels ─────────────────────────
-- One row = one connected destination (Telegram chat, Bluesky / Mastodon / Threads account, X account, LinkedIn profile, webhook URL).
-- 'vane' is the author's own public profile: made for you when the profile is switched on, nothing is sent anywhere (see lib/profileposts.ts).
-- A database created before 'bluesky' existed has the older CHECK: run `npm run db:migrate:networks` once (see migrations/).
CREATE TABLE IF NOT EXISTS channels (
  id           TEXT    PRIMARY KEY,                         -- uuid
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type         TEXT    NOT NULL
               CHECK (type IN ('telegram', 'x', 'linkedin', 'webhook', 'bluesky', 'mastodon', 'threads', 'discord', 'devto', 'reddit', 'facebook', 'instagram', 'pinterest', 'slack', 'hashnode', 'vane')),
  name         TEXT    NOT NULL,                            -- display label, e.g. "@vane_dev"
  credentials  TEXT    NOT NULL,                            -- JSON, encrypted at app level (tokens, chat_id, url, secret)
  is_active    INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_channels_user ON channels(user_id);

-- ───────────────────────── Posts ─────────────────────────
-- One row = one delivery to one channel.
-- A multi-channel post shares a group_id, so the UI can show it as one item.
CREATE TABLE IF NOT EXISTS posts (
  id            TEXT    PRIMARY KEY,                        -- uuid
  group_id      TEXT    NOT NULL,
  user_id       TEXT    NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  channel_id    TEXT    NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  content       TEXT    NOT NULL,
  media_keys    TEXT    NOT NULL DEFAULT '[]',              -- JSON array of R2 object keys
  scheduled_at  INTEGER NOT NULL,                           -- when to publish
  status        TEXT    NOT NULL DEFAULT 'scheduled'
                CHECK (status IN ('draft', 'scheduled', 'processing', 'sent', 'failed', 'cancelled')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  external_id   TEXT,                                       -- id of the post on the remote network
  error         TEXT,
  sent_at       INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
-- The cron worker runs every minute: this index makes "what is due?" an index range scan.
CREATE INDEX IF NOT EXISTS idx_posts_due   ON posts(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_posts_user  ON posts(user_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_posts_group ON posts(group_id);

-- ───────────────────────── Logs ─────────────────────────
CREATE TABLE IF NOT EXISTS logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT    REFERENCES users(id)    ON DELETE CASCADE,
  post_id     TEXT    REFERENCES posts(id)    ON DELETE CASCADE,
  channel_id  TEXT    REFERENCES channels(id) ON DELETE SET NULL,
  level       TEXT    NOT NULL DEFAULT 'info'
              CHECK (level IN ('debug', 'info', 'warn', 'error')),
  event       TEXT    NOT NULL,                             -- e.g. 'post.sent', 'post.failed', 'cron.tick'
  message     TEXT,
  meta        TEXT,                                         -- JSON
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_logs_post ON logs(post_id);
CREATE INDEX IF NOT EXISTS idx_logs_user ON logs(user_id, created_at);

-- ───────────────────────── Sessions (stage 3) ─────────────────────────
-- The browser holds a random token in an HttpOnly cookie; we store only its SHA-256,
-- so a leaked database can't be replayed as live sessions.
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT    PRIMARY KEY,                          -- sha256 hex of the cookie token
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent  TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp  ON sessions(expires_at);

-- ───────────────────────── Rate limits (stage 3) ─────────────────────────
-- Tiny fixed-window counters: login brute force, signup spam, upload spam.
CREATE TABLE IF NOT EXISTS rate_limits (
  key       TEXT    PRIMARY KEY,                            -- e.g. 'login:em:a@b.co', 'reg:1.2.3.4'
  count     INTEGER NOT NULL,
  reset_at  INTEGER NOT NULL
);

-- ───────────────────────── Telegram ownership proof (Quick Connect) ─────────────────────────
-- The shared Vane bot is admin in MANY channels, so "the bot can post there" does not prove the
-- Vane user owns the channel. The user must post a one-time code in it (only admins can); the bot
-- sees it through its webhook and marks the row verified.
CREATE TABLE IF NOT EXISTS telegram_verifications (
  id          TEXT    PRIMARY KEY,                          -- uuid
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id     TEXT    NOT NULL,                             -- canonical numeric id (from getChat)
  chat_title  TEXT,
  chat_type   TEXT    NOT NULL,
  code        TEXT    NOT NULL UNIQUE,                      -- 'VANE-XXXXXXXX'
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at  INTEGER NOT NULL,
  verified_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tgv_user ON telegram_verifications(user_id);
CREATE INDEX IF NOT EXISTS idx_tgv_lookup ON telegram_verifications(chat_id, code);

-- Quick Connect without a code in the channel (migrations/0018-telegram-link.sql)
-- Quick Connect without posting a code in the channel.
-- telegram_link_codes: a one-time payload for t.me/<bot>?start=<code> (15 minutes). Pressing Start in the bot ties
--   that Telegram account to the Vane account (telegram_accounts).
-- telegram_accounts: which Telegram account belongs to which Vane account. When that account adds the shared bot to a
--   channel as an administrator, Telegram itself tells the bot who added it (my_chat_member), so the channel is proven
--   to be theirs without any message in the channel. The proof is stored as a verified telegram_verifications row.
CREATE TABLE IF NOT EXISTS telegram_link_codes (
  code        TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tglc_user ON telegram_link_codes(user_id);

CREATE TABLE IF NOT EXISTS telegram_accounts (
  user_id      TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tg_user_id   TEXT    NOT NULL UNIQUE,                    -- Telegram's numeric user id (can exceed 2^31, kept as text)
  tg_username  TEXT,
  linked_at    INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Email verification (6-digit codes) ─────────────────────────
-- A code is needed (a) to finish signing up and (b) to sign in after more than 3 days away.
-- It is enforced only when RESEND_API_KEY + EMAIL_FROM are set (see README), and it lives in NEW
-- tables: SQLite has no "ADD COLUMN IF NOT EXISTS", so touching `users` would break re-running this file.
--   signup : the account does not exist yet. `payload` holds the pending sign-up and the users row is
--            created only once the right code is entered.
--   login  : the password was already right; the code is the second step.
CREATE TABLE IF NOT EXISTS email_verifications (
  email       TEXT    NOT NULL COLLATE NOCASE,
  purpose     TEXT    NOT NULL CHECK (purpose IN ('signup', 'login')),
  code_hash   TEXT    NOT NULL,                             -- HMAC of the code; the code itself is never stored
  payload     TEXT,                                         -- signup only: JSON { passwordHash, name, timezone }
  attempts    INTEGER NOT NULL DEFAULT 0,                   -- wrong guesses against the current code
  created_at  INTEGER NOT NULL,                             -- when the current code was sent (resend cooldown)
  expires_at  INTEGER NOT NULL,                             -- the code stops working here
  PRIMARY KEY (email, purpose)
);
CREATE INDEX IF NOT EXISTS idx_email_ver_exp ON email_verifications(expires_at);

-- When each user was last active, to spot accounts nobody has opened for more than 3 days.
CREATE TABLE IF NOT EXISTS user_activity (
  user_id       TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_seen_at  INTEGER NOT NULL
);

-- ───────────────────────── Public API: subscriptions, keys, metering (API part 1) ─────────────────────────
-- documentation/ECONOMY_AND_FINANCE.md §2 (plans) and §6 (key scoping). Only NEW tables: `users` is never altered (see the note above).

-- One row per user: what they pay for. No row = the Free Trial. (An existing database still has the old
-- CHECK on `plan`: run scripts/migrations/001-subscriptions-any-plan.sql once to allow custom plans.)
-- A paid row whose period has ended (or that is not 'active') is treated as the Free Trial until a payment renews it.
-- A library allowance set by hand for one account (MB); no row = the plan's own storage limit applies
CREATE TABLE IF NOT EXISTS user_storage_limits (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  storage_mb  INTEGER NOT NULL CHECK (storage_mb >= 0),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Over the library allowance since: the account has 3 days to delete files, then its newest uploads are removed (worker/src/storage.ts)
CREATE TABLE IF NOT EXISTS storage_overages (
  user_id  TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  since    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
  user_id             TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan                TEXT    NOT NULL DEFAULT 'free',                                  -- a plans.id (free / api / pro / any plan made in /admin)
  api_addon           INTEGER NOT NULL DEFAULT 0 CHECK (api_addon IN (0, 1)),   -- Pro + API Add-on (+180 API posts)
  status              TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  current_period_end  INTEGER,                                                  -- NULL = no expiry (granted by hand)
  overage_enabled     INTEGER NOT NULL DEFAULT 0 CHECK (overage_enabled IN (0, 1)),  -- 0: over quota -> 402; 1: bill per post
  overage_cap_micro_usd INTEGER NOT NULL DEFAULT 20000000,                   -- monthly ceiling for extra use ($20); at it extra use is refused
  provider            TEXT    NOT NULL DEFAULT 'manual',                        -- 'manual' | 'monobank' | 'crypto'
  provider_ref        TEXT,
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
);

-- API keys. Only the SHA-256 of a key is stored; the key itself is shown once, when it is created.
--   scope: 'post' -> cpost_… keys (text/media endpoints)   'video' -> cvid_… keys (Video Engine, later)
--   mode:  'live' -> real posts, counted against the quota   'test' -> answers are simulated, nothing is posted or counted
CREATE TABLE IF NOT EXISTS api_keys (
  id            TEXT    PRIMARY KEY,                                            -- uuid
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,                                               -- label, e.g. "Make.com"
  scope         TEXT    NOT NULL CHECK (scope IN ('post', 'video')),
  mode          TEXT    NOT NULL CHECK (mode IN ('live', 'test')),
  key_hash      TEXT    NOT NULL UNIQUE,                                        -- sha256 hex of the whole key
  hint          TEXT    NOT NULL,                                               -- last 4 characters, to recognise a key in the list
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  last_used_at  INTEGER,
  revoked_at    INTEGER,
  integration   TEXT                                                            -- where the owner uses it: claude | chatgpt | make | zapier | wordpress | api (NULL = not said: guessed from the name / the client)
);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);

-- Metered usage per user and period ('lifetime' for the Free Trial, 'YYYY-MM' (UTC) for paid plans).
-- Quota checks are ONE conditional upsert on this row, so two parallel requests can never both take the last unit.
-- ai_* columns are used by the AI endpoints (a later part).
CREATE TABLE IF NOT EXISTS usage_counters (
  user_id            TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period             TEXT    NOT NULL,
  api_posts          INTEGER NOT NULL DEFAULT 0,
  ui_posts           INTEGER NOT NULL DEFAULT 0,
  ai_posts           INTEGER NOT NULL DEFAULT 0,       -- how many of the API posts were AI-generated
  ai_generations     INTEGER NOT NULL DEFAULT 0,
  overage_posts      INTEGER NOT NULL DEFAULT 0,       -- posts beyond the quota (only when overage_enabled)
  overage_micro_usd  INTEGER NOT NULL DEFAULT 0,       -- what those cost, in millionths of a dollar ($0.03 = 30000)
  updated_at         INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, period)
);

-- Audit trail of every metered API call (also what an invoice is built from).
CREATE TABLE IF NOT EXISTS usage_logs (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  api_key_id      TEXT    REFERENCES api_keys(id) ON DELETE SET NULL,
  source          TEXT    NOT NULL CHECK (source IN ('api', 'ui')),
  kind            TEXT    NOT NULL CHECK (kind IN ('post', 'ai_post')),
  units           INTEGER NOT NULL DEFAULT 1,
  overage         INTEGER NOT NULL DEFAULT 0 CHECK (overage IN (0, 1)),
  cost_micro_usd  INTEGER NOT NULL DEFAULT 0,
  ref             TEXT,                                                         -- e.g. the post group id
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  refunded_at     INTEGER                                                       -- set when an extra charge was given back (nothing was delivered)
);
CREATE INDEX IF NOT EXISTS idx_usage_logs_user ON usage_logs(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_logs_open_overage ON usage_logs(created_at) WHERE kind = 'post' AND overage = 1 AND refunded_at IS NULL;

-- ───────────────────────── Vane Studio / Video Engine (a separate product with its own dashboard) ─────────────────────────
-- Vane Studio, ECONOMY_AND_FINANCE.md §2.5: $12.00 / month, sold and metered apart from Vane Post (Free / API / Pro).
-- The $40.00 Suite bundle (§2.6) is Post + Studio + Analytics Pro + AI Pass: it creates a row in EACH of their subscription tables.
-- That is why it gets its own tables: `subscriptions` and `users` are never touched, so this file stays re-runnable.

-- Who has the Video Engine. No row = no access. A row that is not 'active' or whose period has ended counts as no access.
CREATE TABLE IF NOT EXISTS video_subscriptions (
  user_id             TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status              TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  current_period_end  INTEGER,                                                  -- NULL = no expiry (granted by hand)
  provider            TEXT    NOT NULL DEFAULT 'manual',                        -- 'manual' | 'monobank' | 'crypto'
  provider_ref        TEXT,
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
);

-- The video library: one row = one video file in R2 (private; it is streamed to its owner, never public).
-- A row is created when an upload starts and becomes 'ready' when every chunk is in and the file has been checked.
CREATE TABLE IF NOT EXISTS videos (
  id                 TEXT    PRIMARY KEY,                                       -- uuid
  user_id            TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title              TEXT    NOT NULL,
  description        TEXT    NOT NULL DEFAULT '',
  tags               TEXT    NOT NULL DEFAULT '[]',                             -- JSON array of strings
  status             TEXT    NOT NULL DEFAULT 'uploading'
                     CHECK (status IN ('uploading', 'ready', 'failed')),
  r2_key             TEXT    NOT NULL UNIQUE,                                   -- 'videos/<user id>/<video id>.mp4'
  content_type       TEXT    NOT NULL CHECK (content_type IN ('video/mp4', 'video/quicktime')),
  size_bytes         INTEGER NOT NULL,                                          -- declared when the upload starts, verified when it ends
  part_size          INTEGER NOT NULL,                                          -- chunk size of this upload (all chunks but the last are exactly this)
  upload_id          TEXT,                                                      -- R2 multipart upload id; NULL once the upload is over
  upload_expires_at  INTEGER,                                                   -- an unfinished upload is thrown away after this
  error              TEXT,                                                      -- why a 'failed' video was rejected
  source             TEXT    NOT NULL CHECK (source IN ('ui', 'api')),
  created_at         INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at         INTEGER NOT NULL DEFAULT (unixepoch()),
  completed_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_videos_user ON videos(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_videos_upload_exp ON videos(status, upload_expires_at);

-- Chunks of an unfinished upload (what lets a broken upload resume). Deleted when the upload completes or is cancelled.
CREATE TABLE IF NOT EXISTS video_parts (
  video_id     TEXT    NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  part_number  INTEGER NOT NULL,                                                -- 1-based
  etag         TEXT    NOT NULL,                                                -- R2's receipt for the chunk, needed to assemble the file
  size_bytes   INTEGER NOT NULL,
  PRIMARY KEY (video_id, part_number)
);

-- ═════════════════════════════ Admin panel (/admin) ═════════════════════════════

-- ───────────────────────── Settings ─────────────────────────
-- Admin-editable switches (JSON-encoded values). Defaults live in code (lib/settings.ts).
CREATE TABLE IF NOT EXISTS settings (
  key         TEXT    PRIMARY KEY,
  value       TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Plans ─────────────────────────
-- Everything about money lives here and is edited in /admin: the landing page and the
-- limit checks both read this table. Amounts are integer minor units (cents).
--   kind    'plan'  → a card in the pricing grid
--           'addon' → the strip under the grid ({price} in tagline is replaced by the price)
--   limits  JSON the API engine enforces (lib/plans.ts reads it): channels, postsPerMonth (dashboard), postsLifetime (Free-style
--           trial), apiPostsPerMonth, aiCredits, apiAccess (1/0), overagePostUsd, overageAiPostUsd, seats;
--           a missing key or null = unlimited
--   is_public  shown on the landing page        is_active  can be given to users / bought
--   provider_refs  JSON map for the payment provider(s), e.g. {"monobank":"…","crypto":"…"}
CREATE TABLE IF NOT EXISTS plans (
  id                   TEXT    PRIMARY KEY,                 -- slug: 'free', 'pro', 'ultra'…
  kind                 TEXT    NOT NULL DEFAULT 'plan' CHECK (kind IN ('plan', 'addon')),
  name                 TEXT    NOT NULL,
  tagline              TEXT    NOT NULL DEFAULT '',
  badge                TEXT    NOT NULL DEFAULT '',
  price_cents          INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  compare_price_cents  INTEGER CHECK (compare_price_cents IS NULL OR compare_price_cents >= 0),
  yearly_price_cents   INTEGER CHECK (yearly_price_cents IS NULL OR yearly_price_cents >= 0),
  currency             TEXT    NOT NULL DEFAULT 'USD',
  interval             TEXT    NOT NULL DEFAULT 'month' CHECK (interval IN ('month', 'year', 'once')),
  trial_days           INTEGER NOT NULL DEFAULT 0 CHECK (trial_days >= 0),
  features             TEXT    NOT NULL DEFAULT '[]',
  limits               TEXT    NOT NULL DEFAULT '{}',
  cta_label            TEXT    NOT NULL DEFAULT 'Get started',
  highlight            INTEGER NOT NULL DEFAULT 0 CHECK (highlight IN (0, 1)),
  coming_soon          INTEGER NOT NULL DEFAULT 0 CHECK (coming_soon IN (0, 1)),
  is_public            INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  is_active            INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  sort                 INTEGER NOT NULL DEFAULT 100,
  provider_refs        TEXT    NOT NULL DEFAULT '{}',
  created_at           INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at           INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Seed = the plans from documentation/ECONOMY_AND_FINANCE.md. INSERT OR IGNORE: re-running this file never
-- overwrites what the admin has edited since.
INSERT OR IGNORE INTO plans (id, name, tagline, price_cents, features, limits, sort) VALUES
  ('free', 'Free Trial', 'No card required.', 0,
   '["30 posts in total","Up to 2 connected channels","10 free AI credits","Free AI utilities","10 MB media library","Try the dashboard and the API"]',
   '{"channels":2,"postsLifetime":30,"aiCredits":10,"storageMb":10,"apiAccess":1}', 10);
INSERT OR IGNORE INTO plans (id, name, tagline, price_cents, features, limits, sort) VALUES
  ('api', 'Developer API', 'A headless gateway for scripts and bots.', 799,
   '["REST API with Bearer auth, webhooks and an OpenAPI spec","180 API posts a month (about 6 a day)","Claude and Notion (MCP) access today, Custom GPT when it launches","Extra posts: $0.03 each, $0.09 for AI posts"]',
   '{"apiPostsPerMonth":180,"storageMb":100,"apiAccess":1,"overagePostUsd":0.03,"overageAiPostUsd":0.09}', 20);
INSERT OR IGNORE INTO plans (id, name, tagline, badge, price_cents, compare_price_cents, yearly_price_cents, features, limits, highlight, sort) VALUES
  ('pro', 'Pro Dashboard', 'standard, or $120 a year.', 'Early Bird', 1199, 1499, 12000,
   '["Full dashboard with calendar and Kanban","Unlimited workspaces and channels","1,000 posts a month","Telegram inline buttons, spoilers and polls","100 MB media library on Cloudflare R2","Vane AI Pass included","Priority dispatch: posts leave on the second you chose","Advanced MCP tools for Claude and Notion: results, best times, series","Extra posts: $0.015 each, $0.045 for AI posts"]',
   '{"postsPerMonth":1000,"aiCredits":30,"storageMb":100,"apiAccess":0,"overagePostUsd":0.015,"overageAiPostUsd":0.045}', 1, 30);
INSERT OR IGNORE INTO plans (id, name, tagline, price_cents, features, limits, cta_label, coming_soon, is_active, sort) VALUES
  ('video', 'Video Engine', 'Video publishing, end to end.', 1499,
   '["YouTube Shorts, TikTok and Instagram Reels","YouTube long-form with custom thumbnails, playlists and tags","Resumable uploads on Cloudflare R2","AI hooks, scripts, descriptions, tags and timestamps"]',
   '{"aiCredits":50,"overageAiPostUsd":0.02}', 'Coming soon', 1, 0, 40);
INSERT OR IGNORE INTO plans (id, kind, name, tagline, price_cents, limits, is_active, sort) VALUES
  ('api-addon', 'addon', 'Need the dashboard and the API?', 'Add the API to Pro for {price} a month. It adds 180 API posts and keeps Pro’s low overage rates.', 499,
   '{"apiPostsPerMonth":180}', 0, 50);
-- Beta testers (functions/api/lib/beta.ts): who signed up while Beta mode was on and keeps the Early Bird price for life (a percentage off at
-- checkout, set in /admin → Beta). One row per account; revoked_at is set when the admin switches it off for that person in /admin → Users.
CREATE TABLE IF NOT EXISTS beta_testers (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  granted_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  source      TEXT    NOT NULL DEFAULT 'signup',            -- 'signup' (registered during Beta) or 'admin' (given by hand)
  revoked_at  INTEGER                                       -- set = the Early Bird price is off for this person
);

-- Exceptions to the module switches (functions/api/lib/moduleexceptions.ts): the accounts that /admin → Modules does not switch off, so a module
-- that is off for everybody can still be tried (by the admin, by a tester) before it opens. One row per account, added by e-mail in /admin → Modules.
CREATE TABLE IF NOT EXISTS module_exceptions (
  user_id   TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  added_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Access to ONE closed preview for one account (/admin → Users → the account → Closed previews), e.g. Inbox for a tester,
-- without putting the account on the exceptions list (which opens every module). functions/api/lib/moduleexceptions.ts.
CREATE TABLE IF NOT EXISTS module_grants (
  user_id   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module    TEXT    NOT NULL,
  added_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, module)
);

-- Cowork (closed preview, documentation/COWORK_IMPLEMENTATION.md): a workspace is the owner's account shared with a team.
-- One workspace per owner. Members have a role (owner, editor, viewer); an invite holds only the SHA-256 of its token.
CREATE TABLE IF NOT EXISTS workspaces (
  id           TEXT    PRIMARY KEY,                                   -- uuid
  owner_id     TEXT    NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT    NOT NULL,
  extra_seats  INTEGER NOT NULL DEFAULT 0 CHECK (extra_seats >= 0 AND extra_seats <= 5),
  report_sent_at INTEGER,                                             -- Cowork stage 6: when the weekly report last went out
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role         TEXT    NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  added_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  notify_email    INTEGER NOT NULL DEFAULT 1 CHECK (notify_email IN (0, 1)),      -- Cowork stage 6: tell me by e-mail
  notify_telegram INTEGER NOT NULL DEFAULT 1 CHECK (notify_telegram IN (0, 1)),   -- ...and in Telegram, when the Analytics bot is linked
  channel_ids     TEXT,                                                           -- NULL = may use every channel of the owner; else a JSON array of the allowed ones
  team_role       TEXT    NOT NULL DEFAULT '',                                    -- '' | 'manager' (on an editor) | 'analyst' (on a viewer), migrations/0040-workspace-roles.sql
  display_name    TEXT    NOT NULL DEFAULT '',                                    -- how the person is shown to the team
  title           TEXT    NOT NULL DEFAULT '',                                    -- the owner's label: "Copywriter"
  duties          TEXT    NOT NULL DEFAULT '',                                    -- what the person is responsible for
  PRIMARY KEY (workspace_id, user_id)
) WITHOUT ROWID;
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_members_user ON workspace_members(user_id);   -- an account belongs to one workspace
CREATE TABLE IF NOT EXISTS workspace_invites (
  id           TEXT    PRIMARY KEY,                                   -- uuid
  workspace_id TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email        TEXT    NOT NULL,                                      -- lower case; only the account with this e-mail can accept
  role         TEXT    NOT NULL CHECK (role IN ('editor', 'viewer')),
  token_hash   TEXT    NOT NULL UNIQUE,
  expires_at   INTEGER NOT NULL,
  created_by   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  team_role    TEXT    NOT NULL DEFAULT '',                           -- '' | 'manager' | 'analyst' (see workspace_members)
  title        TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_workspace_invites_ws ON workspace_invites(workspace_id);

-- Cowork stage 3: the posts a team proposes, their comments and the journal. A workspace item is NOT a post: it becomes one (in the OWNER'S
-- account, through the same checks as any post) only when the owner approves it and schedules it. An editor can never schedule.
CREATE TABLE IF NOT EXISTS workspace_items (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content       TEXT    NOT NULL,
  channel_ids   TEXT    NOT NULL DEFAULT '[]',                        -- JSON array of the owner's channel ids
  media_url     TEXT,
  scheduled_at  INTEGER,                                              -- the wanted time, unix seconds; checked again when it is scheduled
  status        TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'review', 'approved', 'returned', 'scheduled')),
  group_id      TEXT,                                                 -- the post group made when it was scheduled
  decided_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  decided_at    INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_items_ws ON workspace_items(workspace_id, status, updated_at DESC);
CREATE TABLE IF NOT EXISTS workspace_comments (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  item_id       TEXT    NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
  author_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body          TEXT    NOT NULL,
  client_label  TEXT,                                                 -- set = written by a client through an approval link (author_id is then the link's owner)
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_comments_item ON workspace_comments(item_id, created_at);
CREATE TABLE IF NOT EXISTS workspace_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  item_id       TEXT,
  user_id       TEXT    REFERENCES users(id) ON DELETE SET NULL,
  action        TEXT    NOT NULL,                                     -- created, edited, submitted, withdrawn, approved, returned, scheduled, commented, deleted
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_log_ws ON workspace_log(workspace_id, id DESC);

-- Cowork stage 4: a link for a client who has no account (closed preview). Only the SHA-256 of the token is stored. The link covers the listed
-- items (JSON array of workspace_items ids) and only lets the client approve, return with a comment or comment.
CREATE TABLE IF NOT EXISTS approval_links (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash    TEXT    NOT NULL UNIQUE,
  label         TEXT    NOT NULL DEFAULT '',                          -- who it is for, shown to the client and on their comments
  item_ids      TEXT    NOT NULL DEFAULT '[]',
  created_by    TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  last_used_at  INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_approval_links_ws ON approval_links(workspace_id);

-- Cowork stage 5: the team's shared library of texts (closed preview). Kind 'snippet' = a block of text, 'hashtags' = a set of tags.
-- The team's media are the owner's own Library (read-only for the team), so there is no table for them.
CREATE TABLE IF NOT EXISTS workspace_snippets (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind          TEXT    NOT NULL CHECK (kind IN ('snippet', 'hashtags')),
  title         TEXT    NOT NULL,
  body          TEXT    NOT NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_snippets_ws ON workspace_snippets(workspace_id, kind, updated_at DESC);

-- Beta: the free plan of the test period (functions/api/lib/beta.ts). It starts as a copy of Pro with API access on; every number is edited
-- in /admin → Plans like any other plan. Not on the price list (is_public 0) and price 0, so it can never be bought; it is given by hand in
-- /admin → Users, and automatically at sign-up while Beta mode is on (/admin → Beta).
INSERT OR IGNORE INTO plans (id, name, tagline, price_cents, features, limits, is_public, sort) VALUES
  ('beta', 'Beta', 'Everything in Pro, free while Vane is in Beta.', 0,
   '["Full dashboard with calendar and Kanban","Unlimited workspaces and channels","1,000 posts a month","180 API posts a month","30 AI credits a month","100 MB media library on Cloudflare R2","Priority dispatch: posts leave on the second you chose","Advanced MCP tools for Claude and Notion: results, best times, series"]',
   '{"postsPerMonth":1000,"apiPostsPerMonth":180,"aiCredits":30,"storageMb":100,"apiAccess":1,"overagePostUsd":0.015,"overageAiPostUsd":0.045}', 0, 35);

-- Guest: "Continue as a guest" on the login page (functions/api/lib/guest.ts), no sign-up. Deliberately tiny and never for sale (is_public 0,
-- price 0); every number is edited in /admin → Plans like any other plan, and which modules a guest may use at all in /admin → Guests.
INSERT OR IGNORE INTO plans (id, name, tagline, price_cents, features, limits, is_public, sort) VALUES
  ('guest', 'Guest', 'Try Vane with no sign-up.', 0,
   '["5 posts to try it out","Up to 2 connected channels","Create and schedule posts only"]',
   '{"channels":2,"postsLifetime":5,"aiCredits":0,"storageMb":10,"apiAccess":0}', 0, 5);

-- ───────────────────────── Library ─────────────────────────
-- Every file a person uploads for their posts (POST /api/media/upload) leaves a row here, so the Library tab can list, reuse and delete
-- it and the storage can be counted against the plan's `storageMb`. Studio videos are NOT here: they have their own table, `videos`.
--   r2_key   the object key in the `vane-media` bucket, the same uuid.ext the public link /api/media/<key> uses
--   alt_text, folder_id, tags, sha256, thumb_key, used_count, last_used_at: reserved for the next steps (alt text, folders and tags,
--   duplicate check, thumbnails), so adding them later does not need a migration of this table
CREATE TABLE IF NOT EXISTS media_assets (
  id           TEXT    PRIMARY KEY,                         -- uuid
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  r2_key       TEXT    NOT NULL UNIQUE,
  thumb_key    TEXT,
  kind         TEXT    NOT NULL CHECK (kind IN ('image', 'video')),
  content_type TEXT    NOT NULL,
  size_bytes   INTEGER NOT NULL,
  width        INTEGER,
  height       INTEGER,
  name         TEXT    NOT NULL,
  alt_text     TEXT    NOT NULL DEFAULT '',
  sha256       TEXT,
  folder_id    TEXT,
  tags         TEXT    NOT NULL DEFAULT '[]',
  used_count   INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_media_user ON media_assets(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_media_user_sha ON media_assets(user_id, sha256) WHERE sha256 IS NOT NULL;

-- ───────────────────────── Social links ─────────────────────────
-- The "Follow Vane" section of the landing page. Edited in /admin → Social: the words, the links and the order are data, the
-- card design is fixed. The section's own heading and intro live in `settings` under the key 'landing.socials'.
--   network    picks the icon: telegram, bluesky, mastodon, threads, linkedin, x, instagram, youtube, tiktok, facebook, github,
--              discord, reddit, other (the list is in lib/socials.ts, the icons in index.html)
--   is_public  shown on the landing page
-- Seeded only while the table is empty, so a link the admin deleted does not come back when this file is run again.
CREATE TABLE IF NOT EXISTS social_links (
  id           TEXT    PRIMARY KEY,                -- 'telegram', 'bluesky'… for the seeded rows, '<network>-<hex>' for new ones
  network      TEXT    NOT NULL,
  name         TEXT    NOT NULL,
  handle       TEXT    NOT NULL DEFAULT '',
  description  TEXT    NOT NULL DEFAULT '',
  url          TEXT    NOT NULL,
  cta_label    TEXT    NOT NULL DEFAULT 'Follow',
  is_public    INTEGER NOT NULL DEFAULT 1 CHECK (is_public IN (0, 1)),
  sort         INTEGER NOT NULL DEFAULT 100,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO social_links (id, network, name, handle, description, url, sort)
SELECT * FROM (
  SELECT 'telegram' AS id, 'telegram' AS network, 'Telegram' AS name, '@vanenews' AS handle, 'News and releases from Vane.' AS description, 'https://t.me/vanenews' AS url, 10 AS sort
  UNION ALL SELECT 'bluesky', 'bluesky', 'Bluesky', '@vaneapp.bsky.social', 'Product updates and tips.', 'https://bsky.app/profile/vaneapp.bsky.social', 20
  UNION ALL SELECT 'mastodon', 'mastodon', 'Mastodon', '@vaneapp@mastodon.social', 'Updates for the fediverse.', 'https://mastodon.social/@vaneapp', 30
) WHERE NOT EXISTS (SELECT 1 FROM social_links);

-- Accounts the admin switched off (login and every API call are refused; sessions are deleted).
CREATE TABLE IF NOT EXISTS user_flags (
  user_id      TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  disabled     INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  reason       TEXT,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Accounts the admin exempted from the second sign-in step: the emailed code after 3 idle days now, a 2FA code once there is one.
-- Used for the test account of a directory reviewer. No row = the normal rule.
CREATE TABLE IF NOT EXISTS user_login_exempt (
  user_id      TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Traffic analytics ─────────────────────────
-- One row per page view. The browser pings every ~20 s while the tab is visible, which bumps
-- last_at, so  time on page = last_at - started_at  and  session length = max(last_at) - min(started_at).
-- No raw IPs here, only a salted hash; country/city/asn come from Cloudflare.
CREATE TABLE IF NOT EXISTS web_views (
  id          TEXT    PRIMARY KEY,                          -- uuid made by the browser
  sid         TEXT    NOT NULL,                             -- visit (session) id
  visitor_id  TEXT    NOT NULL,                             -- anonymous browser id
  user_id     TEXT,
  path        TEXT    NOT NULL,
  ref_host    TEXT,
  utm_source  TEXT,
  country     TEXT,
  city        TEXT,
  asn         INTEGER,
  device      TEXT,
  ip_hash     TEXT,
  started_at  INTEGER NOT NULL,
  last_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wv_started ON web_views(started_at);
CREATE INDEX IF NOT EXISTS idx_wv_sid     ON web_views(sid);
CREATE INDEX IF NOT EXISTS idx_wv_visitor ON web_views(visitor_id, started_at);

-- Where a user came from (first touch), written at sign-up.
CREATE TABLE IF NOT EXISTS user_attribution (
  user_id       TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  visitor_id    TEXT,
  ref_host      TEXT,
  utm_source    TEXT,
  landing_path  TEXT,
  country       TEXT,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Security ─────────────────────────
-- Every sign-in / sign-up attempt (including blocked ones), with where it came from.
CREATE TABLE IF NOT EXISTS auth_attempts (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  ts       INTEGER NOT NULL DEFAULT (unixepoch()),
  kind     TEXT    NOT NULL CHECK (kind IN ('login', 'register', 'admin_login')),
  ok       INTEGER NOT NULL DEFAULT 0 CHECK (ok IN (0, 1)),
  reason   TEXT,                                            -- 'bad_password', 'blocked', 'human_check', 'throttled'…
  email    TEXT,
  ip       TEXT    NOT NULL,
  country  TEXT,
  city     TEXT,
  asn      INTEGER,
  as_org   TEXT,
  ua       TEXT
);
CREATE INDEX IF NOT EXISTS idx_aa_ts   ON auth_attempts(ts);
CREATE INDEX IF NOT EXISTS idx_aa_ip   ON auth_attempts(ip, ts);
CREATE INDEX IF NOT EXISTS idx_aa_kind ON auth_attempts(kind, ts);

-- Blocklist. kind: one address, a CIDR range, a whole network (ASN) or a country.
--   source 'manual' and 'auto' (set by the brute-force guard, expires) are enforced everywhere;
--   source 'preset' = hosting / VPN networks, enforced on sign-in and sign-up only (setting block_hosting).
CREATE TABLE IF NOT EXISTS ip_blocks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT    NOT NULL CHECK (kind IN ('ip', 'cidr', 'asn', 'country')),
  value       TEXT    NOT NULL,
  reason      TEXT,
  source      TEXT    NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto', 'preset')),
  expires_at  INTEGER,
  created_by  TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (kind, value)
);

-- Starter list of hosting / VPN backbones (extend it in /admin → Security).
INSERT OR IGNORE INTO ip_blocks (kind, value, reason, source) VALUES
  ('asn', '9009',   'M247 (VPN / hosting)',                'preset'),
  ('asn', '60068',  'Datacamp / CDN77 (VPN / hosting)',    'preset'),
  ('asn', '212238', 'Datacamp (VPN / hosting)',            'preset'),
  ('asn', '20473',  'Vultr / Choopa (hosting)',            'preset'),
  ('asn', '14061',  'DigitalOcean (hosting)',              'preset'),
  ('asn', '16276',  'OVH (hosting)',                       'preset'),
  ('asn', '24940',  'Hetzner (hosting)',                   'preset'),
  ('asn', '63949',  'Linode / Akamai Connected Cloud',     'preset'),
  ('asn', '16509',  'Amazon AWS (hosting)',                'preset'),
  ('asn', '14618',  'Amazon AWS (hosting)',                'preset'),
  ('asn', '396982', 'Google Cloud (hosting)',              'preset'),
  ('asn', '15169',  'Google (hosting)',                    'preset'),
  ('asn', '39351',  '31173 Services / Mullvad (VPN)',      'preset'),
  ('asn', '136787', 'PacketHub (VPN infrastructure)',      'preset'),
  ('asn', '207137', 'PacketHub (VPN infrastructure)',      'preset'),
  ('asn', '202425', 'IP Volume (VPN / proxy hosting)',     'preset'),
  ('asn', '49453',  'Global Layer (VPN / hosting)',        'preset'),
  ('asn', '62240',  'Clouvider (hosting)',                 'preset');

-- Answers from the optional VPN/proxy lookup API (cached, so we never ask twice a day for one address).
CREATE TABLE IF NOT EXISTS ip_intel (
  ip          TEXT    PRIMARY KEY,
  is_proxy    INTEGER NOT NULL DEFAULT 0,
  kind        TEXT,
  checked_at  INTEGER NOT NULL
);

-- Admin sign-in is separate from user sign-in: its own table, cookie and short lifetime.
CREATE TABLE IF NOT EXISTS admin_sessions (
  id          TEXT    PRIMARY KEY,                          -- sha256 hex of the cookie token
  ip          TEXT,
  user_agent  TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at  INTEGER NOT NULL
);

-- Who changed what in the admin panel.
CREATE TABLE IF NOT EXISTS admin_audit (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  ts      INTEGER NOT NULL DEFAULT (unixepoch()),
  action  TEXT    NOT NULL,
  target  TEXT,
  detail  TEXT,
  ip      TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON admin_audit(ts);
CREATE INDEX IF NOT EXISTS idx_wv_user ON web_views(user_id);

-- ───────────────────────── Public API: Idempotency-Key (API part 3) ─────────────────────────
-- A retried POST /api/v1/posts (Make and Zapier retry on timeouts) carrying the same Idempotency-Key must not create a
-- second post or take a second unit of quota: the first answer is stored here and replayed.
--   idem_key      "<live|test>:<the client's key>"  (a test run never collides with a live one)
--   request_hash  sha256 of the canonical request body: the same key with a DIFFERENT body is refused (422)
--   state         'processing' while the first request runs, 'done' once its answer is stored
--   locked_at     when the claim was taken (a claim older than a minute is treated as abandoned)
--   expires_at    keys are remembered for 24 hours
CREATE TABLE IF NOT EXISTS idempotency_keys (
  user_id          TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idem_key         TEXT    NOT NULL,
  request_hash     TEXT    NOT NULL,
  state            TEXT    NOT NULL CHECK (state IN ('processing', 'done')),
  response_status  INTEGER,
  response_body    TEXT,
  locked_at        INTEGER NOT NULL,
  expires_at       INTEGER NOT NULL,
  PRIMARY KEY (user_id, idem_key)
);
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys(expires_at);

-- ───────────────────────── Mastodon: the app Vane registered on each server, and sign-in attempts ─────────────────────────
-- Every Mastodon server hands out its own client_id / client_secret: Vane registers itself once per server (and per callback address) and reuses it.
CREATE TABLE IF NOT EXISTS mastodon_apps (
  instance      TEXT    NOT NULL,                           -- host, lowercase, e.g. "mastodon.social"
  redirect_uri  TEXT    NOT NULL,
  client_id     TEXT    NOT NULL,
  client_secret TEXT    NOT NULL,                           -- encrypted at app level, like channel credentials
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (instance, redirect_uri)
);

-- One row = a person who was sent to a server's "Allow access" page and has not come back yet. Single use, 10 minutes.
-- Only the SHA-256 of the `state` is stored; the callback must come from the SAME signed-in user who started it.
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash  TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider    TEXT    NOT NULL,                             -- 'mastodon'
  instance    TEXT    NOT NULL,
  name        TEXT    NOT NULL DEFAULT '',                  -- display name chosen in the dashboard ('' = use the account name)
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON oauth_states(expires_at);

-- What the browser learns about a video while it uploads it: a preview frame and its length. Optional (a video without
-- them just shows a placeholder). Separate table so `videos` never needs an ALTER and this file stays re-runnable.
CREATE TABLE IF NOT EXISTS video_assets (
  video_id    TEXT    PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  thumb_key   TEXT,                                                             -- R2 key of the JPEG preview, 'videos/<user id>/<video id>.jpg'
  duration_ms INTEGER,
  width       INTEGER,
  height      INTEGER,
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- The cover a person chose for a video (a picture they uploaded; it wins over the frame in video_assets). Separate table for the same
-- reason: no ALTER, this file stays re-runnable.
CREATE TABLE IF NOT EXISTS video_covers (
  video_id     TEXT    PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  r2_key       TEXT    NOT NULL,                                                    -- 'videos/<user id>/<video id>.cover.<jpg|png|webp>'
  content_type TEXT    NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  width        INTEGER,
  height       INTEGER,
  size_bytes   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

-- A video that passed the content check (frames taken from it were judged, see functions/api/lib/videocheck.ts). Only such a video
-- can be published or get a public link. A separate table for the same reason as above: no ALTER, this file stays re-runnable.
CREATE TABLE IF NOT EXISTS video_checks (
  video_id   TEXT    PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
  frames     INTEGER NOT NULL,                                                  -- how many frames were judged
  checked_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- A public link: anyone who has the address can watch/download the video. One link per video; removing it kills the address.
-- Platforms that pull a file by URL (TikTok, Instagram Reels) and the "announce in Vane Post" hand-off use it.
CREATE TABLE IF NOT EXISTS video_links (
  token       TEXT    PRIMARY KEY,                                              -- 192 random bits, base64url (32 chars): unguessable
  video_id    TEXT    NOT NULL UNIQUE REFERENCES videos(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Public preview of a published post ─────────────────────────
-- The owner presses "Share preview" on a sent post: one unguessable address (/p/<token>) shows its text, picture and networks to anyone.
-- One preview per post group; "Stop sharing" deletes the row and the address stops working.
CREATE TABLE IF NOT EXISTS post_previews (
  token       TEXT    PRIMARY KEY,                                              -- 128 random bits, base64url (22 chars)
  group_id    TEXT    NOT NULL UNIQUE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_post_previews_user ON post_previews(user_id, created_at DESC);

-- ───────────────────────── Webhooks: where Vane tells other systems that a post was published or failed ─────────────────────────
-- Make / Zapier subscribe here (REST hooks); anyone can subscribe with an API key: POST /api/v1/webhooks.
CREATE TABLE IF NOT EXISTS webhook_subscriptions (
  id           TEXT    PRIMARY KEY,                         -- uuid
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url          TEXT    NOT NULL,                            -- https only
  events       TEXT    NOT NULL,                            -- JSON array: "post.published", "post.failed"
  secret       TEXT    NOT NULL,                            -- signs every delivery; encrypted at app level, shown to its owner once
  last_status  INTEGER,                                     -- HTTP status of the latest delivery attempt (0 = no answer)
  disabled_at  INTEGER,                                     -- set when the receiver answers 410 Gone
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_webhook_subs_user ON webhook_subscriptions(user_id);

-- The outbox: one row per event per subscription. The cron worker sends what is due and retries with a growing delay.
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id               TEXT    PRIMARY KEY,                     -- uuid, sent as the event id (receivers can de-duplicate on it)
  subscription_id  TEXT    NOT NULL REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
  event            TEXT    NOT NULL,
  payload          TEXT    NOT NULL,                        -- the JSON body that is sent
  status           TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'failed')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  INTEGER NOT NULL,
  last_error       TEXT,
  created_at       INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due ON webhook_deliveries(status, next_attempt_at);

-- ───────────────────────── Vane Studio channels (where videos are published) ─────────────────────────
-- Same idea as `channels` in Vane Post, for the video networks: YouTube, TikTok, Instagram Reels. The connect flows open one by
-- one as each network approves Vane (SOCIAL_PLATFORMS_VERIFICATION.md §5, §7, §8); until then the table stays empty.
CREATE TABLE IF NOT EXISTS video_channels (
  id           TEXT    PRIMARY KEY,                                             -- uuid
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  platform     TEXT    NOT NULL CHECK (platform IN ('youtube', 'tiktok', 'instagram')),
  name         TEXT    NOT NULL,                                                -- display label, e.g. the channel or account name
  account_ref  TEXT,                                                            -- the network's own account id: stops the same account being connected twice
  credentials  TEXT    NOT NULL,                                                -- JSON (OAuth tokens), encrypted at app level like `channels`
  is_active    INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_video_channels_user ON video_channels(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_channels_account ON video_channels(user_id, platform, account_ref);

-- Vane Studio AI (script, titles, descriptions, tags, chapters): one row per account and month. The allowance itself lives in code (videoai.ts).
CREATE TABLE IF NOT EXISTS video_ai_usage (
  user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period   TEXT    NOT NULL,                                                    -- 'YYYY-MM' (UTC)
  used     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, period)
);

-- Extra AI credits an admin gave to one account (admin → user → AI credits). Spent after the plan's own credits, before any billing.
CREATE TABLE IF NOT EXISTS user_ai_bonus (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  credits     INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Vane Studio publishing queue ─────────────────────────
-- One row = one video going to one channel. The queue is network-agnostic: a network's own publisher (YouTube, TikTok,
-- Instagram) is plugged in behind it (functions/api/lib/videopublishers.ts), so retries, history and the dashboard are the
-- same for all of them. Rows are claimed atomically (queued → publishing), retried with a growing pause, and kept as history.
CREATE TABLE IF NOT EXISTS video_publications (
  id               TEXT    PRIMARY KEY,                                         -- uuid
  user_id          TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id         TEXT    NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  channel_id       TEXT    REFERENCES video_channels(id) ON DELETE SET NULL,    -- NULL once the channel was disconnected
  platform         TEXT    NOT NULL CHECK (platform IN ('youtube', 'tiktok', 'instagram')),
  channel_name     TEXT    NOT NULL,                                            -- kept, so the history still reads well after a disconnect
  title            TEXT    NOT NULL,
  description      TEXT    NOT NULL DEFAULT '',
  privacy          TEXT    NOT NULL DEFAULT 'private' CHECK (privacy IN ('private', 'unlisted', 'public')),
  status           TEXT    NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'publishing', 'published', 'failed')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  next_attempt_at  INTEGER NOT NULL,                                            -- when a queued row is next due (unix seconds)
  claimed_at       INTEGER,                                                     -- when a worker took it (a stuck claim is released after 10 minutes)
  last_error       TEXT,
  external_id      TEXT,                                                        -- the network's id of the published video
  external_url     TEXT,
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  published_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_video_publications_due  ON video_publications(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_video_publications_user ON video_publications(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_video_publications_video ON video_publications(video_id);

-- Choices made in the publish dialog that only one network needs (YouTube: made for kids, category). JSON; a separate table so this file stays re-runnable.
CREATE TABLE IF NOT EXISTS video_publication_options (
  publication_id TEXT PRIMARY KEY REFERENCES video_publications(id) ON DELETE CASCADE,
  options        TEXT NOT NULL
);

-- Vane AI Pass (admin → Plans → "Vane AI Pass"): $2.99 a month, 150 AI credits, on top of any posting plan. Not on the landing page (is_public = 0).
-- Nobody pays for it online yet: an admin switches it on for an account (admin → user → AI credits); a payment webhook will write the same row.
CREATE TABLE IF NOT EXISTS ai_pass (
  user_id             TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status              TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  current_period_end  INTEGER,                                                  -- NULL = no end date (granted by hand)
  provider            TEXT    NOT NULL DEFAULT 'manual',
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS ai_pass_usage (
  user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period   TEXT    NOT NULL,                                                    -- 'YYYY-MM' (UTC)
  used     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, period)
);
CREATE TABLE IF NOT EXISTS email_optouts (
  email       TEXT    PRIMARY KEY,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS post_drafts (
  id          TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content     TEXT    NOT NULL DEFAULT '',
  channel_ids TEXT    NOT NULL DEFAULT '[]',
  media       TEXT,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_post_drafts_user ON post_drafts(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS post_snippets (
  id          TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT    NOT NULL,
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_post_snippets_user ON post_snippets(user_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS post_metrics (
  post_id   TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  stage     INTEGER NOT NULL CHECK (stage BETWEEN 1 AND 4),
  taken_at  INTEGER NOT NULL,
  views     INTEGER,
  likes     INTEGER,
  replies   INTEGER,
  reposts   INTEGER,
  PRIMARY KEY (post_id, stage)
);
CREATE TABLE IF NOT EXISTS channel_followers (
  channel_id  TEXT    NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  day         TEXT    NOT NULL,
  followers   INTEGER NOT NULL,
  PRIMARY KEY (channel_id, day)
);
CREATE TABLE IF NOT EXISTS analytics_subscriptions (
  user_id             TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status              TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  current_period_end  INTEGER,
  provider            TEXT    NOT NULL DEFAULT 'manual',
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT OR IGNORE INTO plans (id, kind, name, tagline, price_cents, features, limits, cta_label, is_public, is_active, sort) VALUES
  ('analytics', 'addon', 'Vane Analytics Pro', 'Followers growth, full history, best times, network comparison and weekly reports.', 499,
   '["12 months of history","Followers growth by network","Best time and day to publish","Compare your networks","Weekly report by email"]',
   '{}', 'Get Analytics Pro', 0, 0, 65);
CREATE TABLE IF NOT EXISTS analytics_reports (
  user_id  TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  week     TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS analytics_bot (
  user_id        TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  chat_id        TEXT    NOT NULL UNIQUE,
  lang           TEXT    NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'ru', 'uk', 'de')),
  a_results      INTEGER NOT NULL DEFAULT 1 CHECK (a_results IN (0, 1)),
  a_milestones   INTEGER NOT NULL DEFAULT 1 CHECK (a_milestones IN (0, 1)),
  a_followers    INTEGER NOT NULL DEFAULT 1 CHECK (a_followers IN (0, 1)),
  a_hot          INTEGER NOT NULL DEFAULT 1 CHECK (a_hot IN (0, 1)),
  hot_threshold  INTEGER NOT NULL DEFAULT 20,
  digest         TEXT    NOT NULL DEFAULT 'off' CHECK (digest IN ('off', 'daily', 'weekly')),
  metrics_wm     INTEGER NOT NULL DEFAULT 0,
  followers_day  TEXT,
  digest_day     TEXT,
  created_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at     INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS analytics_bot_links (
  code        TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_abl_user ON analytics_bot_links(user_id);
CREATE TABLE IF NOT EXISTS analytics_bot_hot (
  post_id  TEXT PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS ai_history (
  id          TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  tool        TEXT    NOT NULL,
  prompt      TEXT    NOT NULL,
  result      TEXT    NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_ai_history_user ON ai_history(user_id, created_at DESC);
INSERT OR IGNORE INTO plans (id, kind, name, tagline, price_cents, features, limits, cta_label, is_public, is_active, sort) VALUES
  ('ai-pass', 'addon', 'Vane AI Pass', '150 AI credits a month for tone, hooks, per-network versions and posts from an idea.', 299,
   '["150 AI credits a month","Tone fixer, hooks, CTAs, per-network versions, post generator","Extra credits are billed per use, only if you switch it on"]',
   '{"aiCredits":150,"overageAiPostUsd":0.02}', 'Get AI Pass', 0, 1, 60);

-- ───────────────────────── Payments ─────────────────────────
-- One row per checkout. The page creates it (status 'pending'), the payment arrives (Monobank webhook / Solana check / an admin
-- confirms it by hand), and `fulfillOrder` (functions/api/lib/billing.ts) flips it to 'paid' ONCE and switches the plan on.
--   plan_id     the plans.id that was bought; amount_cents is what that plan cost WHEN the order was made (later price edits do not touch it)
--   provider    'monobank' (card / Apple Pay / Google Pay on the Monobank page) | 'crypto' (USDT or USDC on Solana)
--   provider_ref  Monobank: invoiceId                 crypto: the token mint address
--   pay_micro   crypto: the exact amount to send in millionths of a token (the price plus a few micro-cents that make it unique)
--   tx_ref      crypto: the Solana transaction signature that paid it (UNIQUE: one transaction pays one order)
--   billing     JSON { name, email, country, company, vatId } typed on the checkout page
CREATE TABLE IF NOT EXISTS orders (
  id            TEXT    PRIMARY KEY,
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id       TEXT    NOT NULL,
  plan_name     TEXT    NOT NULL DEFAULT '',
  interval      TEXT    NOT NULL DEFAULT 'month' CHECK (interval IN ('month', 'year')),
  amount_cents  INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency      TEXT    NOT NULL DEFAULT 'USD',
  provider      TEXT    NOT NULL CHECK (provider IN ('monobank', 'crypto', 'paypal', 'csob', 'csas')),
  provider_ref  TEXT,
  pay_url       TEXT,
  pay_micro     INTEGER,
  tx_ref        TEXT    UNIQUE,
  status        TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'failed', 'canceled')),
  billing       TEXT    NOT NULL DEFAULT '{}',
  note          TEXT,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at    INTEGER NOT NULL,
  paid_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_pending ON orders(status, provider, expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_invoice ON orders(provider_ref) WHERE provider = 'monobank' AND provider_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_paypal ON orders(provider_ref) WHERE provider = 'paypal';
CREATE INDEX IF NOT EXISTS idx_orders_csob ON orders(provider_ref) WHERE provider = 'csob';
CREATE INDEX IF NOT EXISTS idx_orders_csas ON orders(provider_ref) WHERE provider = 'csas';

-- PayPal subscriptions need a billing plan per price. Made on demand at checkout and remembered here: key = 'product' or '<currency>:<cents>:<interval>'.
CREATE TABLE IF NOT EXISTS paypal_plans (
  key            TEXT    PRIMARY KEY,
  paypal_id      TEXT    NOT NULL,
  created_at     INTEGER NOT NULL DEFAULT (unixepoch())
);

-- The Suite bundle (ONE plan, ONE payment, ECONOMY_AND_FINANCE.md §2.6): Post Pro + Vane Studio + Analytics Pro + the AI Pass, and
-- 75 API posts a month (apiPostsPerMonth / apiAccess below). It shows on /pricing as "Coming soon" until you switch it on in
-- /admin → Plans (tick Active, untick Coming soon). Buying it switches all four on together (lib/billing.ts → activate).
INSERT OR IGNORE INTO plans (id, name, tagline, badge, price_cents, yearly_price_cents, features, limits, cta_label, highlight, coming_soon, is_public, is_active, sort) VALUES
  ('suite', 'Vane Suite', 'Posting, video, analytics and AI in one plan.', 'Best value', 3999, NULL,
   '["Everything in Vane Post Pro: 1,000 posts a month, unlimited channels, 100 MB media library","Everything in Vane Studio: video library and publishing","Analytics Pro: reports across all your networks","Vane AI Pass included, on top of the plan''s own AI credits","API access: 75 API posts a month","Priority dispatch and the advanced MCP tools of Pro","Post a new video to all your networks in one click","One payment, one renewal date, one invoice"]',
   '{"postsPerMonth":1000,"apiPostsPerMonth":75,"aiCredits":100,"storageMb":100,"apiAccess":1,"overagePostUsd":0.015,"overageAiPostUsd":0.045}', 'Get Suite', 0, 1, 1, 0, 45);
-- A Suite row from an earlier run of this file (hidden, never edited) becomes the public "coming soon" card. An edited row is left alone
-- (an existing database gets the new limits and text from scripts/migrations/004-suite-bundle.sql).
UPDATE plans SET is_public = 1, coming_soon = 1, badge = 'Best value', price_cents = 3999, yearly_price_cents = NULL, tagline = 'Posting, video, analytics and AI in one plan.',
  features = '["Everything in Vane Post Pro: 1,000 posts a month, unlimited channels, 100 MB media library","Everything in Vane Studio: video library and publishing","Analytics Pro: reports across all your networks","Vane AI Pass included, on top of the plan''s own AI credits","API access: 75 API posts a month","Priority dispatch and the advanced MCP tools of Pro","Post a new video to all your networks in one click","One payment, one renewal date, one invoice"]',
  limits = '{"postsPerMonth":1000,"apiPostsPerMonth":75,"aiCredits":100,"storageMb":100,"apiAccess":1,"overagePostUsd":0.015,"overageAiPostUsd":0.045}'
  WHERE id = 'suite' AND is_public = 0 AND is_active = 0 AND coming_soon = 0 AND updated_at = created_at;

-- Cowork (documentation/COWORK_IMPLEMENTATION.md): a plan of its own for a team, with its own quotas. It stays hidden (not public, not active) until the
-- "cowork" module is opened in /admin → Modules: that one switch also puts the plan on sale. Buying it is the ordinary checkout; moving over from another
-- paid plan adds the rest of the paid period as extra days (lib/billing.ts → upgradeCredit). Seats: 5 included, extra ones are given in /admin → Cowork.
INSERT OR IGNORE INTO plans (id, name, tagline, badge, price_cents, yearly_price_cents, features, limits, cta_label, highlight, coming_soon, is_public, is_active, sort) VALUES
  ('cowork', 'Vane Cowork', 'Posting for a team: roles, approval and a client link.', 'For teams', 3599, NULL,
   '["5 seats included (you and 4 teammates); more on request, up to 10","3,000 posts a month for the whole team, 150 AI credits, 500 MB library","Roles: owner, editor, viewer, and the channels each person may use","Nothing goes out without approval; comments and a journal of every step","Approval by a link: your client needs no account","Shared snippets and hashtags, a team calendar, a weekly report","Coming from another paid plan? The rest of your paid period is added as extra days"]',
   '{"postsPerMonth":3000,"seats":5,"aiCredits":150,"storageMb":500,"overagePostUsd":0.015,"overageAiPostUsd":0.045}', 'Get Cowork', 0, 0, 0, 0, 48);
-- A Cowork row from an earlier run of this file (hidden, never edited) gets the final text and numbers. An edited row is left alone
-- (an existing database gets this from migrations/0028-cowork-launch.sql).
UPDATE plans SET badge = 'For teams', price_cents = 3599, tagline = 'Posting for a team: roles, approval and a client link.',
  features = '["5 seats included (you and 4 teammates); more on request, up to 10","3,000 posts a month for the whole team, 150 AI credits, 500 MB library","Roles: owner, editor, viewer, and the channels each person may use","Nothing goes out without approval; comments and a journal of every step","Approval by a link: your client needs no account","Shared snippets and hashtags, a team calendar, a weekly report","Coming from another paid plan? The rest of your paid period is added as extra days"]',
  limits = '{"postsPerMonth":3000,"seats":5,"aiCredits":150,"storageMb":500,"overagePostUsd":0.015,"overageAiPostUsd":0.045}'
  WHERE id = 'cowork' AND is_public = 0 AND is_active = 0 AND updated_at = created_at;

-- ═════════════════════ Admin: networks on/off and the AI token ledger ═════════════════════

-- The admin's on/off switch per network (/admin → Networks). No row = the default: ON for a network whose code is
-- written (lib/networks.ts), OFF otherwise. A network can only be switched on when its code exists, whether or not
-- the platform's own review / verification has passed (that is tracked in `note`).
CREATE TABLE IF NOT EXISTS network_flags (
  network     TEXT    PRIMARY KEY,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  note        TEXT    NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_by  TEXT
);

-- One row per model call: how many tokens the AI features used and what they cost us (/admin → AI).
-- cost_micro is a snapshot in micro-dollars at the price of that moment, so a later price edit never rewrites history.
-- estimated = 1 when the provider sent no usage numbers and the tokens are a ~4 characters per token guess.
CREATE TABLE IF NOT EXISTS ai_usage (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  ts            INTEGER NOT NULL DEFAULT (unixepoch()),
  user_id       TEXT,                                       -- null = a system task, not a user's click
  tool          TEXT    NOT NULL,                           -- 'hashtags', 'tone', … or the name of a future feature
  model         TEXT    NOT NULL,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  estimated     INTEGER NOT NULL DEFAULT 0 CHECK (estimated IN (0, 1)),
  neurons       REAL    NOT NULL DEFAULT 0,                 -- Cloudflare bills Workers AI in neurons (10 000 a day are free)
  cost_micro    INTEGER NOT NULL DEFAULT 0,
  ok            INTEGER NOT NULL DEFAULT 1 CHECK (ok IN (0, 1)),
  ms            INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_ts   ON ai_usage(ts);
CREATE INDEX IF NOT EXISTS idx_ai_usage_user ON ai_usage(user_id, ts);
CREATE INDEX IF NOT EXISTS idx_ai_usage_tool ON ai_usage(tool, ts);

-- What a model costs. Edit it in /admin → AI when Cloudflare changes prices or a new model is used; a model with
-- no row here is still counted in tokens, just shown as "no price set".
CREATE TABLE IF NOT EXISTS ai_prices (
  model                 TEXT    PRIMARY KEY,
  input_usd_per_m       REAL    NOT NULL DEFAULT 0,
  output_usd_per_m      REAL    NOT NULL DEFAULT 0,
  input_neurons_per_m   REAL    NOT NULL DEFAULT 0,
  output_neurons_per_m  REAL    NOT NULL DEFAULT 0,
  updated_at            INTEGER NOT NULL DEFAULT (unixepoch())
);
-- developers.cloudflare.com/workers-ai/platform/pricing (page updated 2026-10-20, checked 2026-10-21). Set AI_MODEL to any of these (or add a row in /admin → AI).
-- Cloudflare retired llama-3.1-8b-instruct (2026-05-30), llama-3.1-8b-instruct-fp8 and qwen3-30b-a3b-fp8 (2026-11-20): those rows stay only so ai_usage keeps its prices for the history.
INSERT OR IGNORE INTO ai_prices (model, input_usd_per_m, output_usd_per_m, input_neurons_per_m, output_neurons_per_m) VALUES
  ('@cf/meta/llama-3.1-8b-instruct-fp8',      0.152, 0.287, 13778,  26128),   -- the previous default, retired by Cloudflare on 2026-11-20, kept for the history
  ('@cf/meta/llama-3.1-8b-instruct',          0.282, 0.827, 25608,  75147),   -- an older default, retired on 2026-05-30, kept for the history
  ('@cf/meta/llama-3.1-8b-instruct-fp8-fast', 0.045, 0.384,  4119,  34868),
  ('@cf/meta/llama-3.3-70b-instruct-fp8-fast',0.293, 2.253, 26668, 204805),
  ('@cf/meta/llama-4-scout-17b-16e-instruct', 0.270, 0.850, 24545,  77273),
  ('@cf/openai/gpt-oss-20b',                  0.200, 0.300, 18182,  27273),
  ('@cf/openai/gpt-oss-120b',                 0.350, 0.750, 31818,  68182),
  ('@cf/google/gemma-4-26b-a4b-it',           0.100, 0.300,  9091,  27273),   -- the model the AI tools run on (lib/ai.ts AI_MODEL)
  ('@cf/qwen/qwen3-30b-a3b-fp8',              0.051, 0.335,  4625,  30475);

-- Vane Studio AI: what the user chose to do when the plan's generations run out (default: stop), and what the extra ones cost.
CREATE TABLE IF NOT EXISTS video_ai_settings (
  user_id          TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  overage_enabled  INTEGER NOT NULL DEFAULT 0 CHECK (overage_enabled IN (0, 1)),     -- 1 = keep going past the included generations, billed per generation
  updated_at       INTEGER NOT NULL DEFAULT (unixepoch())
);
-- Generations beyond the included ones, per plan period: how many and what they cost (millionths of a dollar: $0.02 = 20000).
CREATE TABLE IF NOT EXISTS video_ai_overage (
  user_id    TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period     TEXT    NOT NULL,                                                       -- the same key as video_ai_usage.period
  uses       INTEGER NOT NULL DEFAULT 0,
  micro_usd  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, period)
);

-- ───────────────────────── Integrations: admin switches and demand statistics ─────────────────────────
-- /admin → Integrations. The CATALOG (Claude, ChatGPT, Make, Zapier, WordPress, direct API) lives in code
-- (functions/api/lib/integrations.ts); these tables only hold what the admin changes and what the traffic says.
--   NOTE for databases created before this: api_keys gained an `integration` column. CREATE TABLE IF NOT EXISTS cannot add it,
--   so run ONCE:  npm run db:migrate:integrations   (the code works without it, it just cannot tell the label of a key)

-- One row per integration, created the first time the admin touches it (no row = enabled, no notes).
CREATE TABLE IF NOT EXISTS integration_settings (
  id          TEXT    PRIMARY KEY,                              -- 'claude' | 'chatgpt' | 'make' | 'zapier' | 'wordpress' | 'api'
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),   -- 0: requests from it are refused (403 integration_disabled)
  listing     TEXT    NOT NULL DEFAULT '',                      -- where the store / marketplace review stands (free choice from a short list)
  note        TEXT    NOT NULL DEFAULT '',                      -- the admin's own words
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- How much each integration is used: one row per (UTC day, integration, key, operation), counted on every authenticated
-- API request. Small on purpose (no per-request log, no IPs, no bodies); history survives a revoked or deleted key.
CREATE TABLE IF NOT EXISTS api_usage_daily (
  day          TEXT    NOT NULL,                                -- 'YYYY-MM-DD' (UTC)
  integration  TEXT    NOT NULL,
  key_id       TEXT    NOT NULL,
  op           TEXT    NOT NULL,                                -- 'POST /posts', 'GET /posts/:id', 'mcp:vane_create_post' …
  requests     INTEGER NOT NULL DEFAULT 0,
  last_at      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, integration, key_id, op)
);
CREATE INDEX IF NOT EXISTS idx_api_usage_daily_day ON api_usage_daily(day);

-- ───────────────────────── Claude connector (OAuth 2.1 for the remote MCP server) ─────────────────────────
-- Claude (and any MCP client) signs a person in through /connect and then calls /api/v1/mcp with an access token.
-- Behind a grant there is always one ordinary Vane API key (made for the connector, or one the person pasted), kept encrypted:
-- revoking that key in the dashboard cuts the connector off, and every quota/plan rule stays the one of the API.
CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id      TEXT    PRIMARY KEY,
  client_name    TEXT    NOT NULL,
  redirect_uris  TEXT    NOT NULL,                              -- JSON array, exact match at /authorize
  created_at     INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS oauth_grants (
  id          TEXT    PRIMARY KEY,
  client_id   TEXT    NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_id      TEXT    NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  key_enc     TEXT    NOT NULL DEFAULT '',                      -- legacy: the key secret, encrypted. New grants leave it empty and authenticate by key_id
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  revoked_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_oauth_grants_user ON oauth_grants(user_id, client_id);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash       TEXT    PRIMARY KEY,                          -- sha256 of the one-time code
  client_id       TEXT    NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  grant_id        TEXT    NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
  redirect_uri    TEXT    NOT NULL,
  code_challenge  TEXT    NOT NULL,                             -- PKCE, S256 only
  expires_at      INTEGER NOT NULL,
  used_at         INTEGER
);
CREATE TABLE IF NOT EXISTS oauth_tokens (
  token_hash  TEXT    PRIMARY KEY,                              -- sha256 of the token
  kind        TEXT    NOT NULL CHECK (kind IN ('access', 'refresh')),
  grant_id    TEXT    NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER                                           -- a refresh token is single-use (rotated)
);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_grant ON oauth_tokens(grant_id);

-- ───────────────────────── Feedback & Roadmap board ────────────────────────
CREATE TABLE IF NOT EXISTS feedback_items (
  id          TEXT    PRIMARY KEY,                           -- uuid (seed rows: 'seed-<network>')
  user_id     TEXT    REFERENCES users(id) ON DELETE SET NULL, -- NULL = added by you in /admin
  kind        TEXT    NOT NULL DEFAULT 'feature'
              CHECK (kind IN ('network', 'feature', 'bug', 'other')),
  title       TEXT    NOT NULL,
  body        TEXT    NOT NULL DEFAULT '',
  status      TEXT    NOT NULL DEFAULT 'open'
              CHECK (status IN ('open', 'planned', 'building', 'done', 'declined')),
  hidden      INTEGER NOT NULL DEFAULT 0,                    -- 1 = off the public board (spam, duplicates)
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_feedback_items_user ON feedback_items (user_id, created_at);

-- One vote per person per idea; the number shown is COUNT(*) of these rows, so it can never drift.
CREATE TABLE IF NOT EXISTS feedback_votes (
  item_id     TEXT    NOT NULL REFERENCES feedback_items(id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (item_id, user_id)
);

-- The first ideas on the board: networks people can vote to get next (change or add more in /admin → Feedback).
INSERT OR IGNORE INTO feedback_items (id, kind, title, body) VALUES
  ('seed-pinterest', 'network', 'Pinterest', 'Post Pins with an image or video to your boards.'),
  ('seed-x',         'network', 'X (Twitter)', 'Post to X from the same editor.'),
  ('seed-instagram', 'network', 'Instagram posts', 'Photos and carousels to an Instagram Business or Creator account.'),
  ('seed-tumblr',    'network', 'Tumblr', ''),
  ('seed-medium',    'network', 'Medium', 'Cross-post articles.'),
  ('seed-whatsapp',  'network', 'WhatsApp Channels', '');

-- ───────────────────────── Contact form (/about#contact) ─────────────────────────
-- Every message is kept, so nothing is lost when the email could not be sent. Read them in the D1 Console:
--   SELECT datetime(created_at,'unixepoch') AS at, topic, name, email, message, mailed FROM contact_messages ORDER BY id DESC LIMIT 50;
CREATE TABLE IF NOT EXISTS contact_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  topic       TEXT    NOT NULL,
  name        TEXT    NOT NULL,
  email       TEXT    NOT NULL,
  message     TEXT    NOT NULL,
  ip          TEXT,
  mailed      INTEGER NOT NULL DEFAULT 0 CHECK (mailed IN (0, 1))
);

-- ───────────────────────── Age gate (new accounts must be 16+) ─────────────────────────
-- We keep only the fact that the person confirmed their age at sign-up, never the date of birth.
-- Accounts that existed before the gate have no row.
CREATE TABLE IF NOT EXISTS age_confirmations (
  user_id       TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  min_age       INTEGER NOT NULL,
  confirmed_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE IF NOT EXISTS ai_voice (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  description TEXT    NOT NULL DEFAULT '',
  samples     TEXT    NOT NULL DEFAULT '[]',
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Agent log (the "Agents" tab: what an AI assistant or an integration did with your account) ─────────────────────────
-- One short line per thing an integration did (Claude / Notion tool call, a Make or Zapier request, the Obsidian or WordPress plugin…),
-- written by functions/api/lib/agentlog.ts. Metadata only: counts, times, platform names and error codes. Never the text of a post,
-- never a key. The newest 300 lines per person are kept (and nothing older than 30 days); the person can wipe them from the tab.
CREATE TABLE IF NOT EXISTS agent_events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,                           -- also the cursor the tab polls with
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  integration  TEXT    NOT NULL,                                            -- claude | notion | obsidian | make | zapier | chatgpt | wordpress | api
  via          TEXT    NOT NULL CHECK (via IN ('mcp', 'api')),
  tool         TEXT,                                                        -- the MCP tool, e.g. vane_list_channels
  ok           INTEGER NOT NULL CHECK (ok IN (0, 1)),
  message      TEXT    NOT NULL,                                            -- one line, no post text
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_agent_events_user ON agent_events(user_id, id);

-- ───────────────────────── Onboarding checklist (the card at the top of the dashboard) ─────────────────────────
-- The steps themselves are never stored: they are read from the account (a channel, an API key, a sent post, an integration), see
-- functions/api/lib/onboarding.ts. This table only remembers what the person did with the card.
CREATE TABLE IF NOT EXISTS onboarding_progress (
  user_id       TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  dismissed_at  INTEGER,                                                        -- the person closed the card with the cross
  celebrated_at INTEGER                                                         -- the confetti has been shown (or the account was already complete: no confetti for old news)
);

-- ─── Prepaid balance ("Extra usage"): money paid in advance, spent on anything beyond the quota ────────────────
-- (extra posts, extra AI credits, extra Studio AI). Safe to run twice (IF NOT EXISTS).
CREATE TABLE IF NOT EXISTS user_balance (
  user_id    TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  micro_usd  INTEGER NOT NULL DEFAULT 0 CHECK (micro_usd >= 0),   -- millionths of a dollar; the CHECK makes a negative balance impossible
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Every change, never edited: what the balance was built from. delta_micro > 0 adds money, < 0 spends it.
CREATE TABLE IF NOT EXISTS balance_ledger (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('topup', 'charge', 'refund', 'adjust')),
  delta_micro INTEGER NOT NULL,
  what        TEXT    NOT NULL DEFAULT '',                        -- post | ai | video_ai | order | admin
  ref         TEXT,                                               -- the order id for a top-up
  note        TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
-- A paid order can only ever be credited once, however many times the payment is reported.
CREATE UNIQUE INDEX IF NOT EXISTS idx_balance_topup_ref ON balance_ledger(ref) WHERE kind = 'topup';
CREATE INDEX IF NOT EXISTS idx_balance_ledger_user ON balance_ledger(user_id, created_at DESC);

-- ───────────────────────── Forgot password ────────────────────────
-- Forgot password: the emailed code that lets someone set a new password. Its own table, NOT email_verifications: that table's
-- codes sign people in or finish a sign-up, and a code for one purpose must never work for another.
CREATE TABLE IF NOT EXISTS password_resets (
  email       TEXT    PRIMARY KEY COLLATE NOCASE,
  code_hash   TEXT    NOT NULL,                             -- HMAC of the code; the code itself is never stored
  attempts    INTEGER NOT NULL DEFAULT 0,                   -- wrong guesses against the current code
  created_at  INTEGER NOT NULL,                             -- when the current code was sent (resend cooldown)
  expires_at  INTEGER NOT NULL                              -- the code stops working here
);
CREATE INDEX IF NOT EXISTS idx_password_resets_exp ON password_resets(expires_at);

-- ───────────────────────── RSS / Atom auto-posting (the cron worker watches the feeds) ──
CREATE TABLE IF NOT EXISTS feeds (
  id               TEXT    PRIMARY KEY,
  user_id          TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url              TEXT    NOT NULL,
  title            TEXT,
  channel_ids      TEXT    NOT NULL,
  template         TEXT    NOT NULL,
  delay_minutes    INTEGER NOT NULL DEFAULT 30,
  enabled          INTEGER NOT NULL DEFAULT 1,
  baselined        INTEGER NOT NULL DEFAULT 0,
  etag             TEXT,
  last_modified    TEXT,
  next_check_at    INTEGER NOT NULL,
  last_checked_at  INTEGER,
  last_error       TEXT,
  fail_count       INTEGER NOT NULL DEFAULT 0,
  posted_count     INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_feeds_due  ON feeds(enabled, next_check_at);
CREATE INDEX IF NOT EXISTS idx_feeds_user ON feeds(user_id);

CREATE TABLE IF NOT EXISTS feed_items (
  feed_id     TEXT    NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
  guid        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (feed_id, guid)
) WITHOUT ROWID;

-- ───────────────────────── Public author profile (vaneapp.dev/@handle) ─────────────────────────
-- Shown and indexed only when enabled AND the author has at least one active channel (see lib/profiles.ts).
CREATE TABLE IF NOT EXISTS profiles (
  user_id         TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  handle          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name            TEXT    NOT NULL DEFAULT '',
  bio             TEXT    NOT NULL DEFAULT '',
  avatar_key      TEXT,                                     -- R2 key in `vane-media`, same bucket as post media
  background_key  TEXT,
  links           TEXT    NOT NULL DEFAULT '[]',             -- JSON [{label, url}], https only
  enabled         INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at      INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_profiles_enabled ON profiles(enabled);

-- ───────────────────────── Authors hub: interests and the admin's side of a public profile ─────────────────────────
-- What a person picked on the screen after sign-up ("What are you into?"): up to 3 topics, ids from functions/api/lib/interests.ts.
-- A row exists once the person answered OR skipped, so no row = not asked yet (the dashboard then sends them to /welcome).
CREATE TABLE IF NOT EXISTS user_interests (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  topics      TEXT    NOT NULL DEFAULT '[]',                 -- JSON array of topic ids
  skipped     INTEGER NOT NULL DEFAULT 0 CHECK (skipped IN (0, 1)),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- What the admin decided about a public profile (admin → Profiles). Only the admin writes here; a profile without a row is a plain one.
CREATE TABLE IF NOT EXISTS profile_promos (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  verified    INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),   -- the check mark, given by hand only
  hidden      INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),     -- moderation: the profile is not shown or indexed anywhere
  pinned      INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),     -- goes first in the lists; nobody sees that it was pinned by hand
  pin_rank    INTEGER NOT NULL DEFAULT 0,                              -- among pinned profiles the lower number goes first
  pin_until   INTEGER,                                                 -- unix time the pin ends; null = no end
  note        TEXT    NOT NULL DEFAULT '',                             -- the admin's own note, never shown
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_profile_promos_pinned ON profile_promos(pinned, pin_rank);

-- ───────────────────────── Authors hub, stage 2: promotion applications and reports ─────────────────────────
-- An author's proof that they told people about Vane (a link to their post and / or a screenshot). The admin approves or turns it down
-- (admin → Profiles); on approval the profile is pinned and, if the admin wishes, gets the check mark.
CREATE TABLE IF NOT EXISTS promo_applications (
  id              TEXT    PRIMARY KEY,                           -- uuid
  user_id         TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  proof_url       TEXT    NOT NULL DEFAULT '',                   -- public https address of the post
  screenshot_key  TEXT,                                          -- R2 key of an uploaded image (media_assets), same bucket as post media
  message         TEXT    NOT NULL DEFAULT '',
  status          TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reply           TEXT    NOT NULL DEFAULT '',                   -- what the author is told when it is not approved
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_at      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_promo_apps_status ON promo_applications(status, created_at);
CREATE INDEX IF NOT EXISTS idx_promo_apps_user   ON promo_applications(user_id, created_at);

-- "Report" on a public profile: anybody can send one, the admin sees them in admin → Profiles.
CREATE TABLE IF NOT EXISTS profile_reports (
  id               TEXT    PRIMARY KEY,                          -- uuid
  profile_user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason           TEXT    NOT NULL,                             -- a key of REPORT_REASONS in functions/api/lib/applications.ts
  details          TEXT    NOT NULL DEFAULT '',
  ip_hash          TEXT,
  status           TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'actioned')),
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  handled_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_profile_reports_status  ON profile_reports(status, created_at);
CREATE INDEX IF NOT EXISTS idx_profile_reports_profile ON profile_reports(profile_user_id, status);

-- The invite link of an author is /?utm_source=ref-<8 characters of the user id>. Its visits and sign-ups are read by that value.
CREATE INDEX IF NOT EXISTS idx_wv_utm ON web_views(utm_source);
CREATE INDEX IF NOT EXISTS idx_ua_utm ON user_attribution(utm_source);

-- ───────────────────────── Authors hub, stage 3: the promotion program ─────────────────────────
-- Authors who joined Vane's promotion program (their application was approved). A row = the small star on their card on the Authors page.
-- The admin can add or remove it by hand (admin → Profiles) when, for example, the author deleted the post.
CREATE TABLE IF NOT EXISTS program_members (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Follows between public profiles ─────────────────────────
-- One row = `follower_id` follows `followee_id` (see lib/follows.ts). Only the followers of a profile are counted and shown; nobody sees how many people someone follows.
CREATE TABLE IF NOT EXISTS profile_follows (
  follower_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followee_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id != followee_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_profile_follows_followee ON profile_follows(followee_id, created_at);

-- Chat between public profiles (migrations/0012-messages.sql)
-- One row per pair of people (user_a < user_b, so a pair can never have two chats). `requester_id` is who asked to chat; the other person
-- accepts or declines. Only while status = 'active' can both write; while 'pending' the requester may send one intro message.
CREATE TABLE IF NOT EXISTS chats (
  id               TEXT    PRIMARY KEY,
  user_a           TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b           TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  requester_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status           TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'declined')),
  created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at       INTEGER NOT NULL DEFAULT (unixepoch()),   -- last change of status
  last_message_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (user_a, user_b),
  CHECK (user_a < user_b),
  CHECK (requester_id = user_a OR requester_id = user_b)
);
CREATE INDEX IF NOT EXISTS idx_chats_a ON chats(user_a, last_message_at);
CREATE INDEX IF NOT EXISTS idx_chats_b ON chats(user_b, last_message_at);

CREATE TABLE IF NOT EXISTS chat_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     TEXT    NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  seq         INTEGER NOT NULL DEFAULT 0      -- the number inside the chat (1, 2, 3 …): the only id the API shows (migrations/0038-chat-message-seq.sql)
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_chat ON chat_messages(chat_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_messages_seq ON chat_messages(chat_id, seq);

-- How far each person has read in each chat (everything after it is unread).
CREATE TABLE IF NOT EXISTS chat_reads (
  chat_id       TEXT    NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, user_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS chat_blocks (
  blocker_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id != blocked_id)
) WITHOUT ROWID;

-- Reports from a chat, read in /admin → Chats (the admin sees only the last messages of a reported chat).
CREATE TABLE IF NOT EXISTS chat_reports (
  id           TEXT    PRIMARY KEY,
  chat_id      TEXT    NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  reporter_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason       TEXT    NOT NULL,
  note         TEXT    NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_chat_reports_open ON chat_reports(resolved_at, created_at);

-- ───────────────────────── Profile posts: likes ─────────────────────────
-- A post of a public profile is an ordinary `posts` row whose channel has type 'vane'; it shows on /@handle once its status is 'sent'.
-- A like on it (any signed-in account may like). Deleting the post or the account removes its likes.
CREATE TABLE IF NOT EXISTS profile_post_likes (
  post_id     TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_post_likes_user ON profile_post_likes(user_id, created_at DESC);

-- What a profile shows and who may find it: whether the "Liked" and "Reposted" tabs are public, and whether search engines may list the page
-- (show_in_search, migrations/0018-profile-search.sql; 0 = the page says noindex and is left out of the sitemap).
-- No row = all public and searchable; the owner always sees their own.
CREATE TABLE IF NOT EXISTS profile_feed_prefs (
  user_id        TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_liked     INTEGER NOT NULL DEFAULT 1 CHECK (show_liked IN (0, 1)),
  show_reposted  INTEGER NOT NULL DEFAULT 1 CHECK (show_reposted IN (0, 1)),
  show_in_search INTEGER NOT NULL DEFAULT 1 CHECK (show_in_search IN (0, 1)),
  updated_at     INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Profile posts: reposts (migrations/0017-profile-post-reposts.sql) ─────────────────────────
-- Reposting puts someone else's public post on your own page too, tagged as a repost. Any signed-in account may repost; taking it back
-- always works. Deleting the post or the account removes its reposts.
CREATE TABLE IF NOT EXISTS profile_post_reposts (
  post_id     TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_post_reposts_user ON profile_post_reposts(user_id, created_at DESC);

-- ───────────────────────── Profile posts: comments (migrations/0016-profile-post-comments.sql) ─────────────────────────
-- A reply to a profile post (the feed and the public vaneapp.dev/@handle page). Any signed-in account may comment, whether or not
-- they themselves have a public profile. Deleting the post or the account removes its comments.
CREATE TABLE IF NOT EXISTS profile_post_comments (
  id          TEXT    PRIMARY KEY,
  post_id     TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  parent_id   TEXT    REFERENCES profile_post_comments(id) ON DELETE CASCADE   -- NULL for a comment, the top-level comment's id for a reply (migrations/0019-comment-replies.sql)
);
CREATE INDEX IF NOT EXISTS idx_post_comments_post ON profile_post_comments(post_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_post_comments_parent ON profile_post_comments(parent_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_post_comments_user ON profile_post_comments(user_id, created_at DESC);

-- ───────────────────────── Chat: Activity (migrations/0014-activity.sql) ─────────────────────────
-- One row per pair: `visitor_id` opened the public page of `profile_user_id`. `last_at` is the latest visit (a new one counts only 30 minutes after
-- the last), `visits` how many separate visits there were. Rows older than 30 days are not shown and are cleared now and then.
CREATE TABLE IF NOT EXISTS profile_visits (
  profile_user_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visitor_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_at         INTEGER NOT NULL DEFAULT (unixepoch()),
  last_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  visits           INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (profile_user_id, visitor_id),
  CHECK (profile_user_id != visitor_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_profile_visits_recent ON profile_visits(profile_user_id, last_at DESC);

-- Per person: whether their own visits are recorded and shown (on by default; turning it off also hides everybody's visits from them), and when they
-- last opened Activity (what is new is everything after it). No row = the defaults.
CREATE TABLE IF NOT EXISTS activity_state (
  user_id         TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  show_my_visits  INTEGER NOT NULL DEFAULT 1 CHECK (show_my_visits IN (0, 1)),
  seen_at         INTEGER NOT NULL DEFAULT 0,
  updated_at      INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Visit alerts: how often the same visitor is announced ─────────────────────────
-- See lib/chatactivity.ts. No row = the default (once in 3 days).
CREATE TABLE IF NOT EXISTS activity_prefs (
  user_id         TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  visit_gap_days  INTEGER NOT NULL DEFAULT 3 CHECK (visit_gap_days BETWEEN -1 AND 30),
  updated_at      INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Extra API posts given to one account ─────────────────────────
-- See lib/apiextra.ts. Added to the plan's own API posts every month; until_at NULL = no end date.
CREATE TABLE IF NOT EXISTS user_api_extra (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  posts       INTEGER NOT NULL CHECK (posts > 0),
  until_at    INTEGER,
  note        TEXT,
  updated_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- ───────────────────────── Hashtags (migrations/0019-hashtags.sql) ─────────────────────────
-- One row per (post, tag), only for posts on the author's own page (the 'vane' channel). `tag` is the normalised form (NFKC, lower case, no '#').
-- `at` is when the post goes live (its scheduled time): the order of a tag's page and the window of "trending". Whether the post is public
-- (sent, its author live and not hidden) is decided when it is read, never stored here. Removing a post removes its rows.
CREATE TABLE IF NOT EXISTS post_hashtags (
  post_id  TEXT    NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  tag      TEXT    NOT NULL,
  at       INTEGER NOT NULL,
  PRIMARY KEY (post_id, tag)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_post_hashtags_tag ON post_hashtags(tag, at DESC, post_id DESC);
CREATE INDEX IF NOT EXISTS idx_post_hashtags_at  ON post_hashtags(at);

-- Tags the admin hid: they are not shown in trending, suggestions or as a page (404), and their posts stay on their authors' profiles.
CREATE TABLE IF NOT EXISTS hashtag_blocks (
  tag         TEXT    PRIMARY KEY,
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;

-- ───────────────────────── Post moderation (migrations/0020-post-moderation.sql) ─────────────────────────
-- One report per person per post. `post_id` has no foreign key on purpose: the report stays after the post is removed, and `content` / `image`
-- keep what was reported, so the admin can still see what the decision was about.
CREATE TABLE IF NOT EXISTS post_reports (
  id           TEXT    PRIMARY KEY,                              -- uuid
  post_id      TEXT    NOT NULL,
  author_id    TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_id  TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason       TEXT    NOT NULL,                                 -- a key of POST_REPORT_REASONS in functions/api/lib/postmoderation.ts
  details      TEXT    NOT NULL DEFAULT '',
  content      TEXT    NOT NULL DEFAULT '',
  image        TEXT,
  status       TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'removed')),
  created_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  handled_at   INTEGER,
  UNIQUE (post_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_post_reports_status ON post_reports(status, created_at);

-- A row = this account may not publish to its Vane profile (so not to the feed either). Other networks are not affected.
CREATE TABLE IF NOT EXISTS feed_blocks (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- What moderation tells an author. Shown in the Activity tab of the chat.
CREATE TABLE IF NOT EXISTS moderation_notices (
  id          TEXT    PRIMARY KEY,                               -- uuid
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('post_removed', 'posting_blocked', 'posting_unblocked')),
  post_text   TEXT    NOT NULL DEFAULT '',
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_moderation_notices_user ON moderation_notices(user_id, created_at DESC);

-- ───────────────────────── Account moderation (migrations/0021-account-moderation.sql) ─────────────────────────
-- A row whose until_at is NULL (permanent) or in the future = the account cannot sign in, use its API keys or publish.
CREATE TABLE IF NOT EXISTS account_bans (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL,
  until_at    INTEGER,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- A warning from moderation. Shown in the Activity tab of the chat.
CREATE TABLE IF NOT EXISTS account_warnings (
  id          TEXT    PRIMARY KEY,                               -- uuid
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_account_warnings_user ON account_warnings(user_id, created_at DESC);

-- ───────────────────────── Moderation of comments (migrations/0022-comment-moderation.sql) ─────────────────────────
CREATE TABLE IF NOT EXISTS comment_reports (
  id          TEXT    PRIMARY KEY,                               -- uuid
  comment_id  TEXT    NOT NULL,
  post_id     TEXT    NOT NULL,
  author_id   TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_id TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL,                                  -- a key of POST_REPORT_REASONS in functions/api/lib/postmoderation.ts
  details     TEXT    NOT NULL DEFAULT '',
  body        TEXT    NOT NULL,                                  -- the comment as it was reported
  status      TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'dismissed', 'removed')),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  handled_at  INTEGER,
  UNIQUE (comment_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS idx_comment_reports_status ON comment_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comment_reports_author ON comment_reports(author_id, status);

-- A row here = this account may not comment or reply.
CREATE TABLE IF NOT EXISTS comment_blocks (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- What the author reads in the Activity tab of the chat (a removed comment, all comments removed, commenting switched off or on).
CREATE TABLE IF NOT EXISTS comment_notices (
  id          TEXT    PRIMARY KEY,                               -- uuid
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT    NOT NULL CHECK (kind IN ('comment_removed', 'comments_removed', 'commenting_blocked', 'commenting_unblocked')),
  post_text   TEXT    NOT NULL DEFAULT '',                       -- the start of the comment (comment_removed) or how many were removed (comments_removed)
  reason      TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_comment_notices_user ON comment_notices(user_id, created_at DESC);

-- ───────────────────────── Feed only accounts (migrations/0030-feed-accounts.sql) ─────────────────────────
-- A person who joined the feed without connecting a network: live in the feed with the Vane channel alone. terms_at: when they accepted the Terms.
CREATE TABLE IF NOT EXISTS feed_accounts (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  terms_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Cowork phase 5: clients inside a workspace and read-only report links for them (migrations/0030-workspace-clients.sql)
CREATE TABLE IF NOT EXISTS workspace_clients (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  logo_url      TEXT,                                                 -- a picture from the owner's Library, shown on the client's report
  channel_ids   TEXT    NOT NULL DEFAULT '[]',                        -- JSON array of the owner's channel ids
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_clients_name ON workspace_clients(workspace_id, lower(name));
-- A link that shows one client's results, read-only. Only the SHA-256 of the token is stored; the token lives in the link's #fragment.
CREATE TABLE IF NOT EXISTS client_report_links (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  client_id     TEXT    NOT NULL REFERENCES workspace_clients(id) ON DELETE CASCADE,
  token_hash    TEXT    NOT NULL UNIQUE,
  days          INTEGER NOT NULL DEFAULT 30,                          -- the period the report shows: 7, 30 or 90
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  last_used_at  INTEGER,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_client_report_links_ws ON client_report_links(workspace_id, client_id);

-- Cowork workspace: ideas board and mind map (migrations/0031-workspace-ideas.sql)
CREATE TABLE IF NOT EXISTS workspace_ideas (
  id            TEXT    PRIMARY KEY,                                  -- uuid
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  author_id     TEXT    REFERENCES users(id) ON DELETE SET NULL,
  title         TEXT    NOT NULL,
  body          TEXT    NOT NULL DEFAULT '',
  color         TEXT    NOT NULL DEFAULT 'yellow',                    -- yellow, pink, blue, green, violet, orange
  x             INTEGER NOT NULL DEFAULT 0,                           -- the place on the board
  y             INTEGER NOT NULL DEFAULT 0,
  status        TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'planned', 'used', 'archived')),
  item_id       TEXT,                                                 -- the draft post made from it
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_ideas_ws ON workspace_ideas(workspace_id, status);
CREATE TABLE IF NOT EXISTS workspace_idea_votes (
  idea_id   TEXT NOT NULL REFERENCES workspace_ideas(id) ON DELETE CASCADE,
  user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (idea_id, user_id)
);
CREATE TABLE IF NOT EXISTS workspace_idea_comments (
  id          TEXT    PRIMARY KEY,
  idea_id     TEXT    NOT NULL REFERENCES workspace_ideas(id) ON DELETE CASCADE,
  author_id   TEXT    REFERENCES users(id) ON DELETE SET NULL,
  body        TEXT    NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_idea_comments ON workspace_idea_comments(idea_id, created_at);
CREATE TABLE IF NOT EXISTS workspace_map_nodes (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  label         TEXT    NOT NULL,
  note          TEXT    NOT NULL DEFAULT '',
  color         TEXT    NOT NULL DEFAULT 'violet',
  x             INTEGER NOT NULL DEFAULT 0,
  y             INTEGER NOT NULL DEFAULT 0,
  idea_id       TEXT    REFERENCES workspace_ideas(id) ON DELETE SET NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_map_nodes_ws ON workspace_map_nodes(workspace_id);
CREATE TABLE IF NOT EXISTS workspace_map_edges (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  from_id       TEXT    NOT NULL REFERENCES workspace_map_nodes(id) ON DELETE CASCADE,
  to_id         TEXT    NOT NULL REFERENCES workspace_map_nodes(id) ON DELETE CASCADE,
  UNIQUE (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_map_edges_ws ON workspace_map_edges(workspace_id);

-- Cowork workspace: tasks, campaigns and goals (migrations/0032-workspace-tasks-plan.sql)
CREATE TABLE IF NOT EXISTS workspace_campaigns (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  color         TEXT    NOT NULL DEFAULT 'violet',
  starts        TEXT    NOT NULL,                                     -- YYYY-MM-DD
  ends          TEXT    NOT NULL,
  note          TEXT    NOT NULL DEFAULT '',
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_campaigns_ws ON workspace_campaigns(workspace_id, starts);
CREATE TABLE IF NOT EXISTS workspace_goals (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title         TEXT    NOT NULL,
  target        INTEGER NOT NULL DEFAULT 0,
  current       INTEGER NOT NULL DEFAULT 0,
  unit          TEXT    NOT NULL DEFAULT '',                          -- "posts", "followers" …
  due           TEXT,
  campaign_id   TEXT    REFERENCES workspace_campaigns(id) ON DELETE SET NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_goals_ws ON workspace_goals(workspace_id);
CREATE TABLE IF NOT EXISTS workspace_tasks (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title         TEXT    NOT NULL,
  notes         TEXT    NOT NULL DEFAULT '',
  status        TEXT    NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  assignee_id   TEXT    REFERENCES users(id) ON DELETE SET NULL,
  due           TEXT,                                                 -- YYYY-MM-DD
  item_id       TEXT,                                                 -- a post this task is about
  campaign_id   TEXT    REFERENCES workspace_campaigns(id) ON DELETE SET NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_tasks_ws ON workspace_tasks(workspace_id, status);

-- Cowork workspace: settings (migrations/0033-workspace-settings.sql)
CREATE TABLE IF NOT EXISTS workspace_settings (
  workspace_id      TEXT    PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  analytics_viewers INTEGER NOT NULL DEFAULT 0     -- 1 = members with the Viewer role may also open Analytics (read-only)
);

-- Cowork workspace: team playbook (migrations/0034-workspace-playbook.sql)
CREATE TABLE IF NOT EXISTS workspace_playbook (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  claim         TEXT    NOT NULL,                                     -- "Posts with a question get ~40% more reactions"
  advice        TEXT    NOT NULL DEFAULT '',                          -- what to do about it
  n             INTEGER NOT NULL DEFAULT 0,                           -- how many posts it rests on
  confidence    TEXT    NOT NULL DEFAULT 'low',
  saved_by      TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (workspace_id, claim)
);

-- Cowork workspace: experiments (migrations/0035-workspace-experiments.sql)
CREATE TABLE IF NOT EXISTS workspace_experiments (
  id            TEXT    PRIMARY KEY,
  workspace_id  TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  question      TEXT    NOT NULL DEFAULT '',                          -- "Do posts with a picture get more reactions?"
  a_label       TEXT    NOT NULL,
  b_label       TEXT    NOT NULL,
  created_by    TEXT    REFERENCES users(id) ON DELETE SET NULL,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_workspace_experiments_ws ON workspace_experiments(workspace_id);
CREATE TABLE IF NOT EXISTS workspace_experiment_items (
  item_id        TEXT NOT NULL PRIMARY KEY REFERENCES workspace_items(id) ON DELETE CASCADE,   -- a post is in at most one experiment
  experiment_id  TEXT NOT NULL REFERENCES workspace_experiments(id) ON DELETE CASCADE,
  variant        TEXT NOT NULL CHECK (variant IN ('a', 'b'))
);
CREATE INDEX IF NOT EXISTS idx_workspace_experiment_items_exp ON workspace_experiment_items(experiment_id);

-- Cowork workspace: brand rules (migrations/0036-workspace-brand.sql)
CREATE TABLE IF NOT EXISTS workspace_brand (
  workspace_id   TEXT    PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  tone           TEXT    NOT NULL DEFAULT '',
  banned         TEXT    NOT NULL DEFAULT '[]',     -- JSON array of words or short phrases
  required_tags  TEXT    NOT NULL DEFAULT '[]',     -- JSON array of hashtags (with the #)
  updated_at     INTEGER NOT NULL DEFAULT (unixepoch())
);
-- Who is in the workspace right now, where their pointer is and what they are touching.
-- One row per member, overwritten every second or two; rows older than a few seconds count as "gone".
CREATE TABLE IF NOT EXISTS workspace_presence (
  workspace_id TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  view         TEXT    NOT NULL DEFAULT '',     -- section id: posts, map, ideas …
  item         TEXT    NOT NULL DEFAULT '',     -- the post / idea / task that is open
  node         TEXT    NOT NULL DEFAULT '',     -- the map node or idea note being held
  typing       INTEGER NOT NULL DEFAULT 0,      -- 1 while a text field has focus
  x            REAL,                            -- pointer on the board (board units), NULL when it is elsewhere
  y            REAL,
  nx           REAL,                            -- live position of the node being dragged
  ny           REAL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_presence_seen ON workspace_presence(workspace_id, updated_at);

-- ───────────────────────── Cowork: Notion connection (migrations/0039-workspace-notion.sql) ─────────────────────────
CREATE TABLE IF NOT EXISTS workspace_notion (
  workspace_id    TEXT    PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  token_enc       TEXT    NOT NULL,
  database_id     TEXT    NOT NULL,
  database_title  TEXT    NOT NULL DEFAULT '',
  title_prop      TEXT    NOT NULL,                 -- the name of the database's title property
  text_prop       TEXT    NOT NULL DEFAULT '',      -- a text property to read the post from ('' = the page body)
  connected_by    TEXT    NOT NULL REFERENCES users(id),
  connected_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  last_import_at  INTEGER
);
-- Which Notion pages became posts here (direction 'in') and which posts were sent to Notion ('out'). One row each, so nothing is imported or sent twice.
CREATE TABLE IF NOT EXISTS workspace_notion_pages (
  workspace_id    TEXT    NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  notion_page_id  TEXT    NOT NULL,                 -- 'pending:<item id>' while a send is under way
  item_id         TEXT    NOT NULL REFERENCES workspace_items(id) ON DELETE CASCADE,
  direction       TEXT    NOT NULL CHECK (direction IN ('in', 'out')),
  url             TEXT    NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (workspace_id, notion_page_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_wsnotion_item ON workspace_notion_pages(item_id);

-- Pro Lab (closed; migrations/0041-pro-lab.sql): the solo part of the workspace as an add-on to Pro, and the two catalog rows that sell it (both off).
CREATE TABLE IF NOT EXISTS lab_pass (
  user_id             TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status              TEXT    NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'past_due', 'canceled')),
  current_period_end  INTEGER,                                                  -- NULL = no end date (granted by hand)
  provider            TEXT    NOT NULL DEFAULT 'manual',
  created_at          INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at          INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT OR IGNORE INTO plans (id, kind, name, tagline, price_cents, features, limits, cta_label, is_public, is_active, sort) VALUES
  ('lab', 'addon', 'Pro Lab', 'The solo workspace on top of Pro: ideas, mind map, library, Notion, plan and AI in the editor.', 699,
   '["Ideas board, mind map, content plan and tasks","Library of snippets, hashtag sets and brand rules","Notion in and out, AI in the post editor","What works and experiments on your own results"]',
   '{}', 'Add Pro Lab', 0, 0, 62),
  ('pro-lab', 'plan', 'Pro + Lab', 'Pro Dashboard and Pro Lab in one payment.', 1999,
   '["Everything in Pro Dashboard: 1,000 posts a month, unlimited channels","Everything in Pro Lab: ideas, mind map, library, Notion, plan, AI in the editor"]',
   '{"postsPerMonth":1000,"aiCredits":30,"storageMb":100,"overagePostUsd":0.015,"overageAiPostUsd":0.045}', 'Get Pro + Lab', 0, 0, 63);

-- ───────────────────────── Creator (closed): media kit, deals, weekly coach (migrations/0042-creator.sql) ─────────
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

-- Creator: one notice a day per page (migrations/0043-creator-notice.sql)
CREATE TABLE IF NOT EXISTS creator_notice (
  user_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  what     TEXT NOT NULL,
  day      TEXT NOT NULL,
  PRIMARY KEY (user_id, what, day)
);

-- Link click counts (migrations/0045-link-clicks.sql)
CREATE TABLE IF NOT EXISTS link_clicks (
  code          TEXT    PRIMARY KEY,
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id      TEXT,
  network       TEXT    NOT NULL DEFAULT '',
  url           TEXT    NOT NULL,      -- the link as the author wrote it (what the media kit shows)
  target        TEXT    NOT NULL,      -- where the visitor is sent: the same link, with utm_source when the post asked for it
  clicks        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  last_click_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_link_clicks_user ON link_clicks (user_id, created_at DESC);

-- Your own Telegram bot for messages from your assistant (migrations/0046-notifier.sql)
CREATE TABLE IF NOT EXISTS notifier_bots (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_enc   TEXT    NOT NULL,
  chat_id     TEXT    NOT NULL,
  bot_name    TEXT    NOT NULL DEFAULT '',
  day         TEXT    NOT NULL DEFAULT '',
  sent        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  hook_secret TEXT    NOT NULL DEFAULT '',
  run_hours   TEXT    NOT NULL DEFAULT '8,13,19',   -- migrations/0048-agent-schedule.sql
  run_tz      TEXT    NOT NULL DEFAULT 'Europe/Kyiv',
  last_slot   TEXT    NOT NULL DEFAULT ''
);
-- "Run now" requests sent from that bot (migrations/0047-agent-requests.sql)
CREATE TABLE IF NOT EXISTS agent_requests (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text        TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  taken_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_requests_user ON agent_requests(user_id, taken_at, id);
-- Replies to you, watched by your own bot (migrations/0049-reply-watch.sql)
CREATE TABLE IF NOT EXISTS reply_watch (
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  network     TEXT    NOT NULL,                 -- bluesky | mastodon | hn | devto
  handle      TEXT    NOT NULL,
  primed      INTEGER NOT NULL DEFAULT 0,       -- 0: the first check only remembers what is already there, so nothing old floods in
  checked_at  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, network, handle)
);
CREATE TABLE IF NOT EXISTS reply_seen (
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key         TEXT    NOT NULL,
  seen_at     INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX IF NOT EXISTS idx_reply_watch_checked ON reply_watch(checked_at);

-- Inbox (migrations/0050-inbox.sql)
CREATE TABLE IF NOT EXISTS inbox_items (
  id          TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id  TEXT,                              -- the channel it came to (no foreign key: the channels table is rebuilt by some migrations); NULL: a watched account (read-only)
  network     TEXT    NOT NULL,
  ext_key     TEXT    NOT NULL,                  -- the item on its network, e.g. at://… or the Mastodon status uri
  kind        TEXT    NOT NULL DEFAULT 'reply',  -- reply | mention | quote
  author      TEXT    NOT NULL DEFAULT '',
  author_name TEXT    NOT NULL DEFAULT '',
  avatar      TEXT    NOT NULL DEFAULT '',
  text        TEXT    NOT NULL DEFAULT '',
  url         TEXT    NOT NULL DEFAULT '',
  on_text     TEXT    NOT NULL DEFAULT '',       -- what it answers: your post or comment
  reply_ref   TEXT    NOT NULL DEFAULT '',       -- JSON the network needs to answer (Bluesky root/parent, Mastodon status id)
  status      TEXT    NOT NULL DEFAULT 'open',   -- open | done
  replied_at  INTEGER,
  reply_text  TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  found_at    INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (user_id, ext_key)
);
CREATE INDEX IF NOT EXISTS idx_inbox_user ON inbox_items(user_id, status, created_at DESC);
CREATE TABLE IF NOT EXISTS inbox_sync (
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id  TEXT    NOT NULL,
  session_enc TEXT    NOT NULL DEFAULT '',       -- Bluesky access token, encrypted, reused until it expires
  session_exp INTEGER NOT NULL DEFAULT 0,
  primed      INTEGER NOT NULL DEFAULT 0,        -- 0: the first sync fills the list without pinging the Telegram bot
  synced_at   INTEGER NOT NULL DEFAULT 0,
  error       TEXT    NOT NULL DEFAULT '',
  PRIMARY KEY (user_id, channel_id)
);
-- people who opened Inbox: only they are synced by the cron
CREATE TABLE IF NOT EXISTS inbox_users (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  opened_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Vane Inbox bot (migrations/0052-inbox-bot.sql)
CREATE TABLE IF NOT EXISTS inbox_bot (
  user_id     TEXT    PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  chat_id     TEXT    NOT NULL UNIQUE,
  lang        TEXT    NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'ru')),
  alerts      INTEGER NOT NULL DEFAULT 1 CHECK (alerts IN (0, 1)),
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS inbox_bot_links (
  code        TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ibl_user ON inbox_bot_links(user_id);

-- Channel groups (migrations/0053-channel-groups.sql)
CREATE TABLE IF NOT EXISTS channel_groups (
  id          TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  position    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_cg_user ON channel_groups(user_id, position);
CREATE TABLE IF NOT EXISTS channel_group_members (
  group_id    TEXT NOT NULL REFERENCES channel_groups(id) ON DELETE CASCADE,
  channel_id  TEXT NOT NULL,   -- no foreign key: the channels table is rebuilt whenever a network is added; listGroups joins it, so a deleted channel just drops out
  PRIMARY KEY (group_id, channel_id)
);
CREATE INDEX IF NOT EXISTS idx_cgm_channel ON channel_group_members(channel_id);

-- ───────────────────────── Eolian connect (see migrations/0054-eolian-connect.sql) ─────────────────────────
CREATE TABLE IF NOT EXISTS eolian_connect_codes (
  code_hash     TEXT    PRIMARY KEY,                                  -- sha256 of the one-time code
  user_id       TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri  TEXT    NOT NULL,
  expires_at    INTEGER NOT NULL,
  used_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_eolian_connect_codes_exp ON eolian_connect_codes(expires_at);

-- Videos sent once, and posts published outside Vane (migrations/0055-temp-video-outside-posts.sql)
CREATE TABLE IF NOT EXISTS temp_media (
  r2_key      TEXT    PRIMARY KEY,
  user_id     TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  size_bytes  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_temp_media_user ON temp_media(user_id);

CREATE TABLE IF NOT EXISTS outside_posts (
  id           TEXT    PRIMARY KEY,
  user_id      TEXT    NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  channel_id   TEXT    NOT NULL,   -- no foreign key: the channels table is rebuilt whenever a network is added; every reader joins it
  external_id  TEXT    NOT NULL,
  content      TEXT    NOT NULL DEFAULT '',
  media        TEXT    NOT NULL DEFAULT '' CHECK (media IN ('', 'image', 'video')),
  sent_at      INTEGER NOT NULL,
  stage        INTEGER NOT NULL,   -- as in post_metrics: the age the numbers below were read at
  taken_at     INTEGER NOT NULL,
  likes        INTEGER,
  replies      INTEGER,
  reposts      INTEGER,
  day_likes    INTEGER,            -- the numbers a day after publishing, for comparing posts at the same age
  day_replies  INTEGER,
  day_reposts  INTEGER,
  UNIQUE (channel_id, external_id)
);
CREATE INDEX IF NOT EXISTS idx_outside_user ON outside_posts(user_id, sent_at);
CREATE TABLE IF NOT EXISTS outside_sync (
  channel_id  TEXT    PRIMARY KEY,
  checked_at  INTEGER NOT NULL
);
