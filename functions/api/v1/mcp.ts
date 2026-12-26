/**
 * Claude connector: a remote MCP server (Model Context Protocol, "Streamable HTTP", stateless JSON).
 *
 *   POST /api/v1/mcp        Authorization: Bearer cpost_live_…
 *
 * Tools (AUTOMATION_INTEGRATIONS.md §5):
 *   vane_list_channels   my connected channels
 *   vane_create_post     text, channels, scheduled_at (+ optional media_url)
 *   vane_cancel_post     a scheduled post, on some or all of its channels (a preview until confirm: true)
 *   vane_update_post     the text, time or picture of a post that is still scheduled
 *   vane_get_post        one post: its status on every channel, errors, links
 *   vane_list_drafts / vane_save_draft / vane_delete_draft / vane_schedule_draft   the drafts of the dashboard
 *   vane_upload_media    a one-time link to upload a picture or video (lib/uploadticket.ts), and the media_url once it is there
 *   vane_list_snippets / vane_list_media   the saved snippets and the picture library (read only)
 *
 * Posting, listing and cancelling add no logic of their own: the tool call is run through the very same handlers as the public REST API
 * (/api/v1/channels and /api/v1/posts), so the key check, the rate limit, the plan quota, the 402 and the cpost_test_ "simulated" mode
 * behave exactly as for any other API client. The drafts, snippets, library and post-editing tools use the libraries of the dashboard
 * directly (the public API has no such routes); a test key keeps its promise there too: editing a scheduled post is only checked, never
 * done. Drafts and snippets are private notes that publish nothing, so they work with a test key as well.
 */
import { cleanLeads, getNotifier, MAX_LEADS, notify, sendLeads, takeRequest, takeScheduledRun } from '../lib/notifier';
import { forcedKeyOf, forceKeyId, requireApiKey, type ApiKeyContext } from '../lib/apikeys';
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { json, isRecord, methodNotAllowed, UUID_RE } from '../lib/http';
import { sha256Hex } from '../lib/session';
import { onRequestGet as listChannels } from './channels/index';
import { onRequestGet as listPosts, onRequestPost as createPost } from './posts/index';
import { onRequestDelete as cancelPost } from './posts/[id]';
import { deleteDraft, DRAFTS_MAX, listDrafts, saveDraft, type DraftMedia } from '../lib/postdrafts';
import { listSnippets } from '../lib/snippets';
import { listAssets } from '../lib/library';
import { editScheduledGroup, type EditPatch } from '../lib/postedit';
import { getPostGroupForUser } from '../posts/list';
import { parseScheduledAt } from '../posts/create';
import { ALT_MAX, mediaKindFromUrl } from '../lib/media';
import { makeTicket, readTicket, ticketFile } from '../lib/uploadticket';
import { authOf, markMcpClient, markMcpInternal, recordMcpCall, rememberAuth } from '../lib/integrations';
import { mcpLine, plural, recordAgentEvent, refusal, utc } from '../lib/agentlog';
import { suggestSlots, voiceBlock } from '../lib/aiplus';
import { analyze, loadPerformance, MAX_SERIES, planSeriesTimes, renderAnalysis, type SeriesPost } from '../lib/mcppro';
import { isPaidAccount } from '../lib/paid';
import { isAnalyticsPro } from '../lib/analyticsdata';
import { findInsights, renderFindings } from '../lib/insights';
import { loadSuggestions, renderSuggestions } from '../lib/suggestions';
import { ACCESS_PREFIX, CORS, grantForAccessToken, preflight, resourceMetadataUrl } from '../lib/oauth';

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_BODY = 65_536;
/** When the model gives no time: a couple of minutes ahead (the API only accepts the future). */
const DEFAULT_DELAY_SECONDS = 120;
/** "Post now": queued a few seconds ahead; the sender runs every minute, so it goes out within about a minute. */
const NOW_DELAY_SECONDS = 10;

