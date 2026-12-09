/**
 * Public profiles, admin side (/admin → Profiles).
 *
 * GET /api/admin/profiles?referral=<userId>   the invite-link numbers of one author: { code, clicks, signups }
 * GET /api/admin/profiles?q=&page=1[&view=visible|indexed|unindexed|offline]   every public profile (search by handle, name or e-mail, 25 per page) with its owner, topics, links, bio
 *                                      and what the admin decided (check mark, hidden, in the promotion program, pinned, note), plus the totals and which topics people picked.
 *                                      Also whether the page can be seen in a browser (`visible`, and `why` when not) and whether search engines may list it (`indexed`;
 *                                      `searchOff`: visible, but the author switched search off), and `meta`: the title, description, address and picture a search result
 *                                      or a link preview shows. view: only the visible ones / the indexed ones / the visible ones that are not indexed / the ones nobody can see.
 * PUT /api/admin/profiles { userId, verified?, hidden?, participant?, pinned?, pinDays?, pinRank?, note? }
 *                                      change what the admin decided about one profile. Pinning is not visible to the public; the check mark is.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { audit, requireAdmin } from '../lib/admin';
import { referralStats } from '../lib/applications';
import { ROOT_DOMAIN } from '../lib/hosts';
import { fail, isRecord, json, methodNotAllowed, readJson, UUID_RE } from '../lib/http';
import { interestStats, parseTopics } from '../lib/interests';
import { profileMeta } from '../lib/profilemeta';
import { visibility } from '../lib/profileindex';
import { parsePromoPatch, pinActive, setPromo } from '../lib/profilepromo';
import { isMissing as searchMissing, SEARCHABLE_COL } from '../lib/profilesearch';
import { likeEscape } from '../lib/range';
import { isMissingTable } from '../lib/socials';

const PAGE = 25;

interface Row {
  user_id: string; handle: string; name: string; bio: string; avatar_key: string | null; background_key: string | null; links: string; enabled: number; created_at: number; searchable: number;
  email: string; channels: number; topics: string | null; skipped: number | null;
  verified: number; hidden: number; pinned: number; pin_rank: number; pin_until: number | null; note: string;
  app_status: string | null; open_reports: number; participant: number;
}

const links = (raw: string): { label: string; url: string }[] => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((l): l is { label: string; url: string } => typeof l?.url === 'string').slice(0, 8) : [];
  } catch {
    return [];
  }
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const refOf = url.searchParams.get('referral');   // the invite-link numbers of one author, for the profile drawer
  if (refOf !== null) {
    if (!UUID_RE.test(refOf)) return fail(400, 'referral must be a user id.');
    return json({ ok: true, referral: await referralStats(env, refOf) });
  }
  const search = (url.searchParams.get('q') ?? '').trim().slice(0, 100);
  const page = Math.max(1, Math.min(10_000, Number(url.searchParams.get('page')) || 1));
  const like = `%${likeEscape(search)}%`;
  const where = `(?1 = '' OR p.handle LIKE ?2 ESCAPE '\\' OR p.name LIKE ?2 ESCAPE '\\' OR u.email LIKE ?2 ESCAPE '\\')`;
  // what "live" means (the page opens) and "searchable" (the author left the search switch on), as SQL; the search switch is not there on a database without its migration: then everybody is searchable
  const LIVE = `(p.enabled = 1 AND EXISTS (SELECT 1 FROM channels c WHERE c.user_id = p.user_id AND c.is_active = 1 AND c.type != 'vane') AND COALESCE(m.hidden, 0) = 0)`;
  const view = url.searchParams.get('view') ?? '';
  const ask = (searchable: string) => {
    const viewSql = view === 'visible' ? `AND ${LIVE}` : view === 'indexed' ? `AND ${LIVE} AND ${searchable} = 1` : view === 'unindexed' ? `AND ${LIVE} AND ${searchable} = 0` : view === 'offline' ? `AND NOT ${LIVE}` : '';
    return env.DB.batch([
      env.DB
        .prepare(
          `SELECT p.user_id, p.handle, p.name, p.bio, p.avatar_key, p.background_key, p.links, p.enabled, p.created_at, u.email, ${searchable} AS searchable,
                  (SELECT COUNT(*) FROM channels c WHERE c.user_id = p.user_id AND c.is_active = 1 AND c.type != 'vane') AS channels,
                  i.topics, i.skipped,
                  COALESCE(m.verified, 0) AS verified, COALESCE(m.hidden, 0) AS hidden, COALESCE(m.pinned, 0) AS pinned,
                  COALESCE(m.pin_rank, 0) AS pin_rank, m.pin_until, COALESCE(m.note, '') AS note,
                  (SELECT a.status FROM promo_applications a WHERE a.user_id = p.user_id ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1) AS app_status,
                  (SELECT COUNT(*) FROM profile_reports r WHERE r.profile_user_id = p.user_id AND r.status = 'open') AS open_reports,
                  EXISTS (SELECT 1 FROM program_members g WHERE g.user_id = p.user_id) AS participant
             FROM profiles p
             JOIN users u ON u.id = p.user_id
             LEFT JOIN user_interests i ON i.user_id = p.user_id
             LEFT JOIN profile_promos m ON m.user_id = p.user_id
            WHERE ${where} ${viewSql}
            ORDER BY COALESCE(m.verified, 0) DESC, COALESCE(m.pinned, 0) DESC, p.created_at DESC
            LIMIT ?3 OFFSET ?4`,
        )
        .bind(search, like, PAGE, (page - 1) * PAGE),
      env.DB.prepare(`SELECT COUNT(*) AS n FROM profiles p JOIN users u ON u.id = p.user_id LEFT JOIN profile_promos m ON m.user_id = p.user_id WHERE ${where} ${viewSql}`).bind(search, like),
      env.DB.prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(${LIVE}), 0) AS live,
                COALESCE(SUM(${LIVE} AND ${searchable} = 1), 0) AS indexed,
                COALESCE(SUM(${LIVE} AND ${searchable} = 0), 0) AS unindexed,
                COALESCE(SUM(m.verified), 0) AS verified,
                COALESCE(SUM(m.pinned = 1 AND (m.pin_until IS NULL OR m.pin_until > unixepoch())), 0) AS pinned,
                COALESCE(SUM(m.hidden), 0) AS hidden
           FROM profiles p LEFT JOIN profile_promos m ON m.user_id = p.user_id`,
      ),
    ]);
  };
  try {
    let batch;
    try { batch = await ask(SEARCHABLE_COL); } catch (err) { if (!searchMissing(err)) throw err; batch = await ask('1'); }
    const [list, count, totals] = batch;
    const t = (totals.results[0] ?? {}) as { total?: number; live?: number; indexed?: number; unindexed?: number; verified?: number; pinned?: number; hidden?: number };
    const site = `https://${ROOT_DOMAIN}`;
    const media = (key: string | null): string | null => (key ? `${site}/api/media/${key}` : null);
    return json({
      ok: true,
      page,
      pageSize: PAGE,
      total: (count.results[0] as { n: number }).n,
      totals: { profiles: t.total ?? 0, live: t.live ?? 0, indexed: t.indexed ?? 0, unindexed: t.unindexed ?? 0, offline: (t.total ?? 0) - (t.live ?? 0), verified: t.verified ?? 0, pinned: t.pinned ?? 0, hidden: t.hidden ?? 0 },
      interests: await interestStats(env),
      profiles: (list.results as unknown as Row[]).map((r) => {
        const vis = visibility({ enabled: r.enabled === 1, channels: r.channels, hidden: r.hidden === 1, searchable: r.searchable === 1 });
        return {
        userId: r.user_id,
        handle: r.handle,
        name: r.name,
        bio: r.bio,
        avatarUrl: r.avatar_key ? `/api/media/${r.avatar_key}` : null,
        links: links(r.links),
        enabled: r.enabled === 1,
        live: vis.visible,
        indexed: vis.indexed,
        searchOff: vis.searchOff,
        why: vis.why,
        meta: profileMeta({ handle: r.handle, name: r.name, bio: r.bio, site, avatar: media(r.avatar_key), background: media(r.background_key) }),
        channels: r.channels,
        email: r.email,
        createdAt: r.created_at,
        topics: parseTopics(r.topics),
        skippedTopics: r.skipped === 1,
        verified: r.verified === 1,
        hidden: r.hidden === 1,
        pinned: pinActive({ pinned: r.pinned, pin_until: r.pin_until }),
        pinRank: r.pin_rank,
        pinUntil: r.pin_until,
        note: r.note,
        application: r.app_status,
        openReports: r.open_reports,
        participant: r.participant === 1,
        };
      }),
    });
  } catch (err) {
    console.error('admin profiles list failed', err instanceof Error ? err.message : 'unknown');
    return fail(503, 'The Authors tables are missing. Run: npm run db:migrate:authors');
  }
};

export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireAdmin(request, env);
  if (!auth.ok) return auth.response;
  const parsed = await readJson(request, 2048);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data;
  if (!isRecord(b) || typeof b.userId !== 'string' || !UUID_RE.test(b.userId)) return fail(400, 'userId is required.');
  const v = parsePromoPatch(b);
  if (!v.ok) return fail(400, v.error);
  const own = await env.DB.prepare('SELECT 1 AS x FROM profiles WHERE user_id = ?1').bind(b.userId).first();
  if (!own) return fail(404, 'That person has no public profile.');
  let row;
  try {
    row = await setPromo(env, b.userId, v.patch);
  } catch (err) {
    if (isMissingTable(err)) return fail(503, 'The Authors tables are missing. Run: npm run db:migrate:authors');
    throw err;
  }
  await audit(env, request, 'profile.promo', b.userId, v.patch);
  return json({ ok: true, verified: row.verified === 1, hidden: row.hidden === 1, pinned: pinActive(row), pinRank: row.pin_rank, pinUntil: row.pin_until, note: row.note });
};

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET, PUT');
