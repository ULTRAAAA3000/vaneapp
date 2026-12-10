/**
 * Cowork: clients inside one workspace (an agency's customers) and the read-only report for each.
 * A client is a named group of the OWNER's channels. A post belongs to a client when it has channels and all of them are the client's;
 * a post across two clients belongs to none (it is shown without a client filter). The report link works like the approval link: the secret token
 * is in the #fragment, only its SHA-256 is stored, and it shows results only, never the team's talk, e-mails, credentials or other clients.
 */
import type { Env } from '../../../types';
import { hashApiKey } from './apikeys';
import { ownerChannels } from './workspaceitems';
import { ownerOwnsMedia } from './library';
import { isAnalyticsPro } from './analyticsdata';
import { loadPerformance, type PerfRow } from './mcppro';
import { findInsights, type Insight } from './insights';
import type { Workspace } from './workspace';

export const CLIENTS_MAX = 20;
export const NAME_MAX = 60;
export const REPORT_DAYS = [7, 30, 90] as const;
export const LINK_DAYS_MAX = 90;
const nowS = (): number => Math.floor(Date.now() / 1000);
const tokenOf = (): string => Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, '0')).join('');

export interface Client { id: string; name: string; logoUrl: string | null; channelIds: string[]; createdAt: number }
type Fields = { name: string; logoUrl: string | null; channelIds: string[] };
type Row = { id: string; name: string; logo_url: string | null; channel_ids: string; created_at: number };
const toClient = (r: Row): Client => ({ id: r.id, name: r.name, logoUrl: r.logo_url, channelIds: JSON.parse(r.channel_ids) as string[], createdAt: r.created_at });

