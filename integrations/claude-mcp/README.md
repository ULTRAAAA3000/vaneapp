# Vane for Claude (connector)

Lets Claude see your Vane channels and schedule posts for you: "post this to Telegram and Bluesky tomorrow at 9:00".

Tools: 19, all listed in plain words below ("What the connector can do").

Ready-made commands (MCP prompts): `post`, `draft`, `channels`, `upcoming`, `recent`. In Claude press + and choose Vane. For commands that pop up when you type `/`, install the plugin in `integrations/claude-plugin` (commands `/vane:post`, `/vane:draft`, `/vane:channels`, `/vane:upcoming`, `/vane:recent`). `draft` has Claude write the text and schedules only after you approve; it does not use Vane AI credits.
Posts go through the normal Vane API, so your plan quota applies.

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

## Easiest: add it as a connector in Claude (no key, no files)

1. Claude → Settings → Connectors → **Add custom connector**.
2. Name: `Vane`. URL: `https://vaneapp.dev/api/v1/mcp`. Add.
3. Click **Connect**. A Vane page opens: sign in, press **Allow**.
   Prefer a key you already have? Open "Use one of my own API keys instead" on that page and click it in the list (Claude ones first). A live key posts for real, a test key posts nothing. You can still paste a key if you like.
4. Ask Claude: "Show my Vane channels", then "Post 'Hello' to telegram tomorrow at 9:00".

What happens behind the button: Vane creates one API key called "Claude connector" for you (live if your plan has the API, otherwise a test key that posts nothing). To disconnect, revoke that key in the dashboard → API keys.

## Advanced: Claude Desktop with a local file or a key in the config

### 1. Get a key

Vane dashboard → API keys → create a key. Use `cpost_test_…` to try it, `cpost_live_…` to really post.

### 2. Claude Desktop

1. Install Node.js 18+ (nodejs.org) if you don't have it.
2. Download `vane-mcp.mjs` from this folder (GitHub → file → Download raw file) and put it anywhere, e.g. `Documents/vane-mcp.mjs`.
3. Claude Desktop → Settings → Developer → Edit Config. Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "vane": {
      "command": "node",
      "args": ["/full/path/to/vane-mcp.mjs"],
      "env": { "VANE_API_KEY": "cpost_live_your_key" }
    }
  }
}
```

   The path is where you saved the file: `C:\\Users\\You\\Documents\\vane-mcp.mjs` on Windows (double backslashes), `/Users/you/Documents/vane-mcp.mjs` on macOS. The config file itself is in `%APPDATA%\\Claude` (Windows) or `~/Library/Application Support/Claude` (macOS).
4. Fully quit Claude Desktop (system tray / menu bar → Quit) and open it again. The Vane tools appear under the tools icon.
5. Try with a `cpost_test_…` key: "Show my Vane channels", then "Post 'Hello' to telegram tomorrow at 9:00 UTC". Claude answers `TEST MODE` and nothing is posted.

If the tools do not appear: Node is not installed or the path is wrong (Settings → Developer shows the server as failed with the reason).

Once `@vane/mcp-server` is published to npm the file download is not needed: `"command": "npx", "args": ["-y", "@vane/mcp-server"]`.

### Clients that send their own header (Claude Code, the Messages API connector)

Point them at `https://vaneapp.dev/api/v1/mcp` and send `Authorization: Bearer <your key>`.
