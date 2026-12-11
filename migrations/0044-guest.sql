-- Guest mode ("Continue as a guest" on the login page): the plan row. Its numbers are edited in /admin -> Plans, the length and the locks in /admin -> Guests.
INSERT OR IGNORE INTO plans (id, name, tagline, price_cents, features, limits, is_public, sort) VALUES
  ('guest', 'Guest', 'Try Vane with no sign-up.', 0,
   '["5 posts to try it out","Up to 2 connected channels","Create and schedule posts only"]',
   '{"channels":2,"postsLifetime":5,"aiCredits":0,"storageMb":10,"apiAccess":0}', 0, 5);
