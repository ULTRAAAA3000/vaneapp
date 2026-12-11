/**
 * Creator (closed add-on): the media kit, the brand deals and the data behind the Weekly Coach.
 * Everything is the person's own: rows are always read and written with their user id, and the two public pages (/kit/<slug>, /deal/<token>)
 * show only what the person switched on, as plain escaped text (no script runs on them).
 */
import { listLinks } from './linkclicks';
import type { Env } from '../../../types';
import { EMAIL_RE } from './http';
import { followerSummary, listPostResults } from './analyticsdata';

const DAY = 86400;
const now = (): number => Math.floor(Date.now() / 1000);

export const isMissing = (err: unknown): boolean => /no such table|no such column/i.test(err instanceof Error ? err.message : '');
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, '').trim().slice(0, max) : '');
const cleanLine = (v: unknown, max: number): string => clean(v, max * 2).replace(/\s+/g, ' ').slice(0, max);

// ───────────────────────── stats (live numbers from the person's own results)

export interface Stats {
  followers: number; posts: number; reach: number; reactions: number; engagement: number | null;
  channels: { type: string; followers: number }[];
  top: { id: string; text: string; network: string; sentAt: number; views: number; reactions: number }[];
}
const reactionsOf = (r: { likes: number | null; replies: number | null; reposts: number | null }): number => (r.likes ?? 0) + (r.replies ?? 0) + (r.reposts ?? 0);

export async function loadStats(env: Env, userId: string, days = 90, at = now()): Promise<Stats> {
  const since = at - days * DAY;
  const sinceDay = new Date(since * 1000).toISOString().slice(0, 10);
  let rows: Awaited<ReturnType<typeof listPostResults>> = [];
  let fol: Awaited<ReturnType<typeof followerSummary>> = [];
  try { rows = await listPostResults(env, userId, since, 400); } catch { rows = []; }
  try { fol = await followerSummary(env, userId, sinceDay); } catch { fol = []; }
  // engagement = reactions per view, so only posts that report views count in it (Bluesky and others give none)
  const seen = rows.filter((r) => r.views !== null);
  const reach = seen.reduce((a, r) => a + (r.views ?? 0), 0);
  const reactions = seen.reduce((a, r) => a + reactionsOf(r), 0);
  const top = rows
    .map((r) => ({ id: r.id, text: r.content, network: r.type, sentAt: r.sent_at, views: r.views ?? 0, reactions: reactionsOf(r) }))
    .sort((a, b) => b.reactions - a.reactions || b.views - a.views)
    .slice(0, 12);
  return {
    followers: fol.reduce((a, f) => a + (f.now ?? 0), 0),
    posts: rows.length, reach, reactions,
    engagement: reach > 0 ? Math.round((reactions / reach) * 1000) / 10 : null,
    channels: fol.filter((f) => f.now !== null).map((f) => ({ type: f.type, followers: f.now ?? 0 })),
    top,
  };
}

// ───────────────────────── media kit

/** Rendered public kits for a minute (per server instance); any save or takedown clears it. */
export const KIT_CACHE = new Map<string, { html: string; until: number; uid?: string }>();

export const RESERVED_SLUGS = ['admin', 'api', 'app', 'kit', 'deal', 'creator', 'new', 'vane', 'login', 'signup', 'settings', 'pricing', 'workspace', 'studio', 'analytics', 'feed'];
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export interface Rate { label: string; price: string; note: string }
export interface Show { followers: boolean; reach: boolean; engagement: boolean; posts: boolean; top: boolean; links: boolean }
export interface Kit {
  slug: string; title: string; tagline: string; bio: string; niche: string; email: string; accent: string;
  rates: Rate[]; show: Show; topPosts: string[]; published: boolean; updatedAt: number;
}
interface KitRow { slug: string; title: string; tagline: string; bio: string; niche: string; email: string; accent: string; rates: string; show: string; top_posts: string; published: number; updated_at: number }
const json = <T>(s: string, d: T): T => { try { const v = JSON.parse(s); return v === null || v === undefined ? d : (v as T); } catch { return d; } };
export const DEFAULT_SHOW: Show = { followers: true, reach: true, engagement: true, posts: false, top: true, links: false };
const toKit = (r: KitRow): Kit => {
  const show = json<Partial<Show>>(r.show, {});
  return {
    slug: r.slug, title: r.title, tagline: r.tagline, bio: r.bio, niche: r.niche, email: r.email, accent: r.accent,
    rates: json<Rate[]>(r.rates, []), show: { ...DEFAULT_SHOW, ...show }, topPosts: json<string[]>(r.top_posts, []), published: r.published === 1, updatedAt: r.updated_at,
  };
};
export async function getKit(env: Env, userId: string): Promise<Kit | null> {
  const r = await env.DB.prepare('SELECT slug, title, tagline, bio, niche, email, accent, rates, show, top_posts, published, updated_at FROM creator_kits WHERE user_id = ?1').bind(userId).first<KitRow>();
  return r ? toKit(r) : null;
}

