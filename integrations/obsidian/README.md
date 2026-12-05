# Vane for Obsidian

Post or schedule the open note, or the text you selected, to the channels you connected in [Vane](https://vaneapp.dev), such as Telegram, Bluesky, Mastodon, Discord and Slack, without leaving Obsidian. Works on desktop and mobile.

## Before you start

- You need a **Vane account** (a free one is enough to try it) and an **API key**. In Vane open Dashboard → API keys and create a key with "Used with: Obsidian plugin". A test key (`cpost_test_…`) checks everything and posts nothing.
- Posting for real with a live key needs a Vane plan with API access; posts count against your plan like any API post. See [vaneapp.dev/pricing](https://vaneapp.dev/pricing).
- Your channels (Telegram, Bluesky, …) are connected in Vane, not in Obsidian.

## Install

**From Community plugins** (once the plugin is listed): Settings → Community plugins → Browse → search "Vane" → Install → Enable.

**By hand:** download `main.js`, `manifest.json` and `styles.css` from the latest [release](../../releases/latest), put them in `<your vault>/.obsidian/plugins/vane/`, then enable **Vane** in Settings → Community plugins. (The same files are in `vane-for-obsidian.zip` on [vaneapp.dev](https://vaneapp.dev/downloads/vane-for-obsidian.zip).)

Then: Settings → Vane → paste the key → **Load channels**.

## Use

Open a note, press Ctrl/Cmd+P and run **Vane: Post note** (or click the send icon in the ribbon). Select text and run **Vane: Post selection** for a part of a note. Tick the channels, choose "As soon as possible" or a time, press Post. **Vane: Reload channels** reads your channels again after you connect a new one in Vane.

The note is turned into plain post text first: properties, `%%comments%%`, embeds and images are dropped, `**bold**`, headings and `[[wikilinks]]` lose their markers, web links are written out in full, #hashtags and line breaks stay. You can edit the text in the window before sending; both clean-up steps can be switched off in the settings.

## Disclosures

- **Network use.** The plugin talks to one service, the Vane API at `https://vaneapp.dev/api/v1` (you can change the address in the settings if you run your own Vane). It sends: your API key with every request; a request for your channel list when you press **Load channels**, run **Reload channels**, or open the post window; and, only when you press **Post** or **Schedule**, the text in the window, the channels you ticked and the time. Nothing is sent when you only open a note, and nothing is sent before you add a key. Vane's [terms](https://vaneapp.dev/terms) and [privacy policy](https://vaneapp.dev/privacy) apply.
- **Account required.** A Vane account and an API key are required to use the plugin. Posting for real needs a plan with API access (see above); test keys are free.
- **Where the key is stored.** In the plugin's `data.json` inside your vault (`.obsidian/plugins/vane/data.json`), in plain text, as Obsidian plugins normally store settings. Keep that file out of anything you share or sync publicly, and revoke the key in Vane if it leaks.
- **No telemetry, no ads, no self-updates.** The plugin sends no usage data, shows no ads and never installs or updates anything by itself.
- **Files.** It reads only the note you ask it to post. It does not read or write files outside your vault.

## Build from source

From the repository root of the Vane project: `npm run build:obsidian` writes `integrations/obsidian/main.js` and `public/downloads/vane-for-obsidian.zip`, and `npm run test:unit` runs the converter, API and "build is current" checks. To type-check against Obsidian's own typings: `cd integrations/obsidian && npm install && npm run typecheck`.

Source layout: `src/convert.ts` (Markdown to post text, pure), `src/api.ts` (calls to the Vane API, pure), `src/main.ts` (commands, window, settings).

## License

[MIT](LICENSE)