export async function listClients(env: Env, workspaceId: string): Promise<Client[]> {
  const { results } = await env.DB.prepare('SELECT id, name, logo_url, channel_ids, created_at FROM workspace_clients WHERE workspace_id = ?1 ORDER BY lower(name) LIMIT 50').bind(workspaceId).all<Row>();
  return results.map(toClient);
}
export async function getClient(env: Env, workspaceId: string, id: string): Promise<Client | null> {
  const r = await env.DB.prepare('SELECT id, name, logo_url, channel_ids, created_at FROM workspace_clients WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).first<Row>();
  return r ? toClient(r) : null;
}

export type Saved = { ok: true; id: string } | { ok: false; status: 400 | 404 | 409; error: string };

/** Channels must be the owner's own; the logo must be a file from the owner's Library. */
async function check(env: Env, ws: Workspace, f: Fields, origin: string): Promise<Saved | null> {
  const name = f.name.trim();
  if (!name || name.length > NAME_MAX) return { ok: false, status: 400, error: `Give the client a name (up to ${NAME_MAX} characters).` };
  const own = new Set((await ownerChannels(env, ws.ownerId)).map((c) => c.id));
  if (f.channelIds.length === 0 || f.channelIds.length > 30 || f.channelIds.some((c) => !own.has(c))) return { ok: false, status: 400, error: 'Choose one or more of your own channels for this client.' };
  if (f.logoUrl && !(await ownerOwnsMedia(env, ws.ownerId, f.logoUrl, origin))) return { ok: false, status: 400, error: 'The logo must be a picture from your Library.' };
  return null;
}

export async function createClient(env: Env, ws: Workspace, f: Fields, origin: string): Promise<Saved> {
  const bad = await check(env, ws, f, origin);
  if (bad) return bad;
  const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM workspace_clients WHERE workspace_id = ?1').bind(ws.id).first<{ n: number }>();
  if ((n?.n ?? 0) >= CLIENTS_MAX) return { ok: false, status: 409, error: `A workspace keeps up to ${CLIENTS_MAX} clients.` };
  const id = crypto.randomUUID();
  try {
    await env.DB.prepare('INSERT INTO workspace_clients (id, workspace_id, name, logo_url, channel_ids) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, ws.id, f.name.trim(), f.logoUrl || null, JSON.stringify([...new Set(f.channelIds)])).run();
  } catch { return { ok: false, status: 409, error: 'A client with this name already exists.' }; }
  return { ok: true, id };
}

export async function updateClient(env: Env, ws: Workspace, id: string, f: Fields, origin: string): Promise<Saved> {
  if (!(await getClient(env, ws.id, id))) return { ok: false, status: 404, error: 'Not found.' };
  const bad = await check(env, ws, f, origin);
  if (bad) return bad;
  try {
    await env.DB.prepare('UPDATE workspace_clients SET name = ?3, logo_url = ?4, channel_ids = ?5 WHERE id = ?1 AND workspace_id = ?2').bind(id, ws.id, f.name.trim(), f.logoUrl || null, JSON.stringify([...new Set(f.channelIds)])).run();
  } catch { return { ok: false, status: 409, error: 'A client with this name already exists.' }; }
  return { ok: true, id };
}

export async function deleteClient(env: Env, workspaceId: string, id: string): Promise<boolean> {
  return (await env.DB.prepare('DELETE FROM workspace_clients WHERE id = ?1 AND workspace_id = ?2').bind(id, workspaceId).run()).meta.changes > 0;
}

/** Does this post (its channels) belong to the client? Empty channel lists belong to nobody. */
export const itemBelongs = (channelIds: string[], client: Client): boolean => channelIds.length > 0 && channelIds.every((c) => client.channelIds.includes(c));

// ───────────────────────── report links ─────────────────────────
export interface ReportLinkInfo { id: string; clientId: string; days: number; expiresAt: number; lastUsedAt: number | null; createdAt: number }

export async function createReportLink(env: Env, ws: Workspace, by: string, clientId: string, days: number, validDays: number): Promise<{ ok: true; id: string; token: string; expiresAt: number } | { ok: false; status: 400 | 404; error: string }> {
  if (!(await getClient(env, ws.id, clientId))) return { ok: false, status: 404, error: 'Not found.' };
  const d = (REPORT_DAYS as readonly number[]).includes(days) ? days : 30;
  const id = crypto.randomUUID(), token = tokenOf(), expiresAt = nowS() + Math.min(Math.max(1, Math.floor(validDays)), LINK_DAYS_MAX) * 86400;
  await env.DB.prepare('INSERT INTO client_report_links (id, workspace_id, client_id, token_hash, days, created_by, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(id, ws.id, clientId, await hashApiKey(token), d, by, expiresAt).run();
  return { ok: true, id, token, expiresAt };
}

export async function listReportLinks(env: Env, workspaceId: string): Promise<ReportLinkInfo[]> {
  const { results } = await env.DB.prepare('SELECT id, client_id, days, expires_at, last_used_at, created_at FROM client_report_links WHERE workspace_id = ?1 AND revoked_at IS NULL AND expires_at > ?2 ORDER BY created_at DESC LIMIT 50')
    .bind(workspaceId, nowS()).all<{ id: string; client_id: string; days: number; expires_at: number; last_used_at: number | null; created_at: number }>();
  return results.map((r) => ({ id: r.id, clientId: r.client_id, days: r.days, expiresAt: r.expires_at, lastUsedAt: r.last_used_at, createdAt: r.created_at }));
}

export async function revokeReportLink(env: Env, workspaceId: string, id: string): Promise<boolean> {
  return (await env.DB.prepare('UPDATE client_report_links SET revoked_at = unixepoch() WHERE id = ?1 AND workspace_id = ?2 AND revoked_at IS NULL').bind(id, workspaceId).run()).meta.changes > 0;
}

/** Unknown, revoked and expired all look the same. */
export async function resolveReportLink(env: Env, token: string): Promise<{ id: string; workspaceId: string; clientId: string; days: number; ownerId: string } | null> {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const r = await env.DB
    .prepare('SELECT l.id, l.workspace_id, l.client_id, l.days, w.owner_id FROM client_report_links l JOIN workspaces w ON w.id = l.workspace_id WHERE l.token_hash = ?1 AND l.revoked_at IS NULL AND l.expires_at > ?2')
    .bind(await hashApiKey(token), nowS()).first<{ id: string; workspace_id: string; client_id: string; days: number; owner_id: string }>();
  if (!r) return null;
  await env.DB.prepare('UPDATE client_report_links SET last_used_at = unixepoch() WHERE id = ?1').bind(r.id).run();
  return { id: r.id, workspaceId: r.workspace_id, clientId: r.client_id, days: r.days, ownerId: r.owner_id };
}

// ───────────────────────── the report ─────────────────────────
export interface ClientReport {
  client: { name: string; logoUrl: string | null };
  days: number; since: number; generatedAt: number;
  published: number;
  networks: { network: string; posts: number; measured: number; views: number | null; reactions: number }[];
  best: { network: string; sentAt: number; text: string; views: number | null; reactions: number }[];
  comingUp: { text: string; networks: string; at: number }[];
  /** only when the owner has Analytics Pro: what the numbers say (the same honest findings as in the Insights tab) */
  whatWorked: { title: string; claim: string; trust: string }[] | null;
  note: string;
}
const reactionsOf = (r: PerfRow): number => (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0);
const hasNumbers = (r: PerfRow): boolean => r.views !== null || r.likes !== null || r.replies !== null || r.reposts !== null;
const excerpt = (s: string): string => (s.length > 140 ? s.slice(0, 137).trimEnd() + '…' : s);

/** What the client may see: counts and results of THEIR channels, the best posts, what is lined up. No e-mails, comments, ids or channel handles. */
export async function buildClientReport(env: Env, ownerId: string, workspaceId: string, client: Client, days: number, now: number, tz: string): Promise<ClientReport> {
  const since = now - days * 86400;
  const rows = await loadPerformance(env, ownerId, since, 300, client.channelIds);
  const by = new Map<string, PerfRow[]>();
  for (const r of rows) by.set(r.type, [...(by.get(r.type) ?? []), r]);
  const networks = [...by.entries()].map(([network, rs]) => {
    const m = rs.filter(hasNumbers);
    const views = m.filter((r) => r.views !== null);
    return { network, posts: rs.length, measured: m.length, views: views.length ? views.reduce((a, r) => a + (r.views ?? 0), 0) : null, reactions: m.reduce((a, r) => a + reactionsOf(r), 0) };
  }).sort((a, b) => b.posts - a.posts);
  const best = rows.filter(hasNumbers).sort((a, b) => reactionsOf(b) - reactionsOf(a) || (b.views ?? 0) - (a.views ?? 0)).slice(0, 3).filter((r) => reactionsOf(r) > 0 || (r.views ?? 0) > 0)
    .map((r) => ({ network: r.type, sentAt: r.sent_at, text: excerpt(r.snippet), views: r.views, reactions: reactionsOf(r) }));
  const names = new Map((await ownerChannels(env, ownerId)).map((c) => [c.id, c.type]));
  const { results } = await env.DB
    .prepare("SELECT content, channel_ids, scheduled_at FROM workspace_items WHERE workspace_id = ?1 AND status IN ('approved','scheduled') AND scheduled_at >= ?2 AND scheduled_at < ?3 ORDER BY scheduled_at LIMIT 60")
    .bind(workspaceId, now, now + 14 * 86400).all<{ content: string; channel_ids: string; scheduled_at: number }>();
  const comingUp = results.filter((r) => itemBelongs(JSON.parse(r.channel_ids) as string[], client)).slice(0, 5)
    .map((r) => ({ text: excerpt(r.content), networks: [...new Set((JSON.parse(r.channel_ids) as string[]).map((c) => names.get(c) ?? 'channel'))].join(', '), at: r.scheduled_at }));
  let whatWorked: ClientReport['whatWorked'] = null;
  let note = 'Results are read one day after each post was published. Some networks do not share results, so their numbers are not shown.';
  if (await isAnalyticsPro(env, ownerId)) {
    const f = findInsights(await loadPerformance(env, ownerId, now - 90 * 86400, 300, client.channelIds), { tz });
    whatWorked = f.enough ? f.insights.map((i: Insight) => ({ title: i.title, claim: i.claim, trust: i.confidence })) : [];
    if (!f.enough) note += ' There are not enough posts with results yet to say what works best.';
  }
  return { client: { name: client.name, logoUrl: client.logoUrl }, days, since, generatedAt: now, published: rows.length, networks, best, comingUp, whatWorked, note };
}
