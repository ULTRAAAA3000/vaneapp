#!/usr/bin/env node
/** The search over every product (/api/search, functions/api/search.ts): only your own things, every kind, every host may call it.   npm run test:unit */
import { build } from 'esbuild';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
writeFileSync(join(dir, 'entry.ts'), `export * as s from '${process.cwd()}/functions/api/search.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { s } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });
let passed = 0; const failed = [];
const check = (name, cond, extra = '') => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name} ${extra}`); } };

const db = new DatabaseSync(':memory:');
db.exec(readFileSync('schema.sql', 'utf8'));
const mk = (sql) => ({ args: [], bind(...a) { const c = mk(sql); c.args = a; return c; }, async first() { return db.prepare(sql).get(...this.args) ?? null; }, async all() { return { results: db.prepare(sql).all(...this.args) }; }, async run() { db.prepare(sql).run(...this.args); return {}; } });
const env = { DB: { prepare: mk } };
db.exec(`INSERT INTO users (id, email) VALUES ('u', 'u@x.io'), ('o', 'o@x.io');
  INSERT INTO channels (id, user_id, type, name, credentials) VALUES ('c', 'u', 'bluesky', 'me', '{}'), ('oc', 'o', 'bluesky', 'other', '{}');
  INSERT INTO posts (id, group_id, user_id, channel_id, content, scheduled_at, status, sent_at) VALUES ('p1', 'g1', 'u', 'c', 'Launch week thread', 1, 'sent', 1), ('p2', 'g2', 'o', 'oc', 'Launch of someone else', 1, 'sent', 1);
  INSERT INTO post_drafts (id, user_id, content, updated_at) VALUES ('d1', 'u', 'Launch draft', 2);
  INSERT INTO post_snippets (id, user_id, title, body) VALUES ('s1', 'u', 'Launch footer', 'see you');
  INSERT INTO inbox_items (id, user_id, network, ext_key, text, author, created_at) VALUES ('i1', 'u', 'bluesky', 'k', 'Congrats on the launch!', 'maya', 3);
  INSERT INTO workspaces (id, owner_id, name) VALUES ('w', 'u', 'Team');
  INSERT INTO workspace_items (id, workspace_id, author_id, content) VALUES ('wi', 'w', 'u', 'Launch post for the team');
  INSERT INTO workspace_ideas (id, workspace_id, title) VALUES ('id1', 'w', 'Launch idea');
  INSERT INTO workspace_tasks (id, workspace_id, title) VALUES ('t1', 'w', 'Launch checklist');`);
const hits = await s.searchAll(env, 'u', 'launch');
const kinds = hits.map((h) => h.kind).sort().join(',');
check('every kind is found', kinds === 'Draft,Idea,Inbox,Post,Snippet,Task,Workspace post', kinds);
check('nothing of another account', !hits.some((h) => h.id === 'p2'));
check('each hit says which product opens it', hits.find((h) => h.kind === 'Post').product === 'analytics' && hits.find((h) => h.kind === 'Workspace post').path === '#/posts/wi' && hits.find((h) => h.kind === 'Inbox').product === 'inbox');
check('a % in the query is taken literally', (await s.searchAll(env, 'u', '%')).length === 0);
db.exec('DROP TABLE inbox_items');
check('a missing table is skipped, the rest still found', (await s.searchAll(env, 'u', 'launch')).length === 6);
const mw = readFileSync('functions/_middleware.ts', 'utf8');
check('every product host may call it', (mw.match(/'\/api\/search'/g) || []).length === 7);
const sh = readFileSync('public/assets/ws-shell.js', 'utf8');
check('the shell opens it from Ctrl K, "/" and the Search button', sh.includes("'/api/search?q='") && sh.includes("e.key === 'k'") && sh.includes('[data-search]'));
check('the account menu has the profile and Sign out', sh.includes("'profile\"") || (sh.includes("home()) + 'profile") && sh.includes('/api/auth/logout')));
console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { console.log('Failed:\n - ' + failed.join('\n - ')); process.exit(1); }