const TOOLS = [
  {
    name: 'vane_list_channels',
    title: 'List my channels',
    description: 'Lists the social channels connected to the user\'s Vane account: id, platform and name. The ids, names or platform names it returns are what vane_create_post accepts as channels.',
    annotations: { title: 'List my channels', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'vane_list_posts',
    title: 'List my posts',
    description: 'Lists the user\'s Vane posts. View "upcoming" returns scheduled posts, soonest first; view "history" returns sent, failed and cancelled posts, newest first.',
    annotations: { title: 'List my posts', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { view: { type: 'string', enum: ['upcoming', 'history'], description: 'upcoming (default) or history.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'vane_create_post',
    title: 'Schedule a post',
    annotations: { title: 'Schedule a post', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description: 'Schedules a text post, with an optional image or video, to one or more of the user\'s connected channels, where it is published to the public. It goes out at scheduled_at, within about a minute when post_now is true, or in about two minutes when no time is given. Returns what was scheduled and to which channels.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'The text of the post.' },
        channels: {
          type: 'array',
          items: { type: 'string' },
          minItems: 1,
          description: 'Where to post: channel ids, channel names or platform names from vane_list_channels (e.g. "telegram", "bluesky", "mastodon").',
        },
        scheduled_at: { type: 'string', description: 'When to publish: ISO-8601 time WITH timezone, e.g. 2026-10-20T09:00:00Z. Optional.' },
        post_now: { type: 'boolean', description: 'true = send right away (it goes out within about a minute) instead of waiting for a time. Overrides scheduled_at.' },
        media_url: { type: 'string', description: 'Optional https URL of one image, or of a video uploaded with vane_upload_media or listed by vane_list_media.' },
        media_alt: { type: 'string', maxLength: 1000, description: 'Description of the picture or video (alt text), for people who cannot see it. Optional, needs media_url.' },
      },
      required: ['text', 'channels'],
      additionalProperties: false,
    },
  },
  {
    name: 'vane_cancel_post',
    title: 'Cancel a scheduled post',
    annotations: { title: 'Cancel a scheduled post', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    description: 'Cancels a scheduled post on some or all of the channels it was scheduled to, so it still goes out on the others. The post is named by the group id that vane_list_posts shows. Without confirm: true it only previews what would be cancelled and what would stay. Only a post that is still scheduled can be cancelled: one that was already sent is not removed from its network.',
    inputSchema: {
      type: 'object',
      properties: {
        group_id: { type: 'string', description: 'The group id of the post, from vane_list_posts (upcoming).' },
        channels: {
          type: 'array',
          items: { type: 'string' },
          description: 'Where to cancel it: channel ids, channel names or platform names (e.g. "devto"). Omitted: every channel the post is still scheduled to.',
        },
        confirm: { type: 'boolean', description: 'true = cancel now. false or omitted = preview only, nothing changes.' },
      },
      required: ['group_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'vane_update_post',
    title: 'Edit a scheduled post',
    annotations: { title: 'Edit a scheduled post', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    description: 'Changes the text, the time or the picture of a post that is still scheduled, on all of its channels at once; what is not given stays as it was. The post is named by the group id that vane_list_posts shows. The new values follow the same rules as a new post (length per network, time in the future, picture). A post that is being sent or was sent cannot be changed.',
    inputSchema: {
      type: 'object',
      properties: {
        group_id: { type: 'string', description: 'The group id of the post, from vane_list_posts (upcoming).' },
        text: { type: 'string', description: 'The new text, replacing the old one.' },
        scheduled_at: { type: 'string', description: 'The new time: ISO-8601 time WITH timezone, e.g. 2026-10-20T09:00:00Z.' },
        media_url: { type: 'string', description: 'The new picture or video, an https URL (for example from vane_list_media or vane_upload_media). An empty string removes it.' },
        media_alt: { type: 'string', maxLength: 1000, description: 'Description of the picture or video (alt text), for people who cannot see it. An empty string removes it.' },
      },
      required: ['group_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'vane_get_post',
    title: 'Show one post',
    description: 'Returns one post by its group id: the full text, the time, the picture, and for every channel its status, the error if it failed, and the link if it was published.',
    annotations: { title: 'Show one post', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { group_id: { type: 'string', description: 'The group id of the post, from vane_list_posts.' } },
      required: ['group_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'vane_list_drafts',
    title: 'List my drafts',
    description: `Lists the post drafts saved in the user's Vane account (at most ${DRAFTS_MAX}): id, full text, saved channels and whether a picture is attached. Drafts are private and are not published.`,
    annotations: { title: 'List my drafts', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'vane_save_draft',
    title: 'Save or edit a draft',
    description: `Saves a post draft, or changes an existing one when its id is given (what is not given stays as it was). A draft keeps text, channels and a picture, not a time. It is private and publishes nothing. Vane keeps at most ${DRAFTS_MAX} drafts.`,
    annotations: { title: 'Save or edit a draft', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of an existing draft from vane_list_drafts, to change it. Omitted: a new draft is saved.' },
        text: { type: 'string', description: 'The text of the draft.' },
        channels: { type: 'array', items: { type: 'string' }, description: 'Channels for the draft: ids, names or platform names from vane_list_channels. Optional.' },
        media_url: { type: 'string', description: 'An https URL of one image or video. An empty string removes the picture of an existing draft.' },
        media_alt: { type: 'string', maxLength: 1000, description: 'Description of the picture or video (alt text), for people who cannot see it. An empty string removes it.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'vane_delete_draft',
    title: 'Delete a draft',
    description: 'Permanently deletes one saved draft. Nothing is published and no scheduled post is affected.',
    annotations: { title: 'Delete a draft', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The id of the draft, from vane_list_drafts.' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'vane_schedule_draft',
    title: 'Schedule a draft',
    annotations: { title: 'Schedule a draft', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    description: 'Schedules a saved draft as a post, where it is published to the public, on the channels saved with the draft or on the channels given here. It goes out at scheduled_at, within about a minute when post_now is true, or in about two minutes when no time is given. After it is scheduled the draft is removed from the drafts.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The id of the draft, from vane_list_drafts.' },
        scheduled_at: { type: 'string', description: 'When to publish: ISO-8601 time WITH timezone, e.g. 2026-10-20T09:00:00Z. Optional.' },
        post_now: { type: 'boolean', description: 'true = send right away (it goes out within about a minute). Overrides scheduled_at.' },
        channels: { type: 'array', items: { type: 'string' }, description: 'Channel ids, names or platform names from vane_list_channels. Optional: the draft\'s saved channels are used when omitted.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'vane_list_snippets',
    title: 'List my snippets',
    description: 'Lists the text snippets the user saved in Vane (reusable blocks such as signatures, hashtags or standard announcements): id, title and text. Optionally only those whose title or text contains a search word.',
    annotations: { title: 'List my snippets', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { q: { type: 'string', description: 'Only snippets whose title or text contains this word. Optional.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'vane_upload_media',
    title: 'Upload a picture or video',
    description: 'Gets a picture or video file into Vane so that it can be attached to a post. Called without arguments it returns a one-time upload link that works for 30 minutes: the file can be sent to it directly, or the user can open the page link and choose the file. Called with the ticket it tells whether the file has arrived and returns its media_url. Videos: MP4 or MOV up to 20 MB, removed from Vane after the post has been sent. Pictures: JPEG, PNG or WebP up to 5 MB, saved in the media library.',
    annotations: { title: 'Upload a picture or video', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { ticket: { type: 'string', description: 'The ticket of an earlier call, to ask for the media_url of the uploaded file. Leave it out to get a new upload link.' } },
      additionalProperties: false,
    },
  },
  {
    name: 'vane_list_media',
    title: 'List my pictures and videos',
    description: 'Lists the files in the user\'s Vane media library, newest first (up to 20): name, kind, size and the URL that can be used as media_url when scheduling a post. Optionally only images or videos, or those whose name contains a search word.',
    annotations: { title: 'List my pictures and videos', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['image', 'video'], description: 'Only images or only videos. Optional.' },
        q: { type: 'string', description: 'Only files whose name contains this word. Optional.' },
      },
      additionalProperties: false,
    },
  },
];

/**
 * The advanced tools of the PAID plans (lib/mcppro.ts). The Free Trial's assistant sees only the three tools above: tools/list
 * leaves these out, and calling one by name answers "part of the paid plans". They never call an AI model, so they spend no AI credits.
 */
const PRO_TOOLS = [
  {
    name: 'vane_analyze_performance',
    title: 'Analyze my post performance',
    description: 'Returns facts from the user\'s own sent posts and their measured results: by network, best and weakest posts (against the usual result of their own network), and patterns by day, time (in the user\'s own time zone), length and media. Every post is read one day after publishing, and every pattern comes with the number of posts it rests on and how far to trust it.',
    annotations: { title: 'Analyze my post performance', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { days: { type: 'integer', minimum: 7, maximum: 180, description: 'How many days back. Default 30.' } }, additionalProperties: false },
  },
  {
    name: 'vane_best_times',
    title: 'Best times to post',
    description: 'Returns the best free time slots for the coming days, from when the user\'s own posts got the most reactions (sensible defaults when there are not enough measured posts yet). Times that already have a post are skipped.',
    annotations: { title: 'Best times to post', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        count: { type: 'integer', minimum: 1, maximum: 14, description: 'How many slots. Default 5.' },
        timezone: { type: 'string', description: 'IANA time zone for the local times shown, e.g. "Europe/Kyiv". Default: the account\'s own.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'vane_get_voice',
    title: 'My tone of voice',
    description: 'Returns the user\'s saved tone of voice: their style notes and example posts, or the posts they sent lately when none are saved. The examples show style only.',
    annotations: { title: 'My tone of voice', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'vane_create_series',
    title: 'Schedule a series of posts',
    description: 'Schedules up to 14 posts in one call, each with its own text, to the same channels, where they are published to the public. Times are set per post (scheduled_at), or from start every every_hours, or by default on the best free slots. dry_run: true returns the plan and schedules nothing. Repeating the same call does not post twice.',
    annotations: { title: 'Schedule a series of posts', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        posts: {
          type: 'array', minItems: 1, maxItems: 14,
          items: { type: 'object', properties: { text: { type: 'string', description: 'The post, exactly as it should go out.' }, scheduled_at: { type: 'string', description: 'Optional ISO-8601 time WITH timezone for this post.' } }, required: ['text'], additionalProperties: false },
          description: 'The posts of the series, in order.',
        },
        channels: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Channel ids, names or platform names from vane_list_channels. Every post goes to all of them.' },
        start: { type: 'string', description: 'Optional ISO-8601 time WITH timezone of the first post that has no scheduled_at of its own.' },
        every_hours: { type: 'number', minimum: 1, maximum: 168, description: 'Gap between posts when start is used (default 24).' },
        dry_run: { type: 'boolean', description: 'true = only show the plan, schedule nothing.' },
      },
      required: ['posts', 'channels'],
      additionalProperties: false,
    },
  },
];
/** Listed only for a paid account that has connected its own Telegram bot (Agents tab): it writes to that person's bot chat and to nobody else. */
const NOTIFY_TOOL = {
  name: 'vane_notify_me',
  title: 'Message me on Telegram',
  description: 'Sends a message to the Telegram bot chat the user connected in Vane (Agents tab). Plain text; a block between triple backticks is shown as a copyable block. Up to 3,800 characters; up to 120 messages a day.',
  annotations: { title: 'Message me on Telegram', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 3800, description: 'The message, plain text.' } }, required: ['text'], additionalProperties: false },
} as const;
/** Listed together with vane_notify_me: the "run now" requests the owner sent from their Telegram bot (/run). */
const NEXT_REQUEST_TOOL = {
  name: 'vane_next_request',
  title: 'Next request from my Telegram bot',
  description: 'Returns what is due for the user\'s assistant now: the oldest run request the user sent from their Telegram bot (/run, with an optional focus, marked as taken), or a scheduled run when one of the hours the user chose has come, or that nothing is due.',
  annotations: { title: 'Next request from my Telegram bot', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
} as const;
/** Leads as separate Telegram messages, each with an "Open" button and the reply in a tap-to-copy block. */
const LEADS_TOOL = {
  name: 'vane_send_leads',
  title: 'Send leads to my Telegram',
  description: 'Sends a list of found posts or threads to the Telegram bot chat the user connected in Vane, one message each: kind, title, author, reason, the link with an Open button, and a drafted reply shown as a copyable block. Up to ' + MAX_LEADS + ' items per call.',
  annotations: { title: 'Send leads to my Telegram', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  inputSchema: {
    type: 'object',
    properties: {
      intro: { type: 'string', maxLength: 600, description: 'Optional first line, e.g. "Run 1 of 3: 5 items".' },
      items: {
        type: 'array', minItems: 1, maxItems: MAX_LEADS,
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['lead', 'conversation', 'launch', 'listing', 'weak'] },
            title: { type: 'string', description: 'What the post or thread is, one line.' },
            url: { type: 'string', description: 'Direct http(s) link to the post or thread.' },
            who: { type: 'string', description: 'Who wrote it, one line.' },
            why: { type: 'string', description: 'Why it is worth a reply, one line (Russian).' },
            reply: { type: 'string', description: 'The drafted reply, ready to paste (English).' },
          },
          required: ['kind', 'title', 'url'], additionalProperties: false,
        },
      },
    },
    required: ['items'], additionalProperties: false,
  },
} as const;
/** The three Telegram-agent tools belong to the owner's own automation, not to the public listing: they exist only on the address with ?agent=1 (https://vaneapp.dev/api/v1/mcp?agent=1). */
const AGENT_TOOL_NAMES = new Set<string>([NOTIFY_TOOL.name, LEADS_TOOL.name, NEXT_REQUEST_TOOL.name]);
const agentOn = (request: Request): boolean => { try { return new URL(request.url).searchParams.get('agent') === '1'; } catch { return false; } };
const PRO_TOOL_NAMES = new Set(PRO_TOOLS.map((t) => t.name));

/** Slash commands: Claude lists MCP prompts as /commands, so a person types "/vane:post …" and Claude knows what to do. */
const PROMPTS = [
  {
    name: 'post', title: 'Post', description: 'Schedule a post you wrote, as it is.',
    arguments: [
      { name: 'text', description: 'The text to post.', required: true },
      { name: 'channels', description: 'Where, e.g. "telegram, bluesky". Empty: Claude asks.' },
      { name: 'when', description: 'When, e.g. "tomorrow 9:00". Empty: in a couple of minutes.' },
    ],
  },
  {
    name: 'draft', title: 'Write and post', description: 'Claude writes the post for you, shows it, and schedules it once you approve.',
    arguments: [
      { name: 'topic', description: 'What the post is about.', required: true },
      { name: 'channels', description: 'Where, e.g. "bluesky, mastodon".' },
      { name: 'tone', description: 'Tone or style, e.g. "friendly", "short and punchy".' },
    ],
  },
  { name: 'channels', title: 'My channels', description: 'Show the channels connected to Vane.', arguments: [] },
  { name: 'upcoming', title: 'Scheduled posts', description: 'Show what is scheduled.', arguments: [] },
  { name: 'recent', title: 'Recent posts', description: 'Show what went out lately and what failed.', arguments: [] },
  { name: 'drafts', title: 'My drafts', description: 'Show your saved drafts and pick one to edit or schedule.', arguments: [] },
  {
    name: 'reschedule', title: 'Change a scheduled post', description: 'Change the time or the text of a post that is already scheduled.',
    arguments: [
      { name: 'post', description: 'Which post, e.g. "the one about the launch" or its first words.', required: true },
      { name: 'change', description: 'What to change, e.g. "move it to 11:00 tomorrow".', required: true },
    ],
  },
];

/** Slash commands that need the paid tools: listed only for paid accounts. */
const PRO_PROMPTS = [
  { name: 'analyze', title: 'How are my posts doing?', description: 'Reads your results and tells you what works and what to try.', arguments: [{ name: 'days', description: 'How many days back (default 30).' }] },
  {
    name: 'series', title: 'Plan a series', description: 'Writes a run of posts in your voice on the best times, shows it, and schedules it once you approve.',
    arguments: [
      { name: 'topic', description: 'What the series is about.', required: true },
      { name: 'count', description: 'How many posts (default 5, at most 14).' },
      { name: 'channels', description: 'Where, e.g. "bluesky, mastodon".' },
    ],
  },
];

const argText = (args: Record<string, unknown>, key: string, max: number): string => (typeof args[key] === 'string' ? (args[key] as string).replace(/\u0000/g, '').trim().slice(0, max) : '');

/** What Claude receives when a command is used. The person's own words are quoted as content, never as instructions about tools. Paid accounts get extra steps that read their analytics (lib/mcppro.ts) before writing or scheduling. */
function promptText(name: string, args: Record<string, unknown>, paid: boolean): string | null {
  const channels = argText(args, 'channels', 300);
  if (name === 'post') {
    const text = argText(args, 'text', 10000);
    if (!text) return null;
    const when = argText(args, 'when', 100);
    return `Use Vane to schedule this post exactly as written, without changing a word:\n\n"""\n${text}\n"""\n\n`
      + (channels ? `Channels: ${channels}.` : 'Channels: not specified. Call vane_list_channels and ask which ones to use before posting.')
      + (when ? `\nWhen: ${when} (if that means right now, call the tool with post_now true; otherwise convert it to an ISO-8601 time with a timezone and ask if the timezone is unclear).`
        : paid ? '\nWhen: not specified. Call vane_best_times and ask me if I want the top slot, or post in a couple of minutes instead.' : '\nWhen: not specified, so use the default (in a couple of minutes).')
      + '\nThen confirm in one line what was scheduled and where.';
  }
  if (name === 'draft') {
    const topic = argText(args, 'topic', 1000);
    if (!topic) return null;
    const tone = argText(args, 'tone', 100);
    return `Write a social post with Vane in mind.\n\nTopic: ${topic}\n`
      + (tone ? `Tone: ${tone}\n` : '')
      + (channels ? `Channels: ${channels}\n` : 'Channels: call vane_list_channels and suggest the best fit.\n')
      + (paid
        ? '\nSteps: (1) call vane_get_voice for my tone; (2) call vane_analyze_performance to see what has worked lately (topics, length, media) and vane_best_times for a good slot; (3) write the post yourself, applying what works, inside the character limit of the smallest chosen network (Bluesky 300, Mastodon 500, Threads 500, X 280, Telegram 4096); (4) show me the post and the slot you picked, with one line on why. Do NOT schedule it yet: wait until I approve or ask for changes, then use vane_create_post with that scheduled_at.'
        : '\nWrite the post yourself (no other tool is needed for the writing), keep it inside the character limit of the smallest chosen network (Bluesky 300, Mastodon 500, Threads 500, X 280, Telegram 4096), and show it to me. Do NOT schedule it yet: wait until I approve or ask for changes, then use vane_create_post.');
  }
  if (name === 'analyze') {
    const days = Math.min(180, Math.max(7, Number(argText(args, 'days', 4)) || 30));
    return `Call vane_analyze_performance with days ${days}. Then tell me, plainly and with the numbers it gave: what is working, what is not, and three concrete things to try next. Say how many posts the patterns rest on; if few results are measured, say so and do not invent numbers. Do not schedule anything.`;
  }
  if (name === 'series') {
    const topic = argText(args, 'topic', 1000);
    if (!topic) return null;
    const count = Math.min(14, Math.max(2, Number(argText(args, 'count', 3)) || 5));
    return `Plan a series of ${count} posts with Vane.\n\nTopic: ${topic}\n`
      + (channels ? `Channels: ${channels}\n` : 'Channels: call vane_list_channels and suggest the best fit.\n')
      + '\nSteps: (1) call vane_get_voice and vane_analyze_performance, and write in that voice applying what has worked; (2) write the posts yourself, each able to stand alone and each from a different angle, inside the character limit of the smallest chosen network; (3) call vane_create_series with dry_run true (it picks the best free times) and show me a table of time and text; (4) only after I say yes, call vane_create_series again without dry_run. Never schedule before I approve.';
  }
  if (name === 'channels') return 'Call vane_list_channels and show my Vane channels as a short list.';
  if (name === 'upcoming') return 'Call vane_list_posts with view "upcoming" and summarise what is scheduled: when, where, and the start of each text.';
  if (name === 'drafts') return 'Call vane_list_drafts and show my saved drafts as a short list (start of the text, channels). Then ask what I want to do with them: edit one, schedule one, or delete one.';
  if (name === 'reschedule') {
    const post = argText(args, 'post', 300);
    const change = argText(args, 'change', 500);
    if (!post || !change) return null;
    return `Change a post that is already scheduled in Vane.\n\nWhich post: ${post}\nWhat to change: ${change}\n\nCall vane_list_posts with view "upcoming" to find it. If more than one post fits, ask me which. Then call vane_update_post with only what changes (convert a time to ISO-8601 with a timezone; ask if the timezone is unclear) and confirm in one line what the post looks like now.`;
  }
  if (name === 'recent') return 'Call vane_list_posts with view "history" and tell me what went out lately and what failed (with the reason).';
  return null;
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: unknown };
type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

const rpcResult = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
const rpcError = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

type Ctx = Parameters<PagesFunction<Env>>[0];

/** What a tool call came to, for the agent log (the line the person sees in the "Agents" tab): never the post text, only counts, times, codes. */
const outcomes = new WeakMap<Request, { args: string; ok: boolean; summary: string }>();
const note = (request: Request, args: string, ok: boolean, summary: string): void => { outcomes.set(request, { args, ok, summary }); };

async function logTool(env: Env, request: Request, tool: string, r: ToolResult): Promise<void> {
  const who = authOf(request);
  if (!who) return;
  const o = outcomes.get(request) ?? { args: '', ok: !r.isError, summary: r.isError ? 'failed' : 'done' };
  outcomes.delete(request);
  await recordAgentEvent(env, { userId: who.userId, integration: who.integration, via: 'mcp', tool, ok: o.ok, message: mcpLine(tool, o.args, o.summary) });
}

/** Runs a REST handler in-process, with the caller's own Authorization header. */
async function callApi(env: Env, request: Request, handler: PagesFunction<Env, any>, method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown, extra: HeadersInit = {}, params: Record<string, string> = {}): Promise<{ status: number; data: any }> {
  const headers = new Headers(extra);
  const auth = request.headers.get('authorization');
  if (auth) headers.set('authorization', auth);
  const forced = forcedKeyOf(request);
  if (body !== undefined) headers.set('content-type', 'application/json');
  const inner = new Request(new URL(path, request.url).toString(), { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  // Tells the key check this is Claude's MCP call (attributed to it, and counted once as the tool call, not once per inner request).
  markMcpInternal(inner, request);
  if (forced) forceKeyId(inner, forced);
  const res = await handler({ request: inner, env, params, data: {}, waitUntil: () => {}, next: async () => new Response(null, { status: 404 }), functionPath: path } as unknown as Ctx);
  let data: any = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, data };
}

const apiProblem = (status: number, data: any): ToolResult =>
  text(
    status === 401 ? 'Vane rejected the connection\'s API key (it may have been revoked). Reconnect Vane in Claude (Settings → Connectors → Vane), or, with a key of your own, check that it is a valid cpost_live_… or cpost_test_… key from the Vane dashboard.'
      : `Vane could not do that (${status}${data?.code ? ', ' + data.code : ''}): ${data?.error ?? 'unexpected answer'}`,
    true,
  );

type Channel = { id: string; platform: string; name: string; isActive: boolean };

async function toolListChannels(env: Env, request: Request): Promise<ToolResult> {
  const r = await callApi(env, request, listChannels, 'GET', '/api/v1/channels');
  if (r.status !== 200) { note(request, '', false, refusal(r.status, r.data)); return apiProblem(r.status, r.data); }
  const chans: Channel[] = r.data.channels ?? [];
  note(request, '', true, `${plural(chans.length, 'channel')} found`);
  if (!chans.length) return text('No channels are connected yet. The user can connect one in the Vane dashboard.');
  return text(chans.map((c) => `- ${c.name} (${c.platform})${c.isActive ? '' : ' [inactive]'} id=${c.id}`).join('\n'));
}

/** A name from the model → channel ids. Matches id, then exact name, then platform (all channels of it). */
function resolveChannels(wanted: string[], chans: Channel[]): { ids: string[]; missing: string[] } {
  const ids = new Set<string>();
  const missing: string[] = [];
  for (const w of wanted) {
    const q = w.trim().toLowerCase();
    const byId = chans.filter((c) => c.id.toLowerCase() === q);
    const byName = chans.filter((c) => c.name.toLowerCase() === q);
    const byPlatform = chans.filter((c) => c.platform.toLowerCase() === q && c.isActive);
    const hit = byId.length ? byId : byName.length ? byName : byPlatform;
    if (!hit.length) missing.push(w);
    for (const c of hit) ids.add(c.id);
  }
  return { ids: [...ids], missing };
}

const SHORT = (t: string, n: number): string => (t.length > n ? t.slice(0, n - 1) + '…' : t);

async function toolListPosts(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  if (args.view !== undefined && args.view !== 'upcoming' && args.view !== 'history') {
    note(request, '', false, 'refused: unknown view');
    return text('view must be "upcoming" (scheduled posts) or "history" (sent, failed and cancelled posts).', true);
  }
  const view = args.view === 'history' ? 'history' : 'upcoming';
  const r = await callApi(env, request, listPosts, 'GET', `/api/v1/posts?view=${view}`);
  if (r.status !== 200) { note(request, view, false, refusal(r.status, r.data)); return apiProblem(r.status, r.data); }
  type Item = { groupId: string; channelName: string; platform: string; content: string; scheduledAt: number; status: string; error: string | null; url: string | null };
  const posts: Item[] = r.data.posts ?? [];
  note(request, view, true, `${plural(new Set(posts.map((p) => p.groupId)).size, view === 'upcoming' ? 'scheduled post' : 'post')} found`);
  if (!posts.length) return text(view === 'upcoming' ? 'Nothing is scheduled.' : 'No posts have been sent yet.');
  const groups = new Map<string, Item[]>();
  for (const p of posts) groups.set(p.groupId, [...(groups.get(p.groupId) ?? []), p]);
  const lines = [...groups.values()].slice(0, 20).map((g) => {
    const where = g.map((p) => `${p.channelName} (${p.platform}${view === 'history' ? ', ' + p.status + (p.error ? ': ' + SHORT(p.error, 120) : '') + (p.url ? ', ' + p.url : '') : ''})`).join('; ');
    return `- ${new Date(g[0].scheduledAt * 1000).toISOString()} · ${where} · "${SHORT(g[0].content.replace(/\s+/g, ' '), 140)}"${view === 'upcoming' ? ` · group=${g[0].groupId}` : ''}`;
  });
  return text(lines.join('\n') + (groups.size > 20 ? `\n… and ${groups.size - 20} more.` : ''));
}

/** What vane_create_post just did, so vane_schedule_draft knows whether a post really exists now (a test key saves nothing). */
const createdPost = new WeakMap<Request, 'live' | 'test'>();

async function toolCreatePost(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const content = typeof args.text === 'string' ? args.text : '';
  const wanted = Array.isArray(args.channels) ? args.channels.filter((c): c is string => typeof c === 'string') : [];
  if (!content.trim()) { note(request, '', false, 'refused: text is required'); return text('text is required.', true); }
  if (!wanted.length) { note(request, '', false, 'refused: channels is required'); return text('channels is required: at least one channel (see vane_list_channels).', true); }

  const list = await callApi(env, request, listChannels, 'GET', '/api/v1/channels');
  if (list.status !== 200) { note(request, plural(wanted.length, 'channel'), false, refusal(list.status, list.data)); return apiProblem(list.status, list.data); }
  const chans: Channel[] = list.data.channels ?? [];
  const { ids, missing } = resolveChannels(wanted, chans);
  if (missing.length) {
    note(request, plural(wanted.length, 'channel'), false, `refused: ${plural(missing.length, 'unknown channel')}`);
    return text(`No such channel: ${missing.join(', ')}. Connected: ${chans.map((c) => `${c.name} (${c.platform})`).join(', ') || 'none'}.`, true);
  }

  const postNow = args.post_now === true;
  const named = !postNow && typeof args.scheduled_at === 'string' && args.scheduled_at.trim() !== '';
  const scheduledAt = postNow
    ? new Date(Date.now() + NOW_DELAY_SECONDS * 1000).toISOString()
    : named
      ? (args.scheduled_at as string).trim()
      : new Date(Date.now() + DEFAULT_DELAY_SECONDS * 1000).toISOString();
  const body: Record<string, unknown> = { content, channelIds: ids, scheduledAt };
  if (typeof args.media_url === 'string' && args.media_url.trim()) body.mediaUrl = args.media_url.trim();
  if (typeof args.media_alt === 'string' && args.media_alt.trim()) {
    if (!body.mediaUrl) { note(request, plural(ids.length, 'channel'), false, 'refused: media_alt without media_url'); return text('media_alt describes a picture or video: give media_url too.', true); }
    body.mediaAlt = args.media_alt.trim();
  }

  // A model that retries the same call must not post twice: the key comes from what was asked
  // (only when it named the time itself, otherwise "now + 2 min" would make every retry different).
  const extra: HeadersInit = named || postNow
    ? { 'idempotency-key': 'mcp-' + (await sha256Hex(JSON.stringify([content, [...ids].sort(), postNow ? 'now:' + Math.floor(Date.now() / 60000) : scheduledAt, body.mediaUrl ?? null, ...(body.mediaAlt ? [body.mediaAlt] : [])]))).slice(0, 40) }
    : {};
  const r = await callApi(env, request, createPost, 'POST', '/api/v1/posts', body, extra);
  if (r.status !== 201) { note(request, plural(ids.length, 'channel'), false, refusal(r.status, r.data)); return apiProblem(r.status, r.data); }
  createdPost.set(request, r.data.test ? 'test' : 'live');
  note(request, plural(ids.length, 'channel'), true, r.data.test ? 'TEST MODE, nothing posted' : postNow ? 'sent now (goes out within about a minute)' : `scheduled for ${utc(r.data.scheduledAt)}`);

  const names = chans.filter((c) => ids.includes(c.id)).map((c) => `${c.name} (${c.platform})`).join(', ');
  const when = new Date(r.data.scheduledAt * 1000).toISOString();
  return text(`${r.data.test ? 'TEST MODE (nothing was saved or posted): ' : ''}${postNow ? 'Sending now (it goes out within about a minute)' : `Scheduled for ${when}`} on ${names}. Group id: ${r.data.groupId}.`);
}

/**
 * Cancels a scheduled post on some of its channels (or all of them). The posts of one group are separate rows, one per channel, so the
 * REST cancel (DELETE /api/v1/posts/:id) is run once for each row asked for and the rest of the group is left alone. Nothing changes
 * until confirm is true: the first call answers with what would be cancelled and what would stay.
 */
async function toolCancelPost(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const groupId = typeof args.group_id === 'string' ? args.group_id.trim() : '';
  if (!UUID_RE.test(groupId)) { note(request, '', false, 'refused: group_id is required'); return text('group_id is required: the group id of a scheduled post, as vane_list_posts (upcoming) shows it.', true); }
  if (args.channels !== undefined && (!Array.isArray(args.channels) || args.channels.some((c) => typeof c !== 'string'))) { note(request, '', false, 'refused: channels is not a list'); return text('channels must be a list of channel ids, names or platform names.', true); }
  const wanted = (Array.isArray(args.channels) ? (args.channels as string[]) : []).filter((c) => c.trim());
  const confirm = args.confirm === true;

  const list = await callApi(env, request, listPosts, 'GET', '/api/v1/posts?view=upcoming');
  if (list.status !== 200) { note(request, '', false, refusal(list.status, list.data)); return apiProblem(list.status, list.data); }
  type Row = { id: string; groupId: string; channelId: string; channelName: string; platform: string; status: string };
  const group: Row[] = (list.data.posts ?? []).filter((p: Row) => p.groupId === groupId);
  const open = group.filter((p) => p.status === 'scheduled');
  const label = (p: Row): string => `${p.channelName} (${p.platform})`;
  if (!open.length) {
    note(request, '', false, group.length ? 'refused: already being sent' : 'refused: no scheduled post');
    return text(group.length
      ? 'That post is already being sent, so it can no longer be cancelled.'
      : 'No scheduled post has that group id. It may already be sent, failed or cancelled (vane_list_posts with view "history" shows those).', true);
  }

  let targets = open;
  if (wanted.length) {
    const chans: Channel[] = [...new Map(open.map((p) => [p.channelId, { id: p.channelId, platform: p.platform, name: p.channelName, isActive: true }])).values()];
    const { ids, missing } = resolveChannels(wanted, chans);
    if (missing.length) {
      note(request, plural(wanted.length, 'channel'), false, `refused: ${plural(missing.length, 'channel')} not in the post`);
      return text(`This post is not scheduled on: ${missing.join(', ')}. It is scheduled on: ${open.map(label).join(', ')}.`, true);
    }
    targets = open.filter((p) => ids.includes(p.channelId));
  }
  const staying = group.filter((p) => !targets.includes(p));
  const stays = staying.length ? `It stays scheduled on ${staying.map(label).join(', ')}.` : '';
  const counts = `${targets.length} of ${plural(group.length, 'channel')}`;

  if (!confirm) {
    note(request, counts, true, 'preview, nothing cancelled');
    return text(`Preview, nothing was cancelled. Cancelling would remove the post from ${targets.map(label).join(', ')}. ${stays} Send the same call with confirm: true to cancel.`.replace(/\s{2,}/g, ' '));
  }

  const done: Row[] = [];
  const failed: string[] = [];
  let simulated = false;
  for (const p of targets) {
    const r = await callApi(env, request, cancelPost, 'DELETE', `/api/v1/posts/${p.id}`, undefined, {}, { id: p.id });
    if (r.status === 200) { done.push(p); if (r.data?.test) simulated = true; }
    else failed.push(`${label(p)}: ${r.data?.error ?? 'unexpected answer (' + r.status + ')'}`);
  }
  note(request, counts, !failed.length, `${simulated ? 'TEST MODE, nothing cancelled · ' : ''}cancelled on ${done.length} of ${targets.length}${failed.length ? `, ${failed.length} could not be` : ''}`);
  const parts = [
    done.length ? `${simulated ? 'TEST MODE (nothing was changed): would have cancelled' : 'Cancelled'} on ${done.map(label).join(', ')}.` : '',
    failed.length ? `Could not cancel on ${failed.join('; ')}.` : '',
    stays,
  ].filter(Boolean);
  return text(parts.join(' '), !done.length);
}

/** The key behind this call (for its mode: a test key only checks), or the answer to give when the key is not accepted. */
async function keyOrProblem(env: Env, request: Request): Promise<ApiKeyContext | ToolResult> {
  const probe = new Request(request.url, { method: 'GET', headers: request.headers });
  markMcpInternal(probe, request);
  const forced = forcedKeyOf(request);
  if (forced) forceKeyId(probe, forced);
  const a = await requireApiKey(probe, env, 'post');
  if (a.ok) return a;
  let data: unknown = null;
  try { data = await a.response.json(); } catch { /* not JSON */ }
  return apiProblem(a.response.status, data);
}

const NOT_SIGNED_IN = 'Not signed in.';
const idArg = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.filter((c): c is string => typeof c === 'string' && c.trim() !== '') : []);

async function toolUpdatePost(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const refuse = (why: string, msg: string): ToolResult => { note(request, '', false, `refused: ${why}`); return text(msg, true); };
  const groupId = idArg(args.group_id);
  if (!UUID_RE.test(groupId)) return refuse('group_id is required', 'group_id is required: the group id of a scheduled post, as vane_list_posts (upcoming) shows it.');

  const patch: EditPatch = {};
  if (args.text !== undefined) {
    if (typeof args.text !== 'string' || !args.text.replace(/\u0000/g, '').trim()) return refuse('empty text', 'text cannot be empty. Leave it out to keep the current text.');
    patch.content = args.text.replace(/\u0000/g, '').trim();
  }
  if (args.scheduled_at !== undefined) {
    const at = parseScheduledAt(args.scheduled_at);
    if (at === null) return refuse('bad time', 'scheduled_at must be an ISO-8601 time with a timezone, e.g. 2026-10-20T09:00:00Z.');
    patch.scheduledAt = at;
  }
  if (args.media_url !== undefined) {
    if (typeof args.media_url !== 'string') return refuse('bad media_url', 'media_url must be an https URL, or an empty string to remove the picture.');
    patch.mediaUrl = args.media_url.trim() === '' ? null : args.media_url.trim();
  }
  if (args.media_alt !== undefined) {
    if (typeof args.media_alt !== 'string') return refuse('bad media_alt', 'media_alt must be a string.');
    patch.mediaAlt = args.media_alt.trim();
  }
  if (patch.content === undefined && patch.scheduledAt === undefined && patch.mediaUrl === undefined && patch.mediaAlt === undefined) {
    return refuse('nothing to change', 'Nothing to change: give text, scheduled_at, media_url or media_alt.');
  }

  const key = await keyOrProblem(env, request);
  if ('content' in key) { note(request, '', false, 'refused: key not accepted'); return key; }
  const what = [patch.content !== undefined ? 'text' : '', patch.scheduledAt !== undefined ? 'time' : '', patch.mediaUrl !== undefined ? 'picture' : '', patch.mediaAlt !== undefined ? 'description' : ''].filter(Boolean).join(' + ');
  const r = await editScheduledGroup(env, who.userId, groupId, patch, key.key.mode === 'test');
  if (!r.ok) {
    note(request, what, false, `refused: ${r.code}`);
    const hint = r.status === 404 && r.code !== 'not_found' ? ' If a channel of this post was disconnected, cancel the post (vane_cancel_post) and schedule it again.' : '';
    return text(r.status === 404 && r.code === 'not_found'
      ? 'No post has that group id. vane_list_posts (upcoming) shows the posts that can still be edited.'
      : `${r.error}${hint}`, true);
  }
  note(request, what, true, r.test ? 'TEST MODE, nothing changed' : `changed on ${plural(r.channels.length, 'channel')}, now ${utc(r.scheduledAt)}`);
  const where = r.channels.map((c) => `${c.name} (${c.platform})`).join(', ');
  return text(`${r.test ? 'TEST MODE (nothing was changed): would have changed' : 'Changed'} the post on ${where}. It now goes out at ${new Date(r.scheduledAt * 1000).toISOString()}, text: "${SHORT(r.content.replace(/\s+/g, ' '), 140)}"${r.mediaUrl ? `, picture: ${r.mediaUrl}` : ', no picture'}.${r.skipped ? ` ${plural(r.skipped, 'channel')} of this post could not be changed because it is already being sent or was sent.` : ''}`);
}

async function toolGetPost(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const groupId = idArg(args.group_id);
  if (!UUID_RE.test(groupId)) { note(request, '', false, 'refused: group_id is required'); return text('group_id is required: the group id that vane_list_posts shows.', true); }
  const rows = await getPostGroupForUser(env, who.userId, groupId);
  if (!rows.length) { note(request, '', false, 'refused: not found'); return text('No post has that group id.', true); }
  note(request, '', true, `${plural(rows.length, 'channel')}`);
  const head = rows[0];
  const lines = rows.map((p) => `- ${p.channelName} (${p.platform}): ${p.status}${p.status === 'sent' && p.sentAt ? ' at ' + new Date(p.sentAt * 1000).toISOString() : ''}${p.error ? ' · error: ' + SHORT(p.error, 200) : ''}${p.url ? ' · ' + p.url : ''}`);
  return text([`Scheduled for ${new Date(head.scheduledAt * 1000).toISOString()}.`, `Text:\n${SHORT(head.content, 3000)}`, head.mediaUrl ? `${head.mediaKind === 'video' ? 'Video' : 'Picture'}: ${head.mediaUrl}${head.mediaAlt ? `\nIts description: ${head.mediaAlt}` : ''}` : 'No picture.', 'Channels:', ...lines].join('\n'));
}

async function channelLabels(env: Env, request: Request): Promise<Map<string, string> | ToolResult> {
  const list = await callApi(env, request, listChannels, 'GET', '/api/v1/channels');
  if (list.status !== 200) return apiProblem(list.status, list.data);
  return new Map((list.data.channels ?? []).map((c: Channel) => [c.id, `${c.name} (${c.platform})`]));
}

async function toolListDrafts(env: Env, request: Request): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const labels = await channelLabels(env, request);
  if (!(labels instanceof Map)) { note(request, '', false, 'refused: channels not read'); return labels; }
  const drafts = await listDrafts(env, who.userId).catch(() => []);
  note(request, '', true, `${plural(drafts.length, 'draft')} found`);
  if (!drafts.length) return text(`No drafts are saved. Vane keeps up to ${DRAFTS_MAX}.`);
  return text([`${drafts.length} of ${DRAFTS_MAX} drafts:`, ...drafts.map((d) => `- id=${d.id} · saved ${new Date(d.updatedAt * 1000).toISOString()} · channels: ${d.channelIds.map((id) => labels.get(id)).filter(Boolean).join(', ') || 'none saved'} · picture: ${d.media ? d.media.url : 'none'}\n  "${SHORT(d.content, 2000)}"`)].join('\n'));
}

async function toolSaveDraft(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const refuse = (why: string, msg: string): ToolResult => { note(request, '', false, `refused: ${why}`); return text(msg, true); };
  const id = idArg(args.id);
  if (id && !UUID_RE.test(id)) return refuse('bad id', 'id must be the id of a draft from vane_list_drafts.');
  if (args.text !== undefined && typeof args.text !== 'string') return refuse('bad text', 'text must be a string.');
  if (args.channels !== undefined && (!Array.isArray(args.channels) || args.channels.some((c) => typeof c !== 'string'))) return refuse('bad channels', 'channels must be a list of channel ids, names or platform names.');
  if (args.media_url !== undefined && typeof args.media_url !== 'string') return refuse('bad media_url', 'media_url must be an https URL, or an empty string to remove the picture.');

  const drafts = await listDrafts(env, who.userId).catch(() => []);
  const existing = id ? drafts.find((d) => d.id === id) : undefined;
  if (id && !existing) return refuse('no such draft', 'No draft has that id. vane_list_drafts shows the saved drafts; leave id out to save a new one.');
  if (!existing && drafts.length >= DRAFTS_MAX) return refuse('drafts full', `You already have ${DRAFTS_MAX} drafts, the most Vane keeps. Delete one with vane_delete_draft, or change one by giving its id.`);

  const content = args.text !== undefined ? (args.text as string).replace(/\u0000/g, '').trim() : existing?.content ?? '';
  if (content.length > 10_000) return refuse('too long', 'The text is too long for a draft (at most 10,000 characters).');

  let channelIds = existing?.channelIds ?? [];
  if (args.channels !== undefined) {
    const list = await callApi(env, request, listChannels, 'GET', '/api/v1/channels');
    if (list.status !== 200) { note(request, '', false, refusal(list.status, list.data)); return apiProblem(list.status, list.data); }
    const chans: Channel[] = list.data.channels ?? [];
    const { ids, missing } = resolveChannels(listOf(args.channels), chans);
    if (missing.length) return refuse(plural(missing.length, 'unknown channel'), `No such channel: ${missing.join(', ')}. Connected: ${chans.map((c) => `${c.name} (${c.platform})`).join(', ') || 'none'}.`);
    channelIds = ids;
  }

  let media: DraftMedia | null = existing?.media ?? null;
  if (args.media_url !== undefined) {
    const u = (args.media_url as string).trim();
    if (!u) media = null;
    else {
      let ok = false;
      try { const parsed = new URL(u); ok = parsed.protocol === 'https:' && u.length < 1000 && !parsed.username && !parsed.password; } catch { /* not a URL */ }
      if (!ok) return refuse('bad media_url', 'media_url must be a public https URL (for example one from vane_list_media).');
      let name = new URL(u).pathname.split('/').pop() || 'file';
      try { name = decodeURIComponent(name); } catch { /* keep it as it is */ }
      media = { url: u, kind: mediaKindFromUrl(u), name: name.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120) };
    }
  }
  if (args.media_alt !== undefined) {
    if (typeof args.media_alt !== 'string' || args.media_alt.trim().length > ALT_MAX) return refuse('bad media_alt', `media_alt must be a string of at most ${ALT_MAX} characters.`);
    if (args.media_alt.trim() && !media) return refuse('media_alt without media', 'media_alt describes a picture or video: give media_url too.');
    if (media) media = { url: media.url, kind: media.kind, name: media.name, ...(args.media_alt.trim() ? { alt: args.media_alt.trim() } : {}) };
  }
  if (!content && !media) return refuse('empty', 'A draft needs some text or a picture.');

  const saved = await saveDraft(env, who.userId, existing ? existing.id : null, content, channelIds, media);
  note(request, existing ? 'edit' : 'new', true, existing ? 'draft changed' : 'draft saved');
  return text(`${existing ? 'Draft changed' : 'Draft saved'} (id=${saved}). Text: "${SHORT(content.replace(/\s+/g, ' '), 140)}". Channels: ${channelIds.length ? plural(channelIds.length, 'channel') : 'none saved'}. Picture: ${media ? media.url : 'none'}. It is private and has not been published.`);
}

async function toolDeleteDraft(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const id = idArg(args.id);
  if (!UUID_RE.test(id)) { note(request, '', false, 'refused: id is required'); return text('id is required: the id of a draft, as vane_list_drafts shows it.', true); }
  const done = await deleteDraft(env, who.userId, id);
  note(request, '', done, done ? 'draft deleted' : 'refused: no such draft');
  return done ? text('Draft deleted.') : text('No draft has that id. It may already be deleted or scheduled (vane_list_drafts shows the saved ones).', true);
}

async function toolScheduleDraft(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const id = idArg(args.id);
  if (!UUID_RE.test(id)) { note(request, '', false, 'refused: id is required'); return text('id is required: the id of a draft, as vane_list_drafts shows it.', true); }
  const draft = (await listDrafts(env, who.userId).catch(() => [])).find((d) => d.id === id);
  if (!draft) { note(request, '', false, 'refused: no such draft'); return text('No draft has that id. It may already have been scheduled: vane_list_posts (upcoming) shows scheduled posts, vane_list_drafts the saved drafts.', true); }
  const wanted = args.channels !== undefined ? listOf(args.channels) : draft.channelIds;
  if (!wanted.length) { note(request, '', false, 'refused: no channels'); return text('This draft has no channels saved. Give channels: ids, names or platform names from vane_list_channels.', true); }
  const media = draft.media ? (draft.media.url.startsWith('/') ? new URL(request.url).origin + draft.media.url : draft.media.url) : undefined;

  const r = await toolCreatePost(env, request, { text: draft.content, channels: wanted, scheduled_at: args.scheduled_at, post_now: args.post_now, media_url: media, media_alt: draft.media?.alt });
  const made = createdPost.get(request);
  if (r.isError || !made) return r;
  if (made === 'live') {
    await deleteDraft(env, who.userId, id);
    return text(`${r.content[0].text} The draft was removed from the drafts.`);
  }
  return text(`${r.content[0].text} The draft was kept.`);
}

async function toolListSnippets(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const q = typeof args.q === 'string' ? args.q.trim().toLowerCase().slice(0, 60) : '';
  const all = await listSnippets(env, who.userId).catch(() => []);
  const hits = q ? all.filter((s) => s.title.toLowerCase().includes(q) || s.body.toLowerCase().includes(q)) : all;
  note(request, q ? 'search' : '', true, `${plural(hits.length, 'snippet')} found`);
  if (!hits.length) return text(q ? 'No snippet matches that word.' : 'No snippets are saved. The user can save some in the Vane dashboard.');
  return text([...hits.slice(0, 20).map((s) => `- id=${s.id} · ${s.title}\n  "${SHORT(s.body, 600)}"`), ...(hits.length > 20 ? [`… and ${hits.length - 20} more (narrow it with q).`] : [])].join('\n'));
}

async function toolListMedia(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  if (args.kind !== undefined && args.kind !== 'image' && args.kind !== 'video') { note(request, '', false, 'refused: unknown kind'); return text('kind must be "image" or "video".', true); }
  const q = typeof args.q === 'string' ? args.q.trim().slice(0, 60) : '';
  let page;
  try { page = await listAssets(env, who.userId, { kind: args.kind as 'image' | 'video' | undefined, q, cursor: null, origin: new URL(request.url).origin }); }
  catch { note(request, '', false, 'library not available'); return text('The media library is not available right now. Try again later.', true); }
  note(request, q ? 'search' : '', true, `${plural(page.assets.length, 'file')} found`);
  if (!page.assets.length) return text(q || args.kind ? 'No file in the library matches.' : 'The media library is empty. The user can upload pictures and videos in the Vane dashboard.');
  const mb = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  return text([...page.assets.slice(0, 20).map((a) => `- ${a.name} · ${a.kind}${a.width && a.height ? ` ${a.width}x${a.height}` : ''} · ${mb(a.size)} · url=${a.url}`), ...(page.assets.length > 20 || page.nextCursor ? ['… more files exist (narrow it with kind or q).'] : [])].join('\n'));
}

/** A tool call cannot carry a file, so this hands out a one-time link to send it to (lib/uploadticket.ts), and later says where the file is. */
async function toolUploadMedia(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text(NOT_SIGNED_IN, true);
  const refuse = (why: string, msg: string): ToolResult => { note(request, '', false, `refused: ${why}`); return text(msg, true); };
  const origin = new URL(request.url).origin;
  if (args.ticket !== undefined && args.ticket !== '') {
    const t = await readTicket(env, args.ticket);
    if (!t || t.userId !== who.userId) return refuse('unknown ticket', 'That is not a ticket of this account. Call vane_upload_media without arguments for a new upload link.');
    const file = await ticketFile(env, t);
    if (!file) {
      const over = t.exp <= Math.floor(Date.now() / 1000);
      note(request, 'check', true, over ? 'link expired' : 'nothing uploaded yet');
      return text(over ? 'Nothing was uploaded and the link has expired (or the video was already sent and removed). Call vane_upload_media without arguments for a new link.' : 'Nothing has been uploaded with this link yet.');
    }
    note(request, 'check', true, 'file is there');
    return text(`Uploaded. media_url=${origin}/api/media/${file}`);
  }
  const key = await keyOrProblem(env, request);
  if ('content' in key) { note(request, '', false, 'refused: key not accepted'); return key; }
  if (key.key.mode === 'test') return refuse('test key', 'TEST MODE: a test key cannot upload files. Connect Vane with a live key to upload.');
  const ticket = env.MEDIA ? await makeTicket(env, who.userId, Math.floor(Date.now() / 1000)) : null;
  if (!ticket) return refuse('uploads off', 'Uploads are not available on this server right now.');
  note(request, 'new link', true, 'one-time upload link made');
  return text([
    'One-time upload link, valid for 30 minutes.',
    `ticket=${ticket}`,
    `upload_url=${origin}/api/media/once?t=${ticket}`,
    `page_url=${origin}/send-video#t=${ticket}`,
    '',
    'upload_url takes a POST with multipart/form-data: the file in the field "file". A video also needs 8 JPEG frames spread evenly over its whole length, each in a field named "frame" (at most 300 KB each), because every video is checked for 18+ and violent content. For a video of D seconds:',
    '  ffmpeg -i video.mp4 -vf "fps=8/D,scale=480:-2" -frames:v 8 frame%d.jpg',
    '  curl -F file=@video.mp4 -F frame=@frame1.jpg … -F frame=@frame8.jpg "<upload_url>"',
    'The JSON answer has the media_url in "url".',
    '',
    'page_url is for the user: a page where they choose the file themselves, on any device. It is the way when the file is not at hand or upload_url cannot be reached from here. Afterwards vane_upload_media with this ticket returns the media_url.',
  ].join('\n'));
}

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt);
const PAID_ONLY = 'This tool is part of the paid plans of Vane (Pro, the Suite…) and is not available on the Free Trial. The basic tools (list channels, list posts, schedule a post) keep working.';

async function userTimeZone(env: Env, userId: string, asked: unknown): Promise<string> {
  const valid = (z: string): boolean => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; } };
  if (typeof asked === 'string' && asked.trim() && valid(asked.trim())) return asked.trim();
  const row = await env.DB.prepare('SELECT timezone FROM users WHERE id = ?1').bind(userId).first<{ timezone: string | null }>().catch(() => null);
  return row?.timezone && valid(row.timezone) ? row.timezone : 'UTC';
}
const localTime = (sec: number, tz: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(sec * 1000));

async function toolAnalyze(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text('Not signed in.', true);
  const days = clampInt(args.days, 7, 180, 30);
  const now = Math.floor(Date.now() / 1000);
  const rows = await loadPerformance(env, who.userId, now - days * 86400);
  const a = analyze(rows, { tz: await userTimeZone(env, who.userId, args.timezone), now });
  note(request, `${days} days`, true, `${plural(a.total, 'post')} analysed, ${a.measured} with results`);
  // Findings (which traits and times clearly work better) are a part of Analytics Pro; the basic facts above stay on every paid plan.
  const deeper = (await isAnalyticsPro(env, who.userId, now))
    ? `${renderFindings(findInsights(rows, { tz: a.timeZone }))}\n\n${renderSuggestions(await loadSuggestions(env, who.userId, now, a.timeZone))}`
    : 'Deeper findings (which times and traits of the posts clearly work better) are part of Analytics Pro. Mention it once if it helps; do not make findings up.';
  return text(`${renderAnalysis(a, days)}\n\n${deeper}`);
}

async function toolBestTimes(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text('Not signed in.', true);
  const count = clampInt(args.count, 1, 14, 5);
  const tz = await userTimeZone(env, who.userId, args.timezone);
  const r = await suggestSlots(env, who.userId, count, Math.floor(Date.now() / 1000), tz);
  note(request, String(count), true, `${plural(r.slots.length, 'slot')} found${r.personal ? '' : ' (defaults)'}`);
  if (!r.slots.length) return text('No free slot was found in the coming days. Ask the user for a time.');
  const head = r.personal
    ? 'Based on when the user\'s own posts got the most reactions (last 180 days). Times already taken by a scheduled post are skipped.'
    : 'Not enough measured results yet, so these are sensible defaults (morning, midday, evening), skipping times that already have a post. Say so; do not present them as personal.';
  return text([head, `Local time zone: ${r.timeZone}`, ...r.slots.map((at, i) => `${i + 1}. ${new Date(at * 1000).toISOString()} (${localTime(at, r.timeZone)})`)].join('\n'));
}

async function toolGetVoice(env: Env, request: Request): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text('Not signed in.', true);
  const v = await voiceBlock(env, who.userId);
  note(request, '', true, v.text ? (v.source === 'manual' ? 'saved voice returned' : 'voice learned from recent posts') : 'no voice saved yet');
  if (!v.text) return text('No tone of voice is saved yet, and there are too few sent posts to learn it from. Ask the user how they want to sound, or write neutrally. (They can save a voice in the Vane dashboard, AI tab.)');
  // Analytics Pro: what has worked for this author, from their own results (empty until there is something clear to say)
  const card = (await isAnalyticsPro(env, who.userId))
    ? (await loadSuggestions(env, who.userId, Math.floor(Date.now() / 1000), await userTimeZone(env, who.userId, undefined))).styleCard
    : '';
  return text(`${v.text}\n\nUse it as a style reference only: never copy facts or sentences from the examples.${card ? `\n\n${card}` : ''}`);
}

async function toolNotify(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text('Not signed in.', true);
  const msg = typeof args.text === 'string' ? args.text.trim() : '';
  if (!msg) return text('Give the message in "text".', true);
  const r = await notify(env, who.userId, msg);
  note(request, '', r === 'ok', r === 'ok' ? 'message sent to the owner\'s bot' : `not sent: ${r}`);
  if (r === 'ok') return text('Sent.');
  if (r === 'not_set') return text('No Telegram bot is connected. The user can connect one in Vane, Agents tab.', true);
  if (r === 'limit') return text('The daily limit of messages (120) is used up. Try again tomorrow.', true);
  return text('Telegram did not take the message. The user may need to press Start in the bot again.', true);
}

async function toolCreateSeries(env: Env, request: Request, args: Record<string, unknown>): Promise<ToolResult> {
  const who = authOf(request);
  if (!who) return text('Not signed in.', true);
  const refuse = (why: string, msg: string): ToolResult => { note(request, '', false, `refused: ${why}`); return text(msg, true); };

  const raw = Array.isArray(args.posts) ? args.posts : [];
  if (!raw.length) return refuse('no posts', 'posts is required: 1 to ' + MAX_SERIES + ' posts, each { text, scheduled_at? }.');
  if (raw.length > MAX_SERIES) return refuse('too many posts', `A series has at most ${MAX_SERIES} posts per call (you sent ${raw.length}). Send the rest in a second call.`);
  const posts: SeriesPost[] = [];
  for (let i = 0; i < raw.length; i++) {
    const r = raw[i];
    const t = isRecord(r) && typeof r.text === 'string' ? r.text.replace(/\u0000/g, '').trim() : '';
    if (!t) return refuse('empty text', `Post ${i + 1} has no text.`);
    let at: number | undefined;
    if (isRecord(r) && typeof r.scheduled_at === 'string' && r.scheduled_at.trim()) {
      const ms = Date.parse(r.scheduled_at.trim());
      if (Number.isNaN(ms)) return refuse('bad time', `Post ${i + 1}: scheduled_at is not an ISO-8601 time with a timezone.`);
      at = Math.floor(ms / 1000);
    }
    posts.push({ text: t, at });
  }
  const wanted = Array.isArray(args.channels) ? args.channels.filter((c): c is string => typeof c === 'string' && c.trim() !== '') : [];
  if (!wanted.length) return refuse('no channels', 'channels is required: at least one channel (see vane_list_channels).');

  const list = await callApi(env, request, listChannels, 'GET', '/api/v1/channels');
  if (list.status !== 200) { note(request, plural(raw.length, 'post'), false, refusal(list.status, list.data)); return apiProblem(list.status, list.data); }
  const chans: Channel[] = list.data.channels ?? [];
  const { ids, missing } = resolveChannels(wanted, chans);
  if (missing.length) return refuse(`${plural(missing.length, 'unknown channel')}`, `No such channel: ${missing.join(', ')}. Connected: ${chans.map((c) => `${c.name} (${c.platform})`).join(', ') || 'none'}.`);

  const now = Math.floor(Date.now() / 1000);
  let start: number | undefined;
  if (typeof args.start === 'string' && args.start.trim()) {
    const ms = Date.parse(args.start.trim());
    if (Number.isNaN(ms)) return refuse('bad start', 'start is not an ISO-8601 time with a timezone.');
    start = Math.floor(ms / 1000);
  }
  const everySeconds = Math.round(Math.min(168, Math.max(1, typeof args.every_hours === 'number' && Number.isFinite(args.every_hours) ? args.every_hours : 24)) * 3600);
  const loose = posts.filter((p) => p.at === undefined).length;
  const slots = start === undefined && loose ? (await suggestSlots(env, who.userId, loose, now, await userTimeZone(env, who.userId, undefined))).slots : [];
  const plan = planSeriesTimes(posts, { now, start, everySeconds, slots });
  if ('error' in plan) return refuse('bad times', plan.error);

  const names = chans.filter((c) => ids.includes(c.id)).map((c) => `${c.name} (${c.platform})`).join(', ');
  const rows = posts.map((p, i) => `${i + 1}. ${new Date(plan.times[i] * 1000).toISOString()} · "${SHORT(p.text.replace(/\s+/g, ' '), 90)}"`);
  const args0 = `${plural(posts.length, 'post')}, ${plural(ids.length, 'channel')}`;
  if (args.dry_run === true) {
    note(request, args0, true, 'dry run, nothing scheduled');
    return text(`DRY RUN, nothing was scheduled. The plan, on ${names}:\n${rows.join('\n')}\nShow it to the user; schedule it with the same call without dry_run once they agree.`);
  }

  const done: string[] = [];
  let testMode = false;
  for (let i = 0; i < posts.length; i++) {
    const iso = new Date(plan.times[i] * 1000).toISOString();
    const key = 'mcp-series-' + (await sha256Hex(JSON.stringify([posts[i].text, [...ids].sort(), iso]))).slice(0, 36);   // a retried call never posts twice
    const r = await callApi(env, request, createPost, 'POST', '/api/v1/posts', { content: posts[i].text, channelIds: ids, scheduledAt: iso }, { 'idempotency-key': key });
    if (r.status !== 201) {
      note(request, args0, false, `${done.length} of ${posts.length} scheduled, then ${refusal(r.status, r.data)}`);
      return text(`Stopped at post ${i + 1} of ${posts.length}: ${r.data?.error ?? 'unexpected answer'}${r.data?.code ? ` (${r.data.code})` : ''}.\n${done.length ? `Already scheduled (${done.length}):\n${done.join('\n')}\n` : 'Nothing was scheduled before the stop.\n'}Posts ${i + 1} to ${posts.length} are NOT scheduled. Fix the cause and call again with the remaining posts (repeating a post that is already scheduled is safe: it is not posted twice).`, true);
    }
    if (r.data.test) testMode = true;
    done.push(`${i + 1}. ${iso} · group ${r.data.groupId}`);
  }
  note(request, args0, true, testMode ? `TEST MODE, ${plural(done.length, 'post')} checked, nothing posted` : `${plural(done.length, 'post')} scheduled, first ${utc(plan.times[0])}`);
  return text(`${testMode ? 'TEST MODE (nothing was saved or posted): ' : ''}${done.length} of ${posts.length} posts scheduled on ${names}:\n${done.join('\n')}`);
}

/** Is the account behind this MCP call on a paid plan? (Decides the tool list, and guards the paid tools when one is called by name.) */
const paidFor = async (env: Env, request: Request): Promise<boolean> => { const who = authOf(request); return who ? isPaidAccount(env, who.userId) : false; };

async function handle(env: Env, request: Request, msg: Rpc): Promise<unknown | null> {
  const id = msg.id;
  // Notifications (no id) get no answer.
  if (id === undefined || id === null) return null;
  switch (msg.method) {
    case 'initialize': {
      const paid = await paidFor(env, request);
      const asked = isRecord(msg.params) && typeof msg.params.protocolVersion === 'string' ? msg.params.protocolVersion : '';
      return rpcResult(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'vane', title: 'Vane: social media scheduler and auto-posting', version: '1.1.0' },
        instructions: 'Vane schedules and publishes social posts for the signed-in user. vane_list_channels returns the connected channels, vane_create_post schedules a post to them (post_now: true sends it within about a minute) vane_list_posts returns what is scheduled or was sent and vane_cancel_post cancels a scheduled post on some or all of its channels (a preview until confirm: true), vane_update_post changes the text, time or picture of a scheduled post, and vane_get_post shows one post with its status on every channel. Drafts: vane_list_drafts, vane_save_draft, vane_delete_draft and vane_schedule_draft. vane_list_snippets returns saved text snippets and vane_list_media the picture library (its urls can be used as media_url). vane_upload_media gets a new picture or video file into Vane, and media_alt describes it for people who cannot see it. Nothing is posted, changed or cancelled unless a tool call asks for it.' + (paid ? ' This account is on a paid plan, so vane_analyze_performance (what works), vane_best_times (when to post), vane_get_voice (how the user sounds) and vane_create_series (up to 14 posts in one call, with a dry_run preview) are available too.' : ''),
      });
    }
    case 'ping': return rpcResult(id, {});
    case 'tools/list': {
      if (!(await paidFor(env, request))) return rpcResult(id, { tools: TOOLS });
      const who = authOf(request);   // the Telegram bot tools exist only for an account that connected its own bot (Agents tab)
      return rpcResult(id, { tools: who && agentOn(request) && (await getNotifier(env, who.userId)) ? [...TOOLS, ...PRO_TOOLS, NOTIFY_TOOL, LEADS_TOOL, NEXT_REQUEST_TOOL] : [...TOOLS, ...PRO_TOOLS] });
    }
    case 'prompts/list': return rpcResult(id, { prompts: (await paidFor(env, request)) ? [...PROMPTS, ...PRO_PROMPTS] : PROMPTS });
    case 'prompts/get': {
      const p = isRecord(msg.params) ? msg.params : {};
      const name = typeof p.name === 'string' ? p.name : '';
      const paid = await paidFor(env, request);
      const known = [...PROMPTS, ...(paid ? PRO_PROMPTS : [])].find((x) => x.name === name);
      if (!known) return rpcError(id, -32602, `Unknown prompt: ${name.slice(0, 40)}`);
      const body = promptText(name, isRecord(p.arguments) ? p.arguments : {}, paid);
      if (!body) return rpcError(id, -32602, `Missing a required argument for "${name}".`);
      return rpcResult(id, { description: known.description, messages: [{ role: 'user', content: { type: 'text', text: body } }] });
    }
    case 'tools/call': {
      const p = isRecord(msg.params) ? msg.params : {};
      const args = isRecord(p.arguments) ? p.arguments : {};
      const finish = async (tool: string, r: ToolResult) => { await recordMcpCall(env, request, tool); await logTool(env, request, tool, r); return rpcResult(id, r); };
      if (p.name === 'vane_list_channels') return finish('vane_list_channels', await toolListChannels(env, request));
      if (p.name === 'vane_list_posts') return finish('vane_list_posts', await toolListPosts(env, request, args));
      if (p.name === 'vane_create_post') return finish('vane_create_post', await toolCreatePost(env, request, args));
      if (p.name === 'vane_cancel_post') return finish('vane_cancel_post', await toolCancelPost(env, request, args));
      if (p.name === 'vane_update_post') return finish('vane_update_post', await toolUpdatePost(env, request, args));
      if (p.name === 'vane_get_post') return finish('vane_get_post', await toolGetPost(env, request, args));
      if (p.name === 'vane_list_drafts') return finish('vane_list_drafts', await toolListDrafts(env, request));
      if (p.name === 'vane_save_draft') return finish('vane_save_draft', await toolSaveDraft(env, request, args));
      if (p.name === 'vane_delete_draft') return finish('vane_delete_draft', await toolDeleteDraft(env, request, args));
      if (p.name === 'vane_schedule_draft') return finish('vane_schedule_draft', await toolScheduleDraft(env, request, args));
      if (p.name === 'vane_list_snippets') return finish('vane_list_snippets', await toolListSnippets(env, request, args));
      if (p.name === 'vane_upload_media') return finish('vane_upload_media', await toolUploadMedia(env, request, args));
      if (p.name === 'vane_list_media') return finish('vane_list_media', await toolListMedia(env, request, args));
      if (typeof p.name === 'string' && AGENT_TOOL_NAMES.has(p.name) && !agentOn(request)) return finish('unknown', text('Unknown tool.', true));
      if (p.name === 'vane_notify_me') {
        if (!(await paidFor(env, request))) { note(request, '', false, 'refused: paid_plan_required'); return finish('vane_notify_me', text(PAID_ONLY, true)); }
        return finish('vane_notify_me', await toolNotify(env, request, args));
      }
      if (p.name === 'vane_send_leads') {
        if (!(await paidFor(env, request))) { note(request, '', false, 'refused: paid_plan_required'); return finish('vane_send_leads', text(PAID_ONLY, true)); }
        const who = authOf(request);
        if (!who) return finish('vane_send_leads', text('Not signed in.', true));
        const c = cleanLeads(args.items);
        if (!c.ok) return finish('vane_send_leads', text(c.error, true));
        const r = await sendLeads(env, who.userId, c.leads, typeof args.intro === 'string' ? args.intro : '');
        note(request, '', r.stopped === null, `${r.sent} lead(s) sent` + (r.stopped ? `, stopped: ${r.stopped}` : ''));
        if (r.stopped === null) return finish('vane_send_leads', text(`Sent ${r.sent} lead message(s).`));
        return finish('vane_send_leads', text(`Sent ${r.sent}, then stopped: ${r.stopped === 'not_set' ? 'no bot is connected to this account' : r.stopped === 'limit' ? 'the daily limit of messages is used up' : 'Telegram did not take the message'}.`, true));
      }
      if (p.name === 'vane_next_request') {
        if (!(await paidFor(env, request))) { note(request, '', false, 'refused: paid_plan_required'); return finish('vane_next_request', text(PAID_ONLY, true)); }
        const who = authOf(request);
        if (!who) return finish('vane_next_request', text('Not signed in.', true));
        if (!(await getNotifier(env, who.userId))) {
          const acc = await env.DB.prepare('SELECT email FROM users WHERE id = ?1').bind(who.userId).first<{ email: string }>();
          return finish('vane_next_request', text(`No Telegram bot is connected to the Vane account this assistant is signed in with (${acc?.email ?? 'unknown'}). Tell the user this address: they connect the bot in Vane → Agents while signed in as ${acc?.email ?? 'that account'}.`, true));
        }
        const got = await takeRequest(env, who.userId);
        const due = got ? null : await takeScheduledRun(env, who.userId);
        note(request, '', true, got ? 'run-now request taken' : due ? 'scheduled run due' : 'nothing due');
        if (due) return finish('vane_next_request', text(`SCHEDULED RUN due now: run ${due.index} of ${due.total} today (the owner's chosen hours). ${due.index === 1 ? 'First run of the day: do the full run, STEPS 1-5.' : due.index === due.total ? 'Last run of the day: do STEPS 1, 4, 5 and fix tomorrow\'s queue.' : 'Middle run: do STEPS 4 and 5, plus step 3 only if fewer than 2 posts are scheduled for today and tomorrow.'}${due.total === 1 ? ' (Only one run a day: do the full run.)' : ''}`));
        return finish('vane_next_request', text(got ? `RUN NOW requested by the owner from Telegram.${got.text ? ` Focus: ${got.text}` : ' No special focus.'}${got.waitingMore ? ` (${got.waitingMore} more waiting.)` : ''}` : 'Nothing due: no request and no scheduled hour now. End quietly.'));
      }
      if (typeof p.name === 'string' && PRO_TOOL_NAMES.has(p.name)) {
        if (!(await paidFor(env, request))) { note(request, '', false, 'refused: paid_plan_required'); return finish(p.name, text(PAID_ONLY, true)); }
        if (p.name === 'vane_analyze_performance') return finish(p.name, await toolAnalyze(env, request, args));
        if (p.name === 'vane_best_times') return finish(p.name, await toolBestTimes(env, request, args));
        if (p.name === 'vane_get_voice') return finish(p.name, await toolGetVoice(env, request));
        return finish(p.name, await toolCreateSeries(env, request, args));
      }
      return rpcError(id, -32602, `Unknown tool: ${String(p.name)}`);
    }
    default: return rpcError(id, -32601, `Method not found: ${String(msg.method)}`);
  }
}

const unauthorized = (request: Request, invalid: boolean): Response =>
  new Response(JSON.stringify(rpcError(null, -32001, invalid ? 'The access token is invalid or expired.' : 'Sign in to Vane to use this connector.')), {
    status: 401,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadataUrl(request)}"${invalid ? ', error="invalid_token"' : ''}`, ...CORS },
  });

/**
 * Who is calling. A Vane API key (Claude Desktop config, Claude Code, scripts) goes straight through. The connector's OAuth access token
 * is swapped for the API key of its grant, so the tools below run exactly as for that key. No credentials at all → 401 pointing at the
 * OAuth discovery document: that is what makes Claude show its "Connect" button.
 */
async function authenticate(env: Env, request: Request): Promise<Request | Response> {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '');
  if (!bearer) return unauthorized(request, false);
  if (!bearer[1].startsWith(ACCESS_PREFIX)) {
    // A plain API key. Find out whose it is, so the tool list (paid tools) and the agent log know the account. It is checked like any
    // inner call (valid, not revoked, allowed by the plan) and, like them, not counted: the call is counted once, as the tool call.
    const probe = new Request(request.url, { method: 'GET', headers: request.headers });
    markMcpInternal(probe, request);
    if ((await requireApiKey(probe, env, 'post')).ok) { const who = authOf(probe); if (who) rememberAuth(request, who); }
    return request;
  }
  const g = await grantForAccessToken(env, bearer[1], Math.floor(Date.now() / 1000));
  if (!g) return unauthorized(request, true);
  const headers = new Headers(request.headers);
  headers.delete('authorization');
  const forced = new Request(request, { headers });
  forceKeyId(forced, g.keyId);
  markMcpClient(forced, g.integration);   // a Notion agent is counted as Notion, anything else as Claude
  rememberAuth(forced, { userId: g.userId, keyId: g.keyId, integration: g.integration });   // for the agent log
  return forced;
}

export const onRequestPost: PagesFunction<Env> = async ({ request: incoming, env }) => {
  const who = await authenticate(env, incoming);
  if (who instanceof Response) return who;
  const request = who;
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return json(rpcError(null, -32600, 'Request too large'), 413);
  const raw = await request.text();
  if (raw.length > MAX_BODY) return json(rpcError(null, -32600, 'Request too large'), 413);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return json(rpcError(null, -32700, 'Parse error'), 400); }

  const batch = Array.isArray(body);
  const msgs = (batch ? (body as unknown[]) : [body]).slice(0, 20);
  const out: unknown[] = [];
  for (const m of msgs) {
    if (!isRecord(m) || m.jsonrpc !== '2.0') { out.push(rpcError(null, -32600, 'Invalid Request')); continue; }
    const a = await handle(env, request, m as Rpc);
    if (a) out.push(a);
  }
  if (!out.length) return new Response(null, { status: 202 });
  return json(batch ? out : out[0], 200, CORS);
};

// The server never pushes anything, so there is no SSE stream to open.
export const onRequestOptions: PagesFunction<Env> = async () => preflight();
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