export type Saved<T> = { ok: true; value: T } | { ok: false; status: 400 | 409; error: string };

/** Checks and stores the kit. The slug is the public address, so it is unique (409) and a few words are kept back. */
export async function saveKit(env: Env, userId: string, b: Record<string, unknown>): Promise<Saved<Kit>> {
  const slug = typeof b.slug === 'string' ? b.slug.trim().toLowerCase() : '';
  if (slug.length < 3 || slug.length > 30 || !SLUG_RE.test(slug)) return { ok: false, status: 400, error: 'The address is 3 to 30 letters, digits or single dashes, for example anna-travels.' };
  if (RESERVED_SLUGS.includes(slug)) return { ok: false, status: 409, error: 'This address is reserved. Choose another one.' };
  const title = cleanLine(b.title, 60), tagline = cleanLine(b.tagline, 120), niche = cleanLine(b.niche, 40);
  const bio = clean(b.bio, 1200);
  const email = cleanLine(b.email, 120);
  if (email && !EMAIL_RE.test(email)) return { ok: false, status: 400, error: 'The contact e-mail does not look right.' };
  const accent = typeof b.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(b.accent) ? b.accent.toLowerCase() : '#6366f1';
  const rates: Rate[] = [];
  if (Array.isArray(b.rates)) {
    for (const x of b.rates.slice(0, 8)) {
      if (typeof x !== 'object' || x === null) continue;
      const o = x as Record<string, unknown>;
      const label = cleanLine(o.label, 50);
      if (label) rates.push({ label, price: cleanLine(o.price, 30), note: cleanLine(o.note, 120) });
    }
  }
  const sh = typeof b.show === 'object' && b.show !== null ? (b.show as Record<string, unknown>) : {};
  const show: Show = { followers: sh.followers !== false, reach: sh.reach !== false, engagement: sh.engagement !== false, posts: sh.posts === true, top: sh.top !== false, links: sh.links === true };
  // highlights: only the person's own sent posts, at most 6
  const wanted = Array.isArray(b.topPosts) ? b.topPosts.filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x)).slice(0, 6) : [];
  let topPosts: string[] = [];
  if (wanted.length) {
    const { results } = await env.DB.prepare(`SELECT id FROM posts WHERE user_id = ?1 AND status = 'sent' AND id IN (${wanted.map((_, i) => `?${i + 2}`).join(',')})`).bind(userId, ...wanted).all<{ id: string }>();
    const own = new Set(results.map((r) => r.id));
    topPosts = wanted.filter((id) => own.has(id));
  }
  const published = b.published === true;
  if (published && !title) return { ok: false, status: 400, error: 'Add a name or title before you publish the page.' };
  try {
    await env.DB
      .prepare(
        `INSERT INTO creator_kits (user_id, slug, title, tagline, bio, niche, email, accent, rates, show, top_posts, published, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
         ON CONFLICT(user_id) DO UPDATE SET slug=excluded.slug, title=excluded.title, tagline=excluded.tagline, bio=excluded.bio, niche=excluded.niche, email=excluded.email, accent=excluded.accent,
           rates=excluded.rates, show=excluded.show, top_posts=excluded.top_posts, published=excluded.published, updated_at=excluded.updated_at`,
      )
      .bind(userId, slug, title, tagline, bio, niche, email, accent, JSON.stringify(rates), JSON.stringify(show), JSON.stringify(topPosts), published ? 1 : 0, now())
      .run();
  } catch (err) {
    if (/unique/i.test(err instanceof Error ? err.message : '')) return { ok: false, status: 409, error: 'This address is taken. Choose another one.' };
    throw err;
  }
  KIT_CACHE.clear();
  return { ok: true, value: (await getKit(env, userId))! };
}

