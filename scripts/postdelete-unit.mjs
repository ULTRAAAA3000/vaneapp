#!/usr/bin/env node
/** The author deletes their own post (lib/postmoderation.ts → deleteOwnPost): only theirs, only the copy on the Vane page.   npm run test:unit */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

let passed = 0, failed = 0;
const check = (name, ok) => { if (ok) passed++; else failed++; console.log(`  ${ok ? '✓' : '✗'} ${name}`); };

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync('schema.sql', 'utf8'));
db.exec("INSERT INTO users (id, email) VALUES ('u1', 'a@example.com'), ('u2', 'b@example.com')");
db.exec("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('v1', 'u1', 'vane', '@a', '{}'), ('t1', 'u1', 'telegram', 'T', 'x')");
db.exec("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status) VALUES ('p1', 'g', 'u1', 'v1', 'hi', 1, 'sent'), ('p2', 'g', 'u1', 't1', 'hi', 1, 'sent')");
db.exec("INSERT INTO profile_post_likes (post_id, user_id) VALUES ('p1', 'u2')");

// the SQL of the function itself, run on the real schema
const src = readFileSync('functions/api/lib/postmoderation.ts', 'utf8');
const sql = src.slice(src.indexOf('export async function deleteOwnPost')).match(/`(DELETE FROM posts[\s\S]*?)`/)[1];
const del = (user, post) => Number(db.prepare(sql).run({ '?1': user, '?2': post }).changes);
const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

console.log('\nDeleting your own post');
check('somebody else cannot delete it', del('u2', 'p1') === 0 && count('posts') === 2);
check('the author can, through the id of the post on the page', del('u1', 'p1') === 1);
check('the copy sent to another network stays', db.prepare('SELECT id FROM posts').get().id === 'p2');
check('its likes go with it', count('profile_post_likes') === 0);
check('a second time there is nothing to delete', del('u1', 'p1') === 0);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
