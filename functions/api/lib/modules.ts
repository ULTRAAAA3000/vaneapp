import type { Env } from '../../../types';
import { getSettings, invalidateSettings, saveSettings } from './settings';

/**
 * `preview: true` marks a CLOSED PREVIEW: a module that is being built and is off for everybody until the admin opens it (/admin → Modules).
 * Its tab is not shown at all (not even as "Soon") to anybody who is not on the exceptions list, so the owner and the testers added there
 * can use it while the public sees nothing. Switching it on in /admin → Modules opens it for everybody AS A BETA (every place that links it
 * carries a "Beta" label: see openPreviews); switching it off closes it again. A module that has proved itself stops being a preview: drop
 * `preview: true` here and it loses the label and the Closed-previews group.
 */
export interface ModuleDef { id: string; name: string; group: string; about: string; api: string[]; preview?: boolean }

export const MODULES: ModuleDef[] = [
  { id: 'studio', name: 'Vane Studio', group: 'Products', about: 'Video uploads and publishing. Its API answers 503 while it is off.', api: ['/api/video', '/api/v1/video'] },
  { id: 'analytics', name: 'Vane Analytics', group: 'Products', about: 'Results of posts and followers, the Telegram bot. Its API answers 503 while it is off.', api: ['/api/analytics', '/api/v1/analytics'] },
  { id: 'ai', name: 'AI tools', group: 'Dashboard', about: 'The AI writing tools and their history.', api: ['/api/ai'] },
  { id: 'library', name: 'Library', group: 'Dashboard', about: 'Uploaded files and the picker in the editor.', api: ['/api/library'] },
  { id: 'snippets', name: 'Snippets', group: 'Dashboard', about: 'Saved pieces of text.', api: ['/api/snippets'] },
  { id: 'drafts', name: 'Drafts', group: 'Dashboard', about: 'Unfinished posts.', api: ['/api/drafts'] },
  
  { id: 'feeds', name: 'Feeds (RSS)', group: 'Dashboard', about: 'Auto-posting from RSS/Atom feeds. Off: the cron stops posting from feeds too.', api: ['/api/feeds'] },
  { id: 'profile', name: 'Public profile', group: 'Dashboard', about: 'The profile page (/profile), the public vaneapp.dev/@handle page with its posts, likes and "Similar authors" block, following authors, and the public posts feed.', api: ['/api/profile', '/api/follows', '/api/feed'] },
  { id: 'messages', name: 'Messages', group: 'Dashboard', about: 'Chat between authors you follow (/messages): requests, messages, blocking and reports.', api: ['/api/messages'] },
  { id: 'shortcuts', name: 'Apple Shortcuts tab', group: 'Integration tabs', about: 'Only hides the setup page. To stop requests, use Integrations.', api: [] },
  { id: 'claude', name: 'Claude connector tab', group: 'Integration tabs', about: 'Only hides the setup page. To stop requests, use Integrations.', api: [] },
  { id: 'notion', name: 'Notion tab', group: 'Integration tabs', about: 'Only hides the setup page. To stop requests, use Integrations.', api: [] },
  { id: 'wordpress', name: 'WordPress tab', group: 'Integration tabs', about: 'Only hides the setup page. To stop requests, use Integrations.', api: [] },
  { id: 'automation', name: 'Make & Zapier tab', group: 'Integration tabs', about: 'Only hides the setup page. To stop requests, use Integrations.', api: [] },
  { id: 'obsidian', name: 'Obsidian tab', group: 'Integration tabs', about: 'Only hides the setup page. To stop requests, use Integrations.', api: [] },
  { id: 'inbox', name: 'Inbox (replies and mentions)', group: 'Closed previews', preview: true, about: 'The Inbox section of Vane Post: replies, mentions and quotes from connected Bluesky and Mastodon channels, answered from Vane; replies to /watch accounts read-only. Hidden for everybody except the exceptions list.', api: ['/api/inbox', '/api/v1/inbox'] },
  { id: 'agents', name: 'Agents (live log, Telegram reports)', group: 'Closed previews', preview: true, about: 'The Agents tab: the live terminal of what connected tools did, and your own Telegram bot for reports. Hidden for everybody except the exceptions list.', api: ['/api/agent-log', '/api/notifier'] },
  { id: 'cowork', name: 'Cowork (team workspace)', group: 'Closed previews', preview: true, about: 'The team workspace (workspace.vaneapp.dev): posts board, approval, team, clients, reports and the approval page of a client (its link needs the secret token, not an account). Hidden for everybody except the exceptions list until you switch it on; switching it on also puts the Cowork plan on sale.', api: ['/api/cowork/workspace', '/api/cowork/members', '/api/cowork/invites', '/api/cowork/items', '/api/cowork/comments', '/api/cowork/links', '/api/cowork/library', '/api/cowork/media', '/api/cowork/prefs', '/api/cowork/report', '/api/cowork/clients', '/api/cowork/process', '/api/cowork/ideas', '/api/cowork/map', '/api/cowork/tasks', '/api/cowork/plan', '/api/cowork/settings', '/api/cowork/insights', '/api/cowork/experiments', '/api/cowork/brand', '/api/cowork/presence', '/api/cowork/ai', '/api/cowork/notion'] },
  { id: 'creator', name: 'Creator (media kit, deals, weekly coach)', group: 'Closed previews', preview: true, about: 'Media Kit, brand Deals and the Weekly Coach (vaneapp.dev/creator). Hidden for everybody except the exceptions list and accounts with a Creator pass; it is not sold anywhere until you switch its plans on in Plans.', api: ['/api/creator'] },
];

