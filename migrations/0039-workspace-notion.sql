-- Cowork workspace: Notion connection (one Notion database per workspace, connected by the owner). Run ONCE:  npm run db:migrate:workspace-notion
-- Safe to run again. The Notion token is stored encrypted and is never sent back to any page.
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
