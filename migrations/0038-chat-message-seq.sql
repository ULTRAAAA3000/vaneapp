-- Chat messages get a number inside their chat (1, 2, 3 …). The API shows that number instead of the table-wide id, so nobody can read
-- how many messages the whole site holds from the id of their own message. The internal id stays for ordering and "read up to".
--
-- Run ONCE on a database created before this existed: Cloudflare → D1 → vane-db → Console, paste this whole file, Execute.
-- (A fresh database from schema.sql already has it.)
ALTER TABLE chat_messages ADD COLUMN seq INTEGER NOT NULL DEFAULT 0;
UPDATE chat_messages SET seq = (SELECT COUNT(*) FROM chat_messages o WHERE o.chat_id = chat_messages.chat_id AND o.id <= chat_messages.id) WHERE seq = 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_messages_seq ON chat_messages(chat_id, seq);