export interface PublicKit { kit: Kit; stats: { followers?: number; reach?: number; engagement?: number | null; posts?: number; channels?: { type: string; followers: number }[] }; top: Stats['top']; links?: { url: string; clicks: number }[]; days: number }

/** The public view of a kit: only a published kit of a person whose pass is active, and only the numbers the person switched on. */
export async function publicKit(env: Env, slug: string): Promise<PublicKit | null> {
  if (!SLUG_RE.test(slug) || slug.length > 30) return null;
  let row: (KitRow & { user_id: string }) | null;
  try {
    row = await env.DB.prepare('SELECT user_id, slug, title, tagline, bio, niche, email, accent, rates, show, top_posts, published, updated_at FROM creator_kits WHERE slug = ?1').bind(slug).first();
  } catch { return null; }
  if (!row || row.published !== 1) return null;
  const pass = await env.DB.prepare('SELECT status, current_period_end FROM creator_pass WHERE user_id = ?1').bind(row.user_id).first<{ status: string; current_period_end: number | null }>().catch(() => null);
  if (!pass || pass.status !== 'active' || (pass.current_period_end !== null && pass.current_period_end <= now())) return null;
  const kit = toKit(row);
  const s = kit.show.followers || kit.show.reach || kit.show.engagement || kit.show.posts ? await loadStats(env, row.user_id, 90) : null;
  const stats: PublicKit['stats'] = {};
  if (s) {
    if (kit.show.followers) { stats.followers = s.followers; stats.channels = s.channels; }
    if (kit.show.reach) stats.reach = s.reach;
    if (kit.show.engagement) stats.engagement = s.engagement;
    if (kit.show.posts) stats.posts = s.posts;
  }
  let top: Stats['top'] = [];
  if (kit.show.top && kit.topPosts.length) {
    const rows = await listPostResults(env, row.user_id, 0, 1000).catch(() => []);
    top = kit.topPosts.map((id) => rows.find((r) => r.id === id)).filter((r): r is (typeof rows)[number] => Boolean(r))
      .map((r) => ({ id: r.id, text: r.content, network: r.type, sentAt: r.sent_at, views: r.views ?? 0, reactions: reactionsOf(r) }));
  }
  let links: PublicKit['links'];
  if (kit.show.links) {
    const l = await listLinks(env, row.user_id, now() - 90 * 86400, 5);
    links = l.links.filter((x) => x.clicks > 0).map((x) => ({ url: x.url, clicks: x.clicks }));
  }
  return { kit: { ...kit, email: kit.email }, stats, top, links, days: 90 };
}

// ───────────────────────── deals

