-- Cowork launch (final plan text and numbers). Run ONCE on an existing database:  npm run db:migrate:cowork-launch
-- A Cowork row that was never edited in /admin → Plans gets the final text and numbers; an edited row is left alone. Running it again is harmless.
UPDATE plans SET badge = 'For teams', price_cents = 3599, tagline = 'Posting for a team: roles, approval and a client link.',
  features = '["5 seats included (you and 4 teammates); more on request, up to 10","3,000 posts a month for the whole team, 150 AI credits, 500 MB library","Roles: owner, editor, viewer, and the channels each person may use","Nothing goes out without approval; comments and a journal of every step","Approval by a link: your client needs no account","Shared snippets and hashtags, a team calendar, a weekly report","Coming from another paid plan? The rest of your paid period is added as extra days"]',
  limits = '{"postsPerMonth":3000,"seats":5,"aiCredits":150,"storageMb":500,"overagePostUsd":0.015,"overageAiPostUsd":0.045}'
  WHERE id = 'cowork' AND is_public = 0 AND is_active = 0 AND updated_at = created_at;
