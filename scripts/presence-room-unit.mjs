#!/usr/bin/env node
/** The real-time presence room (worker/src/presence.ts): who sees whom, beats passed on at once, saves, leaving, viewer limits.   npm run test:unit */
import { build } from 'esbuild';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'vane-unit-'));
writeFileSync(join(dir, 'entry.ts'), `export * from '${process.cwd()}/worker/src/presence.ts';`);
await build({ entryPoints: [join(dir, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', outfile: join(dir, 'all.mjs'), logLevel: 'silent' });
const { PresenceRoom, cleanBeat } = await import(pathToFileURL(join(dir, 'all.mjs')).href);
rmSync(dir, { recursive: true, force: true });

let passed = 0;
const failed = [];
const check = (name, cond) => { if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed.push(name); console.log(`  ✗ ${name}`); } };

// a fake of the Workers runtime: sockets with attachments, WebSocketPair, a 101 Response
class Sock { constructor() { this.out = []; this.att = null; } send(s) { this.out.push(JSON.parse(s)); } serializeAttachment(a) { this.att = JSON.parse(JSON.stringify(a)); } deserializeAttachment() { return this.att; } }
globalThis.WebSocketPair = function () { const c = new Sock(), s = new Sock(); return { 0: c, 1: s }; };
const RealResponse = globalThis.Response;
globalThis.Response = function (body, init = {}) { if (init.status === 101) return { status: 101, webSocket: init.webSocket }; return new RealResponse(body, init); };
const socks = [];
const state = { acceptWebSocket: (ws) => socks.push(ws), getWebSockets: () => socks };
const room = new PresenceRoom(state);
const join_ = async (u, label, role) => { const r = await room.fetch(new Request(`https://p/room?u=${u}&label=${label}&role=${role}`, { headers: { Upgrade: 'websocket' } })); return socks[socks.length - 1]; };
const ID = '11111111-1111-4111-8111-111111111111';

console.log('\nJoining and beats');
const a = await join_('ua', 'Anna', 'owner');
check('the first one in gets an empty room', a.out[0].type === 'peers' && a.out[0].peers.length === 0);
await room.webSocketMessage(a, JSON.stringify({ type: 'beat', view: 'ideas', x: 120.4, y: 88, node: ID, nx: 300, ny: 200 }));
const b = await join_('ub', 'Ben', 'editor');
check('who joins next sees who is there and what they hold', b.out[0].peers.length === 1 && b.out[0].peers[0].label === 'Anna' && b.out[0].peers[0].node === ID && b.out[0].peers[0].x === 120);
await room.webSocketMessage(b, JSON.stringify({ type: 'beat', view: 'posts', item: ID, typing: true }));
const toA = a.out.filter((m) => m.type === 'peer');
check('a beat reaches the others at once, not the sender', toA.length === 1 && toA[0].peer.id === 'ub' && toA[0].peer.typing === true && !b.out.some((m) => m.type === 'peer'));
const v = await join_('uv', 'Vic', 'viewer');
await room.webSocketMessage(v, JSON.stringify({ type: 'beat', view: 'ideas', node: ID, typing: true, x: 5, y: 5 }));
const fromV = a.out.filter((m) => m.type === 'peer' && m.peer.id === 'uv')[0];
check('a viewer shows a pointer but never holds or types', fromV && fromV.peer.node === '' && fromV.peer.typing === false && fromV.peer.x === 5);
check('junk is cleaned: unknown views, bad ids, huge numbers', JSON.stringify(cleanBeat({ view: 'admin', item: 'x', x: 1e9, node: ID }, 'owner')) === JSON.stringify({ view: '', item: '', node: ID, typing: false, x: null, y: null, nx: null, ny: null, act: '' }));

console.log('\nSaves and leaving');
await room.webSocketMessage(b, '{"type":"changed"}');
check('a save tells the others to reload now', a.out.some((m) => m.type === 'changed' && m.by === 'ub') && !b.out.some((m) => m.type === 'changed'));
const b2 = await join_('ub', 'Ben', 'editor');
socks.splice(socks.indexOf(b), 1); await room.webSocketClose(b);
check('closing one of two tabs of the same person does not make them leave', !a.out.some((m) => m.type === 'leave'));
socks.splice(socks.indexOf(b2), 1); await room.webSocketClose(b2);
check('closing the last tab does', a.out.some((m) => m.type === 'leave' && m.id === 'ub'));
const before = a.out.length;
await room.webSocketMessage(a, 'x'.repeat(5000));
await room.webSocketMessage(a, 'not json');
check('oversized or broken messages are ignored', a.out.length === before);
check('only WebSockets are accepted', (await room.fetch(new Request('https://p/room?u=x'))).status === 426);

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) { for (const f of failed) console.log(` FAILED: ${f}`); process.exit(1); }
