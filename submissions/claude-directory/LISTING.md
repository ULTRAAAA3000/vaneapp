# Claude directory: connector listing (after "Changes requested", 12.12.2026)

Reason from the review: the name or author is another company's brand, too close to another listing, or cannot be checked as written.
"Vane" alone is also the name of a well-known open-source AI search engine, so the name is made longer and the author is a company that can be checked on the site.

## Name (pick one; do not use the bare word "Vane")
1. **Vane Post: Social Media Scheduler**   (recommended)
2. Vane Social Posting
3. Vane Post for Social Channels

## Author / publisher
AKERR-SHY s.r.o. (the company on vaneapp.dev/terms and vaneapp.dev/privacy), website https://vaneapp.dev, support info.vaneapp@gmail.com

## Tagline (one line)
Schedule and publish social posts to Telegram, Bluesky, Mastodon, Discord, Slack and more.

## Short description
Vane Post is a social media scheduler. Ask Claude to look at your connected channels, write a post and publish it now or at the time you choose, or to cancel a scheduled post. It is not a search engine or an AI answer tool.

## Long description
Vane Post is a social media scheduler at vaneapp.dev. You connect your channels once (Telegram, Bluesky, Mastodon, Discord, Slack and more) and this connector lets Claude work with them for you:

- See which channels are connected and what is scheduled or already published.
- Write a post (or draft one for your approval) and publish it now or at a time you choose, to one channel or several.
- Change or cancel a scheduled post. Cancelling is a preview until you confirm.

Posts go through your normal Vane account, so your plan and its post limits apply. Nothing is published unless you ask for it, and a test key posts nothing at all. You sign in with your Vane account and press Allow; you can disconnect at any time by revoking the "Claude connector" key in the Vane dashboard.

Examples: "Show my Vane channels." "Post 'We shipped link clicks' to Bluesky and Mastodon tomorrow at 9:00." "What is scheduled this week?"

## Do not write
- The bare name "Vane" as the title, or any wording that sounds like a search engine or an AI answer engine.
- Other companies' names in the title (Telegram, Bluesky, Mastodon go only in the description).
- "Free forever" (the free start is a 30 post trial). X/Twitter is not supported.

## Fields
- Website: https://vaneapp.dev  Privacy: https://vaneapp.dev/privacy  Terms: https://vaneapp.dev/terms  Support: info.vaneapp@gmail.com
- Server URL: https://vaneapp.dev/api/v1/mcp
- Logo: submissions/_shared/vane-logo-512.png
- Appeal text, if it is refused again: "Vane Post (vaneapp.dev) is operated by AKERR-SHY s.r.o. It is a social media scheduler and has no relation to the open-source search project of a similar name. The listing now carries the full product name and the company as the author."

## Second review: "Undescribed server tools that send or delete" (12.12.2026)
Fixed in the files the directory reads: integrations/claude-plugin/README.md and integrations/claude-mcp/README.md now list every tool by what it can do (read, publish, change/delete, message the owner's own Telegram bot), and plugin.json says so in one line. Before resubmitting after 12 December 2026 08:36 UTC, make sure the repo you submit has these commits (main) and add to the long description:

"Tools that publish: create post, schedule draft, create series. Tools that change or delete: update post, cancel post (preview until confirmed), delete draft. Optional: send a message to your own Telegram bot. Nothing runs unless you ask Claude for it."
