#!/usr/bin/env node
/**
 * migrations/0013-profile-posts.sql rebuilds `channels` (SQLite cannot widen a CHECK in place). Dropping that table cascades into every
 * table that hangs off a channel or a post, so each of them has to be copied aside and put back: this runs the file against a database
 * that holds a row in each and checks nothing is gone. (The first version kept only posts and logs and silently emptied
 * post_metrics, channel_followers and analytics_bot_hot: the analytics history.)   npm run test:unit
 */
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

let passed = 0;
const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const TABLES = ['channels', 'posts', 'logs', 'post_metrics', 'channel_followers', 'analytics_bot_hot'];
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
db.exec(readFileSync('schema.sql', 'utf8'));
db.prepare("INSERT INTO users (id, email) VALUES ('u1', 'a@example.com')").run();
db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c1', 'u1', 'telegram', 'C', 'x')").run();
db.prepare("INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status) VALUES ('p1', 'g', 'u1', 'c1', 'hello', 1, 'sent')").run();
db.prepare("INSERT INTO logs (user_id, post_id, channel_id, level, event, message) VALUES ('u1', 'p1', 'c1', 'info', 'post.sent', 'ok')").run();
db.prepare("INSERT INTO post_metrics (post_id, stage, taken_at, views) VALUES ('p1', 1, 5, 42)").run();
db.prepare("INSERT INTO channel_followers (channel_id, day, followers) VALUES ('c1', '2026-12-01', 7)").run();
db.prepare("INSERT INTO analytics_bot_hot (post_id) VALUES ('p1')").run();
const count = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;

console.log('\nThe channels rebuild');
db.exec(readFileSync('migrations/0013-profile-posts.sql', 'utf8'));
for (const t of TABLES) check(`${t}: its row is still there`, count(t) === 1, `now ${count(t)}`);
check('the numbers inside survived too', db.prepare('SELECT views FROM post_metrics').get().views === 42 && db.prepare('SELECT followers FROM channel_followers').get().followers === 7 && db.prepare('SELECT message FROM logs').get().message === 'ok');
check('no helper table is left behind and no foreign key is broken', db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '\\_keep%' ESCAPE '\\'").all().length === 0 && db.prepare('PRAGMA foreign_key_check').all().length === 0);
check('the new tables are there', count('profile_post_likes') === 0 && count('profile_feed_prefs') === 0);
check('the channel can now be of type vane', (() => { try { db.prepare("INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c2', 'u1', 'vane', '@a', '{}')").run(); return true; } catch { return false; } })());
db.exec(readFileSync('migrations/0013-profile-posts.sql', 'utf8'));
check('running it a second time changes nothing (and loses nothing)', TABLES.slice(1).every((t) => count(t) === 1) && count('channels') === 2);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
