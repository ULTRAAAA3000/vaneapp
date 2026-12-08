/**
 * vaneapp.dev/sitemap-profiles.xml — the Authors page and every enabled, publishable author profile (not the ones the admin hid, and not the
 * ones whose author switched off "show my page in search engines", lib/profilesearch.ts). Linked from robots.txt.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../types';
import { ROOT_DOMAIN } from './api/lib/hosts';
import { withHiddenFilter } from './api/lib/profilepromo';
import { withSearchFilter } from './api/lib/profilesearch';

const esc = (s: string): string => s.replace(/&/g, '&amp;');

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const { results } = await withHiddenFilter((hidden) => withSearchFilter((search) => env.DB
    .prepare(
      `SELECT p.handle, p.updated_at FROM profiles p
        WHERE p.enabled = 1 AND EXISTS (SELECT 1 FROM channels c WHERE c.user_id = p.user_id AND c.is_active = 1 AND c.type != 'vane') ${hidden} ${search}
        ORDER BY p.updated_at DESC LIMIT 50000`,
    )
    .all<{ handle: string; updated_at: number }>()));
  const site = `https://${ROOT_DOMAIN}`;
  const urls = `<url><loc>${esc(site)}/authors</loc></url>` + results
    .map((r) => `<url><loc>${esc(site)}/@${esc(r.handle)}</loc><lastmod>${new Date(r.updated_at * 1000).toISOString().slice(0, 10)}</lastmod></url>`)
    .join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
};
