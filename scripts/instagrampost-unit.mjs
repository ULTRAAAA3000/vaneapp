#!/usr/bin/env node
/** migrations/0021 rebuilds `channels`: every row hanging off a channel or a post must survive it.   npm run test:unit */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync('schema.sql', 'utf8'));
db.exec("INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')");
db.exec("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c1', 'u1', 'telegram', 'C', 'x')");
db.exec("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status) VALUES ('p1', 'g', 'u1', 'c1', 'hello', 1, 'sent')");

const SQL = readFileSync('migrations/0021-channel-types-instagram.sql', 'utf8');
const TABLES = [...SQL.matchAll(/INSERT OR \w+ INTO (\w+) SELECT \* FROM _keep_/g)].map((m) => m[1]);
// one row in every other table that hangs off the post or the channel: the columns without a default are filled by their type
for (const t of TABLES.filter((n) => n !== 'posts')) {
  const need = db.prepare(`PRAGMA table_info(${t})`).all().filter((c) => c.name === 'post_id' || c.name === 'channel_id' || (c.notnull && c.dflt_value === null) || (c.pk && c.type !== 'INTEGER'));
  const value = (c) => (c.name === 'post_id' ? 'p1' : c.name === 'channel_id' ? 'c1' : c.name === 'user_id' ? 'u1' : c.name === 'level' ? 'info' : c.type === 'INTEGER' ? 1 : 'a');
  db.prepare(`INSERT INTO ${t} (${need.map((c) => c.name).join(',')}) VALUES (${need.map(() => '?').join(',')})`).run(...need.map(value));
}
const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

console.log('\nThe channels rebuild (Instagram)');
const hanging = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND (sql LIKE '%REFERENCES posts(%' OR sql LIKE '%REFERENCES channels(%')").all().map((r) => r.name);
check('every table that hangs off a post or a channel is kept', hanging.every((t) => TABLES.includes(t)), hanging.filter((t) => !TABLES.includes(t)).join(', '));
db.exec(SQL);
db.exec(SQL);
for (const t of TABLES) check(`${t}: its row is still there`, count(t) === 1, `now ${count(t)}`);
check('no foreign key is broken', db.prepare('PRAGMA foreign_key_check').all().length === 0);
check('a channel can be of type instagram', (() => { try { db.exec("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c2', 'u1', 'instagram', '@a', 'x')"); return true; } catch { return false; } })());

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
