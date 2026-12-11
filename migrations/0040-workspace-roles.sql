-- Cowork workspace: more roles and a place for each person's name and duties. Run ONCE:  npm run db:migrate:workspace-roles
-- `role` keeps its three base values (owner, editor, viewer); `team_role` says which of the finer roles a base role is:
--   editor + 'manager'  = a manager: everything an editor does, and may approve or return posts (never schedules, never manages people or the plan)
--   viewer + 'analyst'  = an analyst: reads everything, including Analytics and the insights, but changes nothing
-- display_name is how the person is shown to the team; title and duties are set by the owner ("Copywriter", "Writes the Instagram posts, checks facts").
ALTER TABLE workspace_members ADD COLUMN team_role    TEXT NOT NULL DEFAULT '';
ALTER TABLE workspace_members ADD COLUMN display_name TEXT NOT NULL DEFAULT '';
ALTER TABLE workspace_members ADD COLUMN title        TEXT NOT NULL DEFAULT '';
ALTER TABLE workspace_members ADD COLUMN duties       TEXT NOT NULL DEFAULT '';
ALTER TABLE workspace_invites ADD COLUMN team_role    TEXT NOT NULL DEFAULT '';
ALTER TABLE workspace_invites ADD COLUMN title        TEXT NOT NULL DEFAULT '';