export const isModuleId = (v: unknown): v is string => typeof v === 'string' && MODULES.some((m) => m.id === v);

const idsOf = (raw: string): string[] => raw.split(',').map((x) => x.trim()).filter(isModuleId);

/** Everything that is off for the public: the modules the admin switched off, and every closed preview the admin has not opened. */
export async function disabledModules(env: Env): Promise<string[]> {
  const s = await getSettings(env);
  const off = new Set(idsOf(s.modules_off));
  const opened = new Set(idsOf(s.modules_on));
  for (const m of MODULES) if (m.preview && !opened.has(m.id)) off.add(m.id);
  return MODULES.filter((m) => off.has(m.id)).map((m) => m.id);
}

/** The closed previews the admin has opened: live for everybody, and marked "Beta" on the pages until the `preview` flag is dropped from the registry. */
export async function openPreviews(env: Env): Promise<string[]> {
  const s = await getSettings(env);
  const opened = new Set(idsOf(s.modules_on));
  const released = new Set(idsOf(s.modules_stable));
  return MODULES.filter((m) => m.preview && opened.has(m.id) && !released.has(m.id)).map((m) => m.id);
}

/** Where a closed preview stands: hidden ('closed'), open for everybody with the Beta label ('beta'), or open with no label ('released'). */
export type Stage = 'closed' | 'beta' | 'released';
export const isStage = (v: unknown): v is Stage => v === 'closed' || v === 'beta' || v === 'released';
export async function stagesOf(env: Env): Promise<Record<string, Stage>> {
  const s = await getSettings(env);
  const opened = new Set(idsOf(s.modules_on));
  const released = new Set(idsOf(s.modules_stable));
  const out: Record<string, Stage> = {};
  for (const m of MODULES) if (m.preview) out[m.id] = !opened.has(m.id) ? 'closed' : released.has(m.id) ? 'released' : 'beta';
  return out;
}

/** Moves a closed preview between the three stages, with no change to the code. Returns an error text or null. */
export async function setStage(env: Env, id: string, stage: Stage): Promise<string | null> {
  if (!MODULES.find((m) => m.id === id)?.preview) return 'This module is not a preview.';
  invalidateSettings();
  const s = await getSettings(env);
  const previews = MODULES.filter((m) => m.preview);
  const join = (set: Set<string>): string => previews.filter((x) => set.has(x.id)).map((x) => x.id).join(',');
  const on = new Set(idsOf(s.modules_on));
  const released = new Set(idsOf(s.modules_stable));
  if (stage === 'closed') { on.delete(id); released.delete(id); }
  else if (stage === 'beta') { on.add(id); released.delete(id); }
  else { on.add(id); released.add(id); }
  const err = await saveSettings(env, { modules_on: join(on), modules_stable: join(released) });
  invalidateSettings();
  return err;
}

export function moduleOfPath(path: string): string | null {
  const p = path.replace(/\/+$/, '');
  if (p.startsWith('/api/notifier/hook/')) return null;   // Telegram's webhook has no session: the secret in the address is its key, so the Agents switch must not turn it away
  return MODULES.find((m) => m.api.some((a) => p === a || p.startsWith(`${a}/`)))?.id ?? null;
}

export async function setModule(env: Env, id: string, enabled: boolean): Promise<string | null> {
  invalidateSettings();
  const s = await getSettings(env);
  const ids = (m: ModuleDef[], set: Set<string>): string => m.filter((x) => set.has(x.id)).map((x) => x.id).join(',');
  let err: string | null;
  if (MODULES.find((m) => m.id === id)?.preview) {
    // a closed preview is opened (listed in modules_on) or closed again; modules_off is not touched
    const on = new Set(idsOf(s.modules_on));
    const rel = new Set(idsOf(s.modules_stable));
    if (enabled) on.add(id); else { on.delete(id); rel.delete(id); }
    err = await saveSettings(env, { modules_on: ids(MODULES.filter((m) => m.preview), on), modules_stable: ids(MODULES.filter((m) => m.preview), rel) });
  } else {
    const off = new Set(idsOf(s.modules_off));
    if (enabled) off.delete(id); else off.add(id);
    err = await saveSettings(env, { modules_off: ids(MODULES, off) });
  }
  invalidateSettings();
  return err;
}
