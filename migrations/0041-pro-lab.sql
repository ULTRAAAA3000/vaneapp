-- Pro Lab (closed): the solo part of the Cowork workspace, as an add-on to Pro. Run ONCE:  npm run db:migrate:lab
--   lab_pass: who has it and until when (like ai_pass). An admin switches it on (admin → user → Pro Lab); a payment writes the same row.
--   plans 'lab' = the add-on bought on top of an active Pro; 'pro-lab' = Pro and Lab in one payment. Both stay OFF (not active, not public)
--   until you switch them on in /admin → Plans; the prices below are placeholders to be set there.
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
