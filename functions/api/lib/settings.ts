/** Admin-editable switches. Stored in D1 (`settings`), cached per isolate for a few seconds. */
import type { Env } from '../../../types';

export interface Settings {
  block_hosting: boolean;       // refuse sign-in / sign-up from the hosting + VPN networks on the blocklist (preset rows)
  block_tor: boolean;           // refuse Tor exit nodes (Cloudflare reports them as country "T1")
  block_vpn_api: boolean;       // ask the VPN/proxy lookup API about every address (needs PROXYCHECK_KEY)
  auto_ban: boolean;            // ban addresses that brute-force or mass-register
  auto_ban_login_fails: number; // failed sign-ins from one address within 15 min (the soft throttle is 30, so this is sustained abuse)
  auto_ban_registers: number;   // sign-up attempts from one address within 1 h (the soft throttle is 10)
  auto_ban_hours: number;       // how long an automatic ban lasts
  registration_open: boolean;   // kill switch for new sign-ups
  track_visits: boolean;        // record page views for the Traffic tab
  enforce_limits: boolean;      // apply the plan limits for connected channels and Library storage (the post quota is ALWAYS a hard stop, see lib/postgate.ts)
  checkout_preview: boolean;    // lets a browser signed into /admin open the checkout before any payment method is connected (nothing can be bought)
  modules_off: string;          // comma-separated ids of the modules switched off in /admin → Modules (see lib/modules.ts)
  modules_on: string;           // comma-separated ids of the PREVIEW modules (closed previews, e.g. Cowork) the admin has opened for everybody; a preview module is off until it is listed here
  modules_stable: string;       // comma-separated ids of preview modules that have left the Beta (the "Beta" label is gone); they are also listed in modules_on
  ai_budget_usd: number;        // monthly budget for AI model calls, shown against the real spend in /admin → AI (0 = none)
  beta_mode: boolean;           // Beta mode (see lib/beta.ts): every pay button says "Public in Beta", nothing can be bought, new sign-ups get the Beta plan
  beta_days: number;            // how many days a Beta plan lasts (from sign-up, or from an admin grant that gives no number of days)
  beta_earlybird: boolean;      // accounts created while Beta mode is on become Beta testers: they keep the Early Bird price (beta_discount_percent off) for life
  beta_discount_percent: number; // the Early Bird price of a Beta tester, in percent off the plan's price at checkout
  beta_off: string;             // comma-separated keys of what the Beta plan does NOT include (module:<id>, integration:<id>, network:<id>), set in /admin → Beta
  guest_days: number;           // how many days a guest account's session/plan lasts before it quietly falls back to the Free Trial
  guest_off: string;            // comma-separated module:<id> keys a guest account may NOT use, set in /admin → Guests (see lib/guest.ts)
}

export const DEFAULT_SETTINGS: Settings = {
  block_hosting: true,
  block_tor: true,
  block_vpn_api: true,
  auto_ban: true,
  auto_ban_login_fails: 60,
  auto_ban_registers: 20,
  auto_ban_hours: 24,
  registration_open: true,
  track_visits: true,
  enforce_limits: false,
  checkout_preview: false,
  modules_off: '',
  modules_on: '',
  modules_stable: '',
  ai_budget_usd: 0,
  beta_mode: false,
  beta_days: 30,
  beta_earlybird: true,
  beta_discount_percent: 20,
  beta_off: '',
  guest_days: 30,
  // Default: a guest account can only create and schedule posts. Every other module is locked until the admin opens one in /admin → Guests.
  guest_off: 'module:studio,module:analytics,module:ai,module:library,module:snippets,module:drafts,module:agents,module:feeds,module:profile,module:messages,module:shortcuts,module:claude,module:notion,module:wordpress,module:automation,module:obsidian,module:cowork',
};

/** [min, max, decimals allowed] */
const RANGES: Partial<Record<keyof Settings, [number, number, boolean?]>> = {
  auto_ban_login_fails: [3, 1000],
  auto_ban_registers: [2, 1000],
  auto_ban_hours: [1, 24 * 365],
  ai_budget_usd: [0, 1_000_000, true],
  beta_days: [1, 3650],
  beta_discount_percent: [1, 90],
  guest_days: [1, 365],
};

const TTL_MS = 15_000;
let cache: { at: number; value: Settings } | null = null;

export async function getSettings(env: Env): Promise<Settings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  const out: Settings = { ...DEFAULT_SETTINGS };
  try {
    const { results } = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
    for (const r of results) {
      if (!(r.key in DEFAULT_SETTINGS)) continue;
      const k = r.key as keyof Settings;
      try {
        const v: unknown = JSON.parse(r.value);
        if (typeof v === typeof DEFAULT_SETTINGS[k]) (out as unknown as Record<string, unknown>)[k] = v;
      } catch {
        /* ignore a corrupt row: the default stays */
      }
    }
  } catch {
    /* settings table missing (schema not applied yet): defaults */
  }
  cache = { at: Date.now(), value: out };
  return out;
}

/** Validates and stores a partial update. Returns an error string or null. */
export async function saveSettings(env: Env, patch: Record<string, unknown>): Promise<string | null> {
  const stmts: D1PreparedStatement[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS)) return `Unknown setting: ${k}`;
    const key = k as keyof Settings;
    if (typeof v !== typeof DEFAULT_SETTINGS[key]) return `Setting ${k} must be a ${typeof DEFAULT_SETTINGS[key]}`;
    const range = RANGES[key];
    if (range && (typeof v !== 'number' || !Number.isFinite(v) || (!range[2] && !Number.isInteger(v)) || v < range[0] || v > range[1])) {
      return `Setting ${k} must be ${range[2] ? 'a number' : 'a whole number'} between ${range[0]} and ${range[1]}`;
    }
    stmts.push(
      env.DB.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, unixepoch())
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ).bind(k, JSON.stringify(v)),
    );
  }
  if (stmts.length) await env.DB.batch(stmts);
  cache = null;
  return null;
}

export const invalidateSettings = (): void => {
  cache = null;
};
