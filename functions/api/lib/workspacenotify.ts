/**
 * Cowork notifications and the weekly report (closed preview, documentation/COWORK_IMPLEMENTATION.md).
 * Who is told: a post sent to review → the owner and the managers; approved, returned or scheduled by the owner → the post's author; the client approved,
 * returned or commented → the owner and the author; a team comment → the owner and the author. Never the person who did it.
 * Each member chooses e-mail and Telegram (the Analytics bot, once linked) in the Team tab. Telling is best effort: it never fails or slows the step.
 */
import { siteOf, productUrl } from './hosts';
import type { Env } from '../../../types';
import { sendText, botByUser, localParts, esc, type BotEnv } from './analyticsbot';
import { emailConfigured, sendMail } from './mail';
import { isFrozen } from './coworkaccess';
import { canSee, getItem } from './workspaceitems';
import { allowedChannels, joinRole } from './workspace';

export type Event = 'submitted' | 'approved' | 'returned' | 'scheduled' | 'commented' | 'client_approved' | 'client_returned' | 'client_commented';
const WHAT: Record<Event, string> = {
  submitted: 'sent a post to review', approved: 'approved your post', returned: 'returned your post', scheduled: 'scheduled your post',
  commented: 'commented on a post', client_approved: 'The client approved a post', client_returned: 'The client returned a post', client_commented: 'The client commented on a post',
};

export interface Recipient { userId: string; email: string; sendEmail: boolean; chatId: string | null }

const cut = (s: string, n: number): string => { const x = s.replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };

/** Who gets told about this event, with what they chose: sendEmail = e-mail is on for them, chatId = Telegram is on AND linked. */
export async function recipientsFor(env: Env, workspaceId: string, ownerId: string, authorId: string | null, actorId: string | null, event: Event): Promise<Recipient[]> {
  const ids = new Set<string>();
  // managers decide on posts together with the owner, so they hear about what waits for a decision and what a client answered
  const managers = async (): Promise<void> => {
    const { results } = await env.DB.prepare("SELECT user_id FROM workspace_members WHERE workspace_id = ?1 AND role = 'editor' AND team_role = 'manager' LIMIT 20").bind(workspaceId).all<{ user_id: string }>();
    for (const r of results) ids.add(r.user_id);
  };
  if (event === 'submitted') { ids.add(ownerId); await managers(); }
  else if (event === 'approved' || event === 'returned' || event === 'scheduled') { if (authorId) ids.add(authorId); }
  else { ids.add(ownerId); if (authorId) ids.add(authorId); if (event === 'client_approved' || event === 'client_returned') await managers(); }
  if (actorId) ids.delete(actorId);
  const out: Recipient[] = [];
  for (const id of ids) {
    const m = await env.DB.prepare('SELECT u.email, m.notify_email, m.notify_telegram FROM workspace_members m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ?1 AND m.user_id = ?2').bind(workspaceId, id).first<{ email: string; notify_email: number; notify_telegram: number }>();
    if (!m) continue;
    const bot = m.notify_telegram === 1 ? await botByUser(env as unknown as BotEnv, id).catch(() => null) : null;
    out.push({ userId: id, email: m.email, sendEmail: m.notify_email === 1, chatId: bot ? bot.chat_id : null });
  }
  return out;
}

async function deliver(env: Env, r: Recipient, subject: string, text: string): Promise<void> {
  if (r.sendEmail && emailConfigured(env)) {
    const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.5;color:#18181b;white-space:pre-line">${esc(text)}</div>`;
    await sendMail(env, { to: r.email, subject, text, html, optional: true });
  }
  if (r.chatId) await sendText(env as unknown as BotEnv, r.chatId, esc(`${subject}\n${text}`));
}

/** Best effort: never throws. `actor` is the name to show (an e-mail, or the client's label). */
export async function notify(env: Env, o: { workspaceId: string; ownerId: string; itemId: string; event: Event; actorId: string | null; actor: string; origin: string }): Promise<void> {
  try {
    const item = await getItem(env, o.workspaceId, o.itemId);
    if (!item) return;
    const all = await recipientsFor(env, o.workspaceId, o.ownerId, item.authorId, o.actorId, o.event);
    const who: Recipient[] = [];   // told only if the post is theirs to see: a channel closed to a manager stays closed in the e-mail too
    for (const r of all) {
      if (r.userId === o.ownerId) { who.push(r); continue; }
      const m = await env.DB.prepare('SELECT role, team_role FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2').bind(o.workspaceId, r.userId).first<{ role: string; team_role: string }>();
      if (m && canSee(item, r.userId, await allowedChannels(env, o.workspaceId, r.userId, joinRole(m.role, m.team_role)))) who.push(r);
    }
    const lead = o.event.startsWith('client_') ? WHAT[o.event] : `${o.actor} ${WHAT[o.event]}`;
    const text = `${lead}:\n“${cut(item.content, 120)}”\n\nOpen it: ${workspaceUrl(o.origin)}`;
    for (const r of who) await deliver(env, r, 'Vane Cowork', text);
  } catch (err) {
    console.error('cowork notify failed:', err instanceof Error ? err.message : 'unknown');
  }
}