export const STAGES = ['lead', 'negotiating', 'agreed', 'producing', 'published', 'paid', 'lost'] as const;
export type Stage = (typeof STAGES)[number];
export const DEALS_MAX = 300;
export interface Deliverable { id: string; text: string; done: boolean; postId: string | null }
export interface Deal {
  id: string; brand: string; contact: string; title: string; stage: Stage; valueCents: number; currency: string; dueAt: number | null;
  notes: string; deliverables: Deliverable[]; share: boolean; token: string; createdAt: number; updatedAt: number;
}
interface DealRow { id: string; brand: string; contact: string; title: string; stage: Stage; value_cents: number; currency: string; due_at: number | null; notes: string; deliverables: string; token: string; share: number; created_at: number; updated_at: number }
const DEAL_COLS = 'id, brand, contact, title, stage, value_cents, currency, due_at, notes, deliverables, token, share, created_at, updated_at';
const toDeal = (r: DealRow): Deal => ({
  id: r.id, brand: r.brand, contact: r.contact, title: r.title, stage: r.stage, valueCents: r.value_cents, currency: r.currency, dueAt: r.due_at, notes: r.notes,
  deliverables: json<Deliverable[]>(r.deliverables, []), share: r.share === 1, token: r.token, createdAt: r.created_at, updatedAt: r.updated_at,
});
export async function listDeals(env: Env, userId: string): Promise<Deal[]> {
  const { results } = await env.DB.prepare(`SELECT ${DEAL_COLS} FROM creator_deals WHERE user_id = ?1 ORDER BY updated_at DESC LIMIT ${DEALS_MAX}`).bind(userId).all<DealRow>();
  return results.map(toDeal);
}
export async function getDeal(env: Env, userId: string, id: string): Promise<Deal | null> {
  const r = await env.DB.prepare(`SELECT ${DEAL_COLS} FROM creator_deals WHERE id = ?1 AND user_id = ?2`).bind(id, userId).first<DealRow>();
  return r ? toDeal(r) : null;
}
export const CURRENCIES = ['USD', 'EUR', 'UAH', 'GBP', 'PLN', 'CZK'];
export function randomToken(bytes = 24): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** The fields of a deal from a request body. Returns the part that was sent, validated, or an error sentence. */
export function readDeal(b: Record<string, unknown>, partial: boolean): Partial<Omit<Deal, 'id' | 'token' | 'createdAt' | 'updatedAt'>> | string {
  const out: Partial<Omit<Deal, 'id' | 'token' | 'createdAt' | 'updatedAt'>> = {};
  if (!partial || 'brand' in b) { const v = cleanLine(b.brand, 80); if (!v) return 'Who is the brand?'; out.brand = v; }
  if ('contact' in b) out.contact = cleanLine(b.contact, 120);
  if ('title' in b) out.title = cleanLine(b.title, 120);
  if ('stage' in b) { if (typeof b.stage !== 'string' || !(STAGES as readonly string[]).includes(b.stage)) return 'Unknown stage.'; out.stage = b.stage as Stage; }
  if ('value' in b) {
    const n = Number(b.value);
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000) return 'The value must be between 0 and 10,000,000.';
    out.valueCents = Math.round(n * 100);
  }
  if ('currency' in b) { if (typeof b.currency !== 'string' || !CURRENCIES.includes(b.currency)) return 'Unknown currency.'; out.currency = b.currency; }
  if ('dueAt' in b) {
    if (b.dueAt === null || b.dueAt === '') out.dueAt = null;
    else { const n = Number(b.dueAt); if (!Number.isInteger(n) || n < 0 || n > 4_102_444_800) return 'The date is not valid.'; out.dueAt = n; }
  }
  if ('notes' in b) out.notes = clean(b.notes, 2000);
  if ('share' in b) out.share = b.share === true;
  if ('deliverables' in b) {
    if (!Array.isArray(b.deliverables) || b.deliverables.length > 30) return 'A deal has up to 30 deliverables.';
    const list: Deliverable[] = [];
    for (const x of b.deliverables) {
      if (typeof x !== 'object' || x === null) continue;
      const o = x as Record<string, unknown>;
      const text = cleanLine(o.text, 160);
      if (!text) continue;
      const id = typeof o.id === 'string' && /^[a-z0-9-]{4,40}$/i.test(o.id) ? o.id : randomToken(6);
      list.push({ id, text, done: o.done === true, postId: typeof o.postId === 'string' && /^[0-9a-f-]{36}$/i.test(o.postId) ? o.postId : null });
    }
    out.deliverables = list;
  }
  return out;
}

export async function createDeal(env: Env, userId: string, f: NonNullable<ReturnType<typeof readDeal>> & object): Promise<string | null> {
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM creator_deals WHERE user_id = ?1').bind(userId).first<{ n: number }>();
  if ((count?.n ?? 0) >= DEALS_MAX) return null;
  const id = crypto.randomUUID();
  const d = f as Partial<Deal>;
  await env.DB
    .prepare(`INSERT INTO creator_deals (id, user_id, brand, contact, title, stage, value_cents, currency, due_at, notes, deliverables, token, share) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)`)
    .bind(id, userId, d.brand ?? '', d.contact ?? '', d.title ?? '', d.stage ?? 'lead', d.valueCents ?? 0, d.currency ?? 'USD', d.dueAt ?? null, d.notes ?? '', JSON.stringify(d.deliverables ?? []), randomToken(), d.share ? 1 : 0)
    .run();
  return id;
}

