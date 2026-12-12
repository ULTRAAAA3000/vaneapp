# Vane for Claude (plugin)

Adds the Vane connector and seven commands that show up when you type `/`:

- `/vane:post <text> [channels] [when]`
- `/vane:draft <topic> [channels] [tone]`
- `/vane:channels`
- `/vane:upcoming`
- `/vane:recent`
- `/vane:analyze [days]` (paid plans): what works in your posts and what to try
- `/vane:series <topic> [count] [channels]` (paid plans): a series in your voice on the best times, scheduled after you approve

## What the connector can do (all tools, in plain words)

Everything happens in the signed-in person's own Vane account. Nothing is sent, published or deleted unless Claude is asked to.

**Read only (change nothing)**
- `vane_list_channels`: lists the connected social channels.
- `vane_list_posts`: lists scheduled posts, or sent, failed and cancelled ones.
- `vane_get_post`: shows one post with its status on every channel.
- `vane_list_drafts`, `vane_list_snippets`, `vane_list_media`: list saved drafts, text snippets and library files.
- `vane_analyze_performance`, `vane_best_times`, `vane_get_voice` (paid plans): facts from the person's own posts, the best times to post, and how they usually write.

**Publish (posts go out to the public on the person's channels)**
- `vane_create_post`: schedules a post to one or more channels, at a chosen time or right away (`post_now`).
- `vane_schedule_draft`: publishes a saved draft the same way.
- `vane_create_series` (paid plans): schedules up to 14 posts in one call. `dry_run` shows a preview and publishes nothing.

**Change or delete**
- `vane_update_post`: changes the text, time or picture of a post that is still scheduled.
- `vane_cancel_post`: cancels a scheduled post on some or all channels. It is only a preview until `confirm: true`.
- `vane_save_draft`: saves or changes a private draft. It publishes nothing.
- `vane_delete_draft`: permanently deletes one saved draft. Nothing is published and no scheduled post is affected.

**Send messages to the person's own Telegram bot (only if they connected one in Vane, Agents tab)**
- `vane_notify_me`: sends a text message to that bot chat.
- `vane_send_leads`: sends a list of found posts to that bot chat, one message each with an Open button.
- `vane_next_request`: reads the next "run now" request the person sent from their bot.
These write only to the person's own chat and to nobody else.

The tools cannot pay, change billing, change who has access to the account, or touch other people's accounts. A "test" key posts nothing at all.

## Claude Code

```
/plugin marketplace add ULTRAAAA3000/vaneapp
/plugin install vane@vane
```

Then run `/mcp`, choose vane and sign in once.

## Claude (desktop app / Cowork)

Download `vane-for-claude.zip` from https://vaneapp.dev/downloads/vane-for-claude.zip and add it under Plugins, then connect Vane when asked.

The commands also exist as MCP prompts in the connector itself, so any app that lists connector prompts shows them without the plugin.