// ── the report
export interface Report {
  days: number; since: number;
  totals: Record<string, number>;
  byMember: { userId: string | null; email: string; actions: number; created: number; approved: number }[];
  status: Record<string, number>;
  reviewHours: number | null;
}

/** The workspace lives on its own host in production; local dev and previews keep their origin. */
const workspaceUrl = (origin: string): string => { try { return siteOf(new URL(origin).hostname) === 'other' ? `${origin}/workspace` : productUrl('workspace'); } catch { return `${origin}/workspace`; } };

const COUNTED = ['created', 'submitted', 'approved', 'returned', 'scheduled', 'commented', 'client_approved', 'client_returned', 'client_commented'];

export async function buildReport(env: Env, workspaceId: string, days: number, now: number): Promise<Report> {
  const since = now - days * 86400;
  const { results } = await env.DB.prepare('SELECT l.user_id, u.email, l.item_id, l.action, l.created_at FROM workspace_log l LEFT JOIN users u ON u.id = l.user_id WHERE l.workspace_id = ?1 AND l.created_at >= ?2 ORDER BY l.id LIMIT 5000')
    .bind(workspaceId, since).all<{ user_id: string | null; email: string | null; item_id: string | null; action: string; created_at: number }>();
  const totals: Record<string, number> = Object.fromEntries(COUNTED.map((a) => [a, 0]));
  const members = new Map<string, { userId: string | null; email: string; actions: number; created: number; approved: number }>();
  const waiting = new Map<string, number>();
  let sum = 0, n = 0;
  for (const r of results) {
    if (COUNTED.includes(r.action)) totals[r.action] += 1;
    if (r.user_id) {
      const m = members.get(r.user_id) ?? { userId: r.user_id, email: r.email ?? '', actions: 0, created: 0, approved: 0 };
      m.actions += 1; if (r.action === 'created') m.created += 1; if (r.action === 'approved') m.approved += 1;
      members.set(r.user_id, m);
    }
    if (r.item_id && r.action === 'submitted') waiting.set(r.item_id, r.created_at);
    else if (r.item_id && (r.action === 'approved' || r.action === 'returned' || r.action === 'client_approved' || r.action === 'client_returned') && waiting.has(r.item_id)) {
      sum += r.created_at - (waiting.get(r.item_id) as number); n += 1; waiting.delete(r.item_id);
    }
  }
  const st = await env.DB.prepare('SELECT status, COUNT(*) AS n FROM workspace_items WHERE workspace_id = ?1 GROUP BY status').bind(workspaceId).all<{ status: string; n: number }>();
  return {
    days, since, totals,
    byMember: [...members.values()].sort((a, b) => b.actions - a.actions),
    status: Object.fromEntries(st.results.map((r) => [r.status, r.n])),
    reviewHours: n ? Math.round((sum / n / 3600) * 10) / 10 : null,
  };
}

export function reportText(r: Report, name: string): string {
  const t = r.totals;
  const lines = [`Cowork · ${name} · last ${r.days} days`, '',
    `Proposed: ${t.created} · sent to review: ${t.submitted}`, `Approved: ${t.approved + t.client_approved} (client: ${t.client_approved}) · returned: ${t.returned + t.client_returned} (client: ${t.client_returned})`,
    `Scheduled: ${t.scheduled} · comments: ${t.commented + t.client_commented}`,
    r.reviewHours === null ? 'Review time: no decisions yet' : `Average time to a decision: ${r.reviewHours} h`];
  if (r.byMember.length) lines.push('', 'Most active: ' + r.byMember.slice(0, 3).map((m) => `${m.email || 'someone'} (${m.actions})`).join(', '));
  return lines.join('\n');
}

export const hasActivity = (r: Report): boolean => COUNTED.some((a) => r.totals[a] > 0);

/** Sends the report to the owner by the channels they chose. */
export async function sendReport(env: Env, workspaceId: string, ownerId: string, name: string, days: number, now: number): Promise<{ email: boolean; telegram: boolean }> {
  const text = reportText(await buildReport(env, workspaceId, days, now), name);
  const [r] = await recipientsFor(env, workspaceId, ownerId, null, null, 'submitted');   // the owner and what they chose
  let email = false, telegram = false;
  if (!r) return { email, telegram };
  if (r.sendEmail && emailConfigured(env)) { email = await sendMail(env, { to: r.email, subject: `Cowork report: ${name}`, text, html: `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.5;color:#18181b;white-space:pre-line">${esc(text)}</div>`, optional: true }); }
  if (r.chatId) telegram = (await sendText(env as unknown as BotEnv, r.chatId, esc(text))) === 'ok';
  return { email, telegram };
}

