# Profile posts: publish to your own Vane page, like other authors' posts

A person can publish a post straight to their public profile (`vaneapp.dev/@handle`), and any signed-in account can like posts of other authors. A profile has two tabs: **Posts** and **Liked**. The same posts are served as JSON, so a mini-feed on the landing page is one call.

## How it works

1. **A channel of type `vane`.** When a profile is switched on (`PUT /api/profile`), the account gets a channel named `@handle` (`lib/profileposts.ts → syncProfileChannel`). It appears in the composer first among the channels, with the Vane mark; there is nothing to connect. Switching the profile off turns the channel off but keeps the row, so the posts come back when it is switched on again. The channel cannot be deleted by hand (409 `profile_channel`): it would erase every post of the profile.
2. **Nothing leaves Vane.** The cron worker "delivers" such a post by marking it `sent` (`worker/src/dispatch.ts`). The `posts` row *is* the profile post, so scheduling, the queue, "post now", Library pictures, retries, the Activity tab in Analytics all work unchanged.
3. **What is public.** A post is public when its row is `sent`, its channel is type `vane`, and its author's profile is **live**: switched on, with at least one real active channel (the profile channel itself does not count), and not hidden by the admin (Admin → Profiles). One rule serves the page, `/api/feed` and the Liked tab.
4. **Likes** live in `profile_post_likes (post_id, user_id)`; deleting a post or an account removes them. Only a public post can be liked; taking a like back always works. 240 likes / 10 minutes per account.
5. **The Liked tab** shows what a person liked (posts of authors who are no longer live are left out). It is public by default; the owner can switch it off (Edit profile → "Show what I liked", table `profile_feed_prefs`). Then visitors get no tab and `/api/feed?tab=liked` answers 403; the owner always sees it on `/profile`.

## Where it shows

| | |
|---|---|
| Composer (`/app`) | the `@handle` channel, first in the list, Vane preview card; 1000 characters, text and **one picture from your Library** (outside addresses and video are refused: a post must not load a visitor's browser from a third-party site) |
| `/profile` (your page) | tabs **Posts** / **Liked**, likes, the "Show what I liked" switch |
| `/@handle` (public, server-rendered) | tabs, posts newest first, 20 per page with an "Older posts" link, like buttons |
| Analytics → Activity | the profile channel is a channel like any other |

## The public page and its script

The page is cached for everybody (60 s). The like numbers and your own likes are therefore fetched afterwards by one small inline script that calls `GET /api/feed/state` and `POST /api/profile/like`. The script is allowed in the Content-Security-Policy by its SHA-256 (`script-src 'self' 'sha256-…'`, `connect-src 'self'`), so no other inline script can run and there is no file to go stale in a cache. The only file the page loads is `/assets/follow.js` (the Follow button, `'self'`). A profile with no posts has no inline script and no hash in its policy. A visitor who clicks a heart is sent to `/login?next=/@handle` and comes back to the profile. Pages after the first and the Liked tab are `noindex`.

## API

| | |
|---|---|
| `GET /api/feed` | newest public posts of every live profile (the landing mini-feed). `limit` 1..30, `before` = `next` of the previous answer. Cacheable for visitors (60 s) |
| `GET /api/feed?handle=anna` | one profile's posts. The owner also sees them before the profile is live |
| `GET /api/feed?handle=anna&tab=liked` | what she liked (403 if private, except for her) |
| `GET /api/feed/state?ids=a,b` | live like counts and which ones you liked (never cached) |
| `POST /api/profile/like` `{ postId, liked }` | like / take back. 401 signed out, 404 not public, 429 too many |
| `GET/PUT /api/profile` | now also `showLiked` |

A post: `{ id, handle, name, avatarUrl, content, imageUrl, media, sentAt, likes, comments, reposts, liked?, reposted? }`. `media` is the post's first media item when it is from Vane's own library: `{ type: 'image' | 'video', url, width, height }` (an MP4 or MOV is a video; `imageUrl` stays the picture for older pages). `width` and `height` come from the media library when it recorded them (a picture does, a video does not) and are `null` otherwise. The feed page draws every photo or video in a frame of a fixed shape (4:5 .. 1.91:1, a video down to 9:16, whole inside on a blurred copy of itself, never stretched or cut) that has its shape before the file arrives, so the feed does not jump; a small picture is not blown up; nothing autoplays, one video plays at a time, and a video that scrolls away stops. The videos are served from `vaneapp.dev/api/media/` (Range requests), so `media-src` in `public/_headers` must list `https://vaneapp.dev`. All of it sits under the **Public profile** module switch (Admin → Modules).

## Rolling it out

Run **once** on an existing database (after `db:migrate:follows`; the numbers are the order they were made in: 0011 follows, 0012 messages, 0013 this one) (a fresh one from `schema.sql` already has it):

```
npm run db:migrate:profile-posts
```

It widens `channels.type` with `'vane'` (SQLite needs a table rebuild; posts, logs and the analytics tables `post_metrics`, `channel_followers`, `analytics_bot_hot` are copied aside and put back, see `scripts/profileposts-migration-unit.mjs`) and creates the two new tables. Until it is run nothing breaks: profiles keep working, the profile channel is simply not created, `/api/feed` answers an empty list, and liking says which migration to run. `npm run db:check` (and Admin → Health) names the migration if it is missing.

## Decisions worth knowing

- A post to the profile uses one unit of the plan's post quota, like a post to any channel (the quota counts posts, not channels). To make profile-only posts free, skip the gate in `functions/api/posts/create.ts` when every target is type `vane`.
- Like every channel, the profile channel is selected in the composer by default; untick it to keep a post off the page.
- `lib/profileposts.ts → latestPosts` is the one function the landing mini-feed needs; the landing page itself is not changed yet.
- A guest on the feed who tries to like, repost, reply or report is not sent to the sign-in page: `askLogin` in `public/assets/feed.js` opens a small sheet (in the glass of the feed, with its spring) that says what the action needs, with "Create account" (`/login?mode=register`), "Log in" and "Not now". The feed asks `GET /api/auth/me` once at the start, so a guest gets the sheet before anything is sent (no heart that flashes on and off); a 401 from any action ends in the same sheet. Signed-in users never see it. Checks: `scripts/feed-design-unit.mjs`.
- Tests: `scripts/profileposts-unit.mjs` (88 checks, real code and `schema.sql`).

## Together with the other profile features

- **Live means a real channel.** The `'vane'` channel exists for every switched-on profile, so every rule that asks "has this author connected a channel?" (the Authors list, similar authors, the sitemap, follows, the admin counts) must skip it: `c.type != 'vane'`. A profile with nothing but its own page channel is not live and shows nowhere.
- **Follows.** The Follow button on `/@handle` and the likes script share the page: the Follow script is the file `/assets/follow.js`, the likes script is the inline one above. A like is not a follow; the follower count and the lists are in `lib/follows.ts`.