export async function updateDeal(env: Env, userId: string, id: string, f: Partial<Deal>): Promise<boolean> {
  const sets: string[] = [];
  const args: unknown[] = [];
  const put = (col: string, v: unknown): void => { args.push(v); sets.push(`${col} = ?${args.length + 2}`); };
  if (f.brand !== undefined) put('brand', f.brand);
  if (f.contact !== undefined) put('contact', f.contact);
  if (f.title !== undefined) put('title', f.title);
  if (f.stage !== undefined) put('stage', f.stage);
  if (f.valueCents !== undefined) put('value_cents', f.valueCents);
  if (f.currency !== undefined) put('currency', f.currency);
  if (f.dueAt !== undefined) put('due_at', f.dueAt);
  if (f.notes !== undefined) put('notes', f.notes);
  if (f.share !== undefined) put('share', f.share ? 1 : 0);
  if (f.deliverables !== undefined) put('deliverables', JSON.stringify(f.deliverables));
  if (!sets.length) return (await getDeal(env, userId, id)) !== null;
  const r = await env.DB.prepare(`UPDATE creator_deals SET ${sets.join(', ')}, updated_at = unixepoch() WHERE id = ?1 AND user_id = ?2`).bind(id, userId, ...args).run();
  return Boolean(r.meta.changes);
}
export async function deleteDeal(env: Env, userId: string, id: string): Promise<boolean> {
  return Boolean((await env.DB.prepare('DELETE FROM creator_deals WHERE id = ?1 AND user_id = ?2').bind(id, userId).run()).meta.changes);
}
export async function newDealToken(env: Env, userId: string, id: string): Promise<string | null> {
  const t = randomToken();
  const r = await env.DB.prepare('UPDATE creator_deals SET token = ?3, updated_at = unixepoch() WHERE id = ?1 AND user_id = ?2').bind(id, userId, t).run();
  return r.meta.changes ? t : null;
}

export interface DealsSummary { open: number; openCents: number; paidCents: number; monthCents: number; byCurrency: boolean }
/** Money by stage, in the currency most deals use (mixed currencies are never added together: `byCurrency` says so). */
export function summarize(deals: Deal[], at = now()): DealsSummary & { currency: string } {
  const cur = new Map<string, number>();
  for (const d of deals) cur.set(d.currency, (cur.get(d.currency) ?? 0) + 1);
  const main = [...cur.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'USD';
  const same = deals.filter((d) => d.currency === main);
  const open = same.filter((d) => !['paid', 'lost'].includes(d.stage));
  const month = new Date(at * 1000).toISOString().slice(0, 7);
  return {
    currency: main, byCurrency: cur.size > 1, open: deals.filter((d) => !['paid', 'lost'].includes(d.stage)).length,
    openCents: open.reduce((a, d) => a + d.valueCents, 0),
    paidCents: same.filter((d) => d.stage === 'paid').reduce((a, d) => a + d.valueCents, 0),
    monthCents: same.filter((d) => ['agreed', 'producing', 'published'].includes(d.stage) && d.dueAt !== null && new Date(d.dueAt * 1000).toISOString().slice(0, 7) === month).reduce((a, d) => a + d.valueCents, 0),
  };
}

export interface BrandView { brand: string; title: string; stage: Stage; dueAt: number | null; by: string; items: { text: string; done: boolean; result: { views: number; reactions: number; network: string } | null }[] }
/** What the brand sees: no money, no notes, no contact; results only of the posts linked to deliverables that are done. */
export async function brandView(env: Env, token: string): Promise<BrandView | null> {
  if (!/^[0-9a-f]{48}$/.test(token)) return null;
  let row: (DealRow & { user_id: string }) | null;
  try { row = await env.DB.prepare(`SELECT user_id, ${DEAL_COLS} FROM creator_deals WHERE token = ?1`).bind(token).first(); } catch { return null; }
  if (!row || row.share !== 1) return null;
  const pass = await env.DB.prepare('SELECT status, current_period_end FROM creator_pass WHERE user_id = ?1').bind(row.user_id).first<{ status: string; current_period_end: number | null }>().catch(() => null);
  if (!pass || pass.status !== 'active' || (pass.current_period_end !== null && pass.current_period_end <= now())) return null;
  const d = toDeal(row);
  const linked = d.deliverables.filter((x) => x.done && x.postId).map((x) => x.postId as string);
  const results = new Map<string, { views: number; reactions: number; network: string }>();
  if (linked.length) {
    const rows = await listPostResults(env, row.user_id, 0, 400).catch(() => []);
    for (const r of rows) if (linked.includes(r.id)) results.set(r.id, { views: r.views ?? 0, reactions: reactionsOf(r), network: r.type });
  }
  const kit = await getKit(env, row.user_id).catch(() => null);
  return { brand: d.brand, title: d.title, stage: d.stage, dueAt: d.dueAt, by: kit?.title || '', items: d.deliverables.map((x) => ({ text: x.text, done: x.done, result: x.done && x.postId ? results.get(x.postId) ?? null : null })) };
}