// ── the digest for each member: what is waiting for THEM (not a report about the team)
export interface Digest { returned: number; open: number; late: number; dueSoon: number }
/** The calendar day (yyyy-mm-dd) of a moment in a time zone: a task due "today" is judged by the owner's clock, not by UTC. */
const dayIn = (now: number, tz: string): string => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now * 1000)); } catch { return new Date(now * 1000).toISOString().slice(0, 10); } };
export async function memberDigest(env: Env, workspaceId: string, userId: string, now: number, tz = 'UTC'): Promise<Digest> {
  const today = dayIn(now, tz), soon = dayIn(now + 3 * 86400, tz);
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM workspace_items WHERE workspace_id = ?1 AND author_id = ?2 AND status = 'returned'").bind(workspaceId, userId).first<{ n: number }>();
  let open = 0, late = 0, dueSoon = 0;
  try {
    const t = await env.DB.prepare("SELECT due FROM workspace_tasks WHERE workspace_id = ?1 AND assignee_id = ?2 AND status != 'done' LIMIT 200").bind(workspaceId, userId).all<{ due: string | null }>();
    for (const x of t.results) { open++; if (x.due && x.due < today) late++; else if (x.due && x.due <= soon) dueSoon++; }
  } catch { /* tasks are not set up yet */ }
  return { returned: r?.n ?? 0, open, late, dueSoon };
}
export const digestText = (d: Digest, name: string): string | null => {
  if (!d.returned && !d.open) return null;   // nothing waits for them: no mail
  const lines = [`${name}: what is waiting for you`, ''];
  if (d.returned) lines.push(`${d.returned} of your posts ${d.returned === 1 ? 'was' : 'were'} returned and need${d.returned === 1 ? 's' : ''} a change.`);
  if (d.open) lines.push(`${d.open} open task${d.open === 1 ? '' : 's'}${d.late ? `, ${d.late} late` : ''}${d.dueSoon ? `, ${d.dueSoon} due in the next 3 days` : ''}.`);
  return lines.join('\n');
};
/** Editors and viewers get their own short list on Monday, only when something waits for them. */
export async function sendMemberDigests(env: Env, workspaceId: string, ownerId: string, name: string, now: number, tz = 'UTC'): Promise<number> {
  const { results } = await env.DB.prepare('SELECT user_id FROM workspace_members WHERE workspace_id = ?1 AND user_id != ?2 LIMIT 50').bind(workspaceId, ownerId).all<{ user_id: string }>();
  let sent = 0;
  for (const m of results) {
    const text = digestText(await memberDigest(env, workspaceId, m.user_id, now, tz), name);
    if (!text) continue;
    const [r] = await recipientsFor(env, workspaceId, ownerId, m.user_id, null, 'approved');   // only that person, with what they chose
    if (!r) continue;
    await deliver(env, r, `Your week in ${name}`, text);
    sent++;
  }
  return sent;
}

/** The cron: on Monday from 9:00 in the owner's time zone, every owner of a workspace gets last week's report once. A quiet week sends nothing. */
export async function runCoworkReports(env: Env, now: number, limit = 200): Promise<number> {
  const { results } = await env.DB
    .prepare('SELECT w.id, w.owner_id, w.name, u.timezone FROM workspaces w JOIN users u ON u.id = w.owner_id WHERE w.report_sent_at IS NULL OR w.report_sent_at < ?1 LIMIT ?2')
    .bind(now - 6 * 86400, limit).all<{ id: string; owner_id: string; name: string; timezone: string | null }>();
  let sent = 0;
  for (const w of results) {
    try {
      const local = localParts(now, w.timezone || 'UTC');
      if (local.weekday !== 0 || local.hour < 9) continue;
      const claim = await env.DB.prepare('UPDATE workspaces SET report_sent_at = ?2 WHERE id = ?1 AND (report_sent_at IS NULL OR report_sent_at < ?3)').bind(w.id, now, now - 6 * 86400).run();
      if (!claim.meta.changes) continue;
      if (await isFrozen(env, w.owner_id)) continue;
      await sendMemberDigests(env, w.id, w.owner_id, w.name, now, w.timezone || 'UTC').catch(() => 0);
      if (!hasActivity(await buildReport(env, w.id, 7, now))) continue;
      await sendReport(env, w.id, w.owner_id, w.name, 7, now);
      sent++;
    } catch (err) {
      console.error('vane-cron: cowork report failed for one workspace:', err instanceof Error ? err.message : 'unknown');
    }
  }
  return sent;
}
