/* /app — dashboard */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var esc = Vane.esc;

  // ───────────────────────── state ─────────────────────────
  var S = {
    shares: {},
    user: null,
    uploads: false,
    channels: [],
    selected: new Set(),
    selectionTouched: false,
    upcoming: [],
    history: [],
    finished: [],     // sent + failed only: what the results cards count (the history list also holds cancelled posts that can fill its 200 rows)
    limit: { upcoming: 200, history: 200, finished: 200 },   // rows asked for per list (one row = one post on one channel); "Show more" raises it
    total: { upcoming: 0, history: 0, finished: 0 },       // rows that exist: when more than the list holds, the list says it is cut
    tab: 'upcoming',
    armed: {},          // two-step confirm state: key → timeout id
    submitting: false,
    refreshing: false,  // a background posts refresh is in flight
    rev: 0,             // bumped on every posts load, so a stale background refresh can be dropped
    quick: false,       // Quick Connect (shared bot) available on this server
    profileChannel: 'none', // the channel for posting to your own Vane page: ready | off | none | needs_migration
    systemBot: '@VanePublishBot',
    connTab: 'quick',
    net: 'telegram'     // network shown in the preview
  };

  var TG_LIMIT = 4096, CAPTION_LIMIT = 1024, MAX_LEN = 10000;

  // small "opens elsewhere" arrow, shown on pills that link to the published post
  var EXT = '<svg class="h-3 w-3 text-white/40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7M8 7h9v9"/></svg>';
  var ICON = {
    trash: '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6M10 11v6M14 11v6"/></svg>',
    spark: '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16v4M17 18h4"/></svg>',
    clock: '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    video: '<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="M16 10l6-3v10l-6-3z"/></svg>',
    image: '<svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>'
  };

  // ───────────────────────── networks ─────────────────────────
  // Brand glyphs come from Simple Icons 16.37 (CC0, simpleicons.org); the landing (public/index.html) uses the very same paths, scripts/neticons-unit.mjs
  // keeps the two in step. LinkedIn keeps its earlier glyph (the library no longer ships it); Webhook has no brand and keeps the generic link.
  // One entry per social network: icon, tile colour, text limit, preview background and the card in the connect dialog.
  // To open a network for connecting: set ready: true and add a <div data-step="<key>"> setup block to the dialog in app.html.
  // (LinkedIn and Threads are switched on at boot by the server: their `ready` follows /api/auth/me → features, i.e. whether the app keys are set.)
  // Limits: Telegram 4096 (1024 under an image or video), LinkedIn 3000, Threads 500, Bluesky 300 (graphemes), Mastodon 500 (a link counts as 23).
  var NET = {
    telegram: {
      name: 'Telegram', ready: true, blurb: 'Channels and groups', setup: 'Choose how Vane should publish to your channel.',
      tile: 'bg-sky-500/15 text-sky-300', limit: 4096, bg: '#0e1621', hint: '',
      icon: { fill: true, d: 'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z' }
    },
    linkedin: {
      name: 'LinkedIn', ready: false, blurb: 'Your LinkedIn profile', setup: 'Sign in with LinkedIn and allow Vane to post for you.',
      tile: 'bg-blue-600/20 text-blue-300', limit: 3000, bg: '#000000', hint: 'LinkedIn folds long posts behind “see more” after about three lines.',
      icon: { fill: true, d: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z' }
    },
    threads: {
      name: 'Threads', ready: false, blurb: 'Your Threads profile', setup: 'Sign in with Threads and allow Vane to publish for you.',
      tile: 'bg-white/10 text-white/85', limit: 500, bg: '#101010', hint: '',
      icon: { fill: true, d: 'M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.46-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z' }
    },
    bluesky: {
      name: 'Bluesky', ready: true, blurb: 'Your Bluesky account', setup: 'Sign in with an app password. It never opens your main account.',
      tile: 'bg-cyan-400/15 text-cyan-300', limit: 300, bg: '#161e27', hint: 'Bluesky counts graphemes, so an emoji is one character.',
      icon: { fill: true, d: 'M5.202 2.857C7.954 4.922 10.913 9.11 12 11.358c1.087-2.247 4.046-6.436 6.798-8.501C20.783 1.366 24 .213 24 3.883c0 .732-.42 6.156-.667 7.037-.856 3.061-3.978 3.842-6.755 3.37 4.854.826 6.089 3.562 3.422 6.299-5.065 5.196-7.28-1.304-7.847-2.97-.104-.305-.152-.448-.153-.327 0-.121-.05.022-.153.327-.568 1.666-2.782 8.166-7.847 2.97-2.667-2.737-1.432-5.473 3.422-6.3-2.777.473-5.899-.308-6.755-3.369C.42 10.04 0 4.615 0 3.883c0-3.67 3.217-2.517 5.202-1.026' }
    },
    mastodon: {
      name: 'Mastodon', ready: true, blurb: 'Any Mastodon server', setup: 'Enter your server, then allow Vane to post on your server.',
      tile: 'bg-indigo-500/15 text-indigo-300', limit: 500, bg: '#191b22', hint: 'Mastodon counts every link as 23 characters, however long it is.',
      icon: { fill: true, d: 'M23.268 5.313c-.35-2.578-2.617-4.61-5.304-5.004C17.51.242 15.792 0 11.813 0h-.03c-3.98 0-4.835.242-5.288.309C3.882.692 1.496 2.518.917 5.127.64 6.412.61 7.837.661 9.143c.074 1.874.088 3.745.26 5.611.118 1.24.325 2.47.62 3.68.55 2.237 2.777 4.098 4.96 4.857 2.336.792 4.849.923 7.256.38.265-.061.527-.132.786-.213.585-.184 1.27-.39 1.774-.753a.057.057 0 0 0 .023-.043v-1.809a.052.052 0 0 0-.02-.041.053.053 0 0 0-.046-.01 20.282 20.282 0 0 1-4.709.545c-2.73 0-3.463-1.284-3.674-1.818a5.593 5.593 0 0 1-.319-1.433.053.053 0 0 1 .066-.054c1.517.363 3.072.546 4.632.546.376 0 .75 0 1.125-.01 1.57-.044 3.224-.124 4.768-.422.038-.008.077-.015.11-.024 2.435-.464 4.753-1.92 4.989-5.604.008-.145.03-1.52.03-1.67.002-.512.167-3.63-.024-5.545zm-3.748 9.195h-2.561V8.29c0-1.309-.55-1.976-1.67-1.976-1.23 0-1.846.79-1.846 2.35v3.403h-2.546V8.663c0-1.56-.617-2.35-1.848-2.35-1.112 0-1.668.668-1.67 1.977v6.218H4.822V8.102c0-1.31.337-2.35 1.011-3.12.696-.77 1.608-1.164 2.74-1.164 1.311 0 2.302.5 2.962 1.498l.638 1.06.638-1.06c.66-.999 1.65-1.498 2.96-1.498 1.13 0 2.043.395 2.74 1.164.675.77 1.012 1.81 1.012 3.12z' }
    },
    discord: {
      name: 'Discord', ready: true, blurb: 'A channel on your server', setup: 'Paste a webhook link from your Discord server.',
      tile: 'bg-violet-500/15 text-violet-300', limit: 2000, bg: '#313338', hint: 'Discord allows 2000 characters. Posts go out through a webhook, so mentions like @everyone are turned off.',
      icon: { fill: true, d: 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z' }
    },
    devto: {
      name: 'Dev.to', ready: true, blurb: 'Publish as an article', setup: 'Paste an API key from your Dev.to settings.',
      tile: 'bg-zinc-400/15 text-zinc-200', limit: 10000, bg: '#0a0a0a', hint: 'Each post becomes a Dev.to article: the first line is the title, #hashtags become tags (up to 4).',
      icon: { fill: true, d: 'M7.42 10.05c-.18-.16-.46-.23-.84-.23H6l.02 2.44.04 2.45.56-.02c.41 0 .63-.07.83-.26.24-.24.26-.36.26-2.2 0-1.91-.02-1.96-.29-2.18zM0 4.94v14.12h24V4.94H0zM8.56 15.3c-.44.58-1.06.77-2.53.77H4.71V8.53h1.4c1.67 0 2.16.18 2.6.9.27.43.29.6.32 2.57.05 2.23-.02 2.73-.47 3.3zm5.09-5.47h-2.47v1.77h1.52v1.28l-.72.04-.75.03v1.77l1.22.03 1.2.04v1.28h-1.6c-1.53 0-1.6-.01-1.87-.3l-.3-.28v-3.16c0-3.02.01-3.18.25-3.48.23-.31.25-.31 1.88-.31h1.64v1.3zm4.68 5.45c-.17.43-.64.79-1 .79-.18 0-.45-.15-.67-.39-.32-.32-.45-.63-.82-2.08l-.9-3.39-.45-1.67h.76c.4 0 .75.02.75.05 0 .06 1.16 4.54 1.26 4.83.04.15.32-.7.73-2.3l.66-2.52.74-.04c.4-.02.73 0 .73.04 0 .14-1.67 6.38-1.8 6.68z' }
    }
  };
  NET.slack = {
    name: 'Slack', ready: true, blurb: 'A channel in your workspace', setup: 'Paste an incoming webhook link from your Slack workspace.',
    tile: 'bg-fuchsia-500/15 text-fuchsia-300', limit: 3000, bg: '#1a1d21', hint: 'Slack allows 3000 characters. Posts go out through a webhook, so @channel and @here pings are turned off.',
    icon: { fill: true, d: 'M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313zM8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312zM18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312zM15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z' }
  };
  NET.hashnode = {
    name: 'Hashnode', ready: true, blurb: 'Publish as an article', setup: 'Paste a personal access token from your Hashnode account.',
    tile: 'bg-blue-600/15 text-blue-300', limit: 10000, bg: '#0f172a', hint: 'Each post becomes a Hashnode article: the first line is the title, the rest is the text (Markdown works).',
    icon: { fill: true, d: 'M22.351 8.019l-6.37-6.37a5.63 5.63 0 0 0-7.962 0l-6.37 6.37a5.63 5.63 0 0 0 0 7.962l6.37 6.37a5.63 5.63 0 0 0 7.962 0l6.37-6.37a5.63 5.63 0 0 0 0-7.962zM12 15.953a3.953 3.953 0 1 1 0-7.906 3.953 3.953 0 0 1 0 7.906z' }
  };
  NET.reddit = {
    name: 'Reddit', ready: false, blurb: 'Text posts to a subreddit', setup: 'Name the subreddit, then sign in with Reddit and allow Vane to post.',
    tile: 'bg-orange-500/15 text-orange-300', limit: 10000, bg: '#0b1416', hint: 'The first line is the post title (up to 300 characters), the rest is the text. Each channel posts to one subreddit; read its rules first.',
    icon: { fill: true, d: 'M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z' }
  };
  NET.facebook = {
    name: 'Facebook Pages', ready: false, blurb: 'Pages you manage', setup: 'Sign in with Facebook and choose the Pages Vane may post to.',
    tile: 'bg-blue-500/15 text-blue-300', limit: 5000, bg: '#18191a', hint: 'Posts go to your Facebook Pages (not personal profiles). A picture or video is posted with your text as its caption.',
    icon: { fill: true, d: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z' }
  };
  NET.pinterest = {
    name: 'Pinterest', ready: false, blurb: 'Pins to one of your boards', setup: 'Name the board, then sign in with Pinterest and allow Vane to pin.',
    tile: 'bg-rose-500/15 text-rose-300', limit: 900, bg: '#111111', hint: 'A pin needs a picture. The first line is the pin title (up to 100 characters), the rest is the description. The first https link becomes the pin\'s destination.',
    icon: { fill: true, d: 'M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z' }
  };
  NET.instagram = {
    name: 'Instagram', ready: false, blurb: 'Photos and videos', setup: 'Sign in with Instagram and allow Vane to publish for you.',
    tile: 'bg-pink-500/15 text-pink-300', limit: 2200, bg: '#000000', hint: 'Instagram needs a JPEG picture or a video (it goes out as a Reel). There are no text-only posts.',
    icon: { fill: true, d: 'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077' }
  };
  NET.webhook = {
    name: 'Webhook', ready: true, blurb: 'Your own address', setup: 'Paste an https address that accepts a POST with JSON.',
    tile: 'bg-emerald-500/15 text-emerald-300', limit: 10000, bg: '#0d1210', hint: 'Each post is sent to your address as signed JSON. Your server answers 2xx when it has it.',
    icon: { d: 'M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.7 1.7M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7' }
  };
  // Vane: the author's own public profile (vaneapp.dev/@handle). It is made for you when you switch your profile on, so it has no card in the connect dialog
  // (it is not in NET_ORDER) and no setup; it is listed first among your channels. Nothing leaves Vane: the post simply appears on your page.
  NET.vane = {
    name: 'Vane', ready: false, blurb: 'Your public profile', setup: '',
    tile: 'bg-white/10 text-white', limit: 1000, bg: '#0a0a0b', hint: 'A post on your Vane profile: text and one picture. It shows on your public page and other people can like it.',
    icon: { fill: true, vb: '0 0 857 823', d: 'M288.5 584.9C283.7 583.6 280.9 579.9 269.2 559.5C258.8 541.2 248.5 523.6 205.5 449.5C194.7 430.8 167.1 382.9 144.3 343C121.5 303.1 96.6 260.1 89 247.5C69.4 214.6 69.4 214.6 73 211C75 209 76.3 209 130.5 209C191.7 209 190.6 208.9 195.2 215.1C196.6 217 200.5 223.7 204 230C207.5 236.3 222.7 263.6 237.8 290.5C252.9 317.4 274.2 355.5 285 375C316.9 432.4 324 444.7 325.6 446C329.2 449.1 323.8 457.6 427.2 285.5C465.7 221.5 468.7 217.3 479 212.2L484.5 209.5 L518.2 209.2C539.5 209 553.3 209.3 555.7 209.9C564.4 212.3 573.6 220.8 574.7 227.4C575.2 230.8 567.7 244.3 535.5 297.5C517.2 327.8 406.3 515.1 383.1 555C371.5 574.8 365.2 582 357 584.4C351 586.2 294.3 586.6 288.5 584.9ZM413 584.3C408.5 582 406.3 577.6 407.7 573.9C408.3 572.4 420.8 551 435.5 526.3C450.3 501.7 471.3 466.4 482.3 448C550.1 334.4 586.8 274 589.8 270.8C599.8 260.2 615.6 260.7 625.1 271.8C627 274 643.1 304.1 660.9 338.7C696.3 407.3 722.4 457.3 736 483C769.2 545.7 785.1 577.4 784.8 580.3C784.2 586 784.3 586 730.8 585.8C683.9 585.5 682 585.4 679.5 583.5C677.7 582.2 665.1 559.3 642 515.5C622.8 479.2 605 445.6 602.5 440.8C596 428.5 596.5 428.3 584.6 448.5C543.2 518.5 510.1 573 506.7 576.7C498.4 585.7 499.8 585.5 455.5 585.8C419.8 586 416.2 585.9 413 584.3Z' }
  };
  var NET_ORDER = ['telegram', 'linkedin', 'threads', 'instagram', 'facebook', 'reddit', 'pinterest', 'bluesky', 'mastodon', 'discord', 'slack', 'devto', 'hashnode', 'webhook'];
  // channels of a network this dashboard has no entry for (for example "x") get the generic link icon
  var NET_ALL = ['vane'].concat(NET_ORDER);   // the order channels are listed in: your own profile first
  var NET_OTHER = { tile: 'bg-white/[0.08] text-white/70', icon: { d: 'M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.7 1.7M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7' } };

  function netIcon(key, cls) {
    var ic = (NET[key] || NET_OTHER).icon;
    return '<svg class="' + cls + '" viewBox="' + (ic.vb || '0 0 24 24') + '" aria-hidden="true" ' +
      (ic.fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"') +
      '><path d="' + ic.d + '"/></svg>';
  }
  function netTile(key) { return (NET[key] || NET_OTHER).tile; }
  function netName(key) { return NET[key] ? NET[key].name : key.charAt(0).toUpperCase() + key.slice(1); }

  // channels split by network: known networks in NET_ORDER first, anything else after them
  function groupChannels(list) {
    var map = {}, keys = [];
    list.forEach(function (c) { (map[c.platform] = map[c.platform] || []).push(c); });
    NET_ALL.forEach(function (k) { if (map[k]) keys.push(k); });
    Object.keys(map).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    return keys.map(function (k) { return { net: k, items: map[k] }; });
  }
  function groupHead(g) {
    return '<div class="net-group-label">' + netIcon(g.net, 'h-3.5 w-3.5') + '<span>' + esc(netName(g.net)) + '</span><span class="net-count">' + g.items.length + '</span></div>';
  }

  // ───────────────────────── time helpers ─────────────────────────
  var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
  var fmtWhen = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  var fmtHM = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  var fmtMon = new Intl.DateTimeFormat(undefined, { month: 'short' });
  var fmtLong = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  function toLocalInput(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function dur(ms) {
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 1) return '<1m';
    if (m < 60) return m + 'm';
    var h = Math.floor(m / 60);
    if (h < 24) return h + 'h ' + pad(m % 60) + 'm';
    var d = Math.floor(h / 24);
    return d + 'd ' + (h % 24) + 'h';
  }
  function rel(ts) {
    var diff = ts * 1000 - Date.now();
    return diff >= 0 ? 'in ' + dur(diff) : (Math.abs(diff) < 60000 ? 'just now' : dur(-diff) + ' ago');
  }

  // The network's own "Allow" page sends the browser back to /app?connect=<network>&status=…: say what happened, then tidy the address bar.
  function connectMessage(net, status) {
    var name = (NET[net] && NET[net].name) || 'The account';
    var again = 'Start again.';
    var table = {
      ok: ['ok', name + ' connected.'],
      reconnected: ['ok', name + ' reconnected. Your scheduled posts will go out as planned.'],
      denied: ['err', name + ' was not connected: access was not allowed.'],
      noperm: ['err', name + ' was not connected: Vane needs the permission to post. Connect again and keep it ticked.'],
      expired: ['err', 'That sign-in took too long or was already used. ' + again],
      duplicate: ['err', 'This ' + name + ' account is already connected.'],
      migrate: ['err', name + ' is not enabled on this server yet. The database needs one update.'],
      noboard: ['err', 'That board was not found on your Pinterest account. Check the name (it is not case sensitive) and connect again.'],
      nopages: ['err', 'No Facebook Pages were found. Vane can only post to Pages you manage: create or get access to one, then connect again.'],
      limit: ['err', 'Your plan has no room for another channel. Upgrade to connect more.'],
      off: ['err', name + ' is switched off right now. Try again later.'],
      failed: ['err', 'Could not finish connecting ' + name + '. Try again.']
    };
    return table[status] || table.failed;
  }
  function reportConnectReturn() {
    var q = new URLSearchParams(location.search), net = q.get('connect');
    if (['mastodon', 'linkedin', 'threads', 'reddit', 'facebook', 'pinterest', 'instagram'].indexOf(net) < 0) return;
    var res = connectMessage(net, q.get('status'));
    Vane.toast(res[0], res[1]);
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* address bar left as it is */ }
  }

  // ───────────────────────── Beta plan ─────────────────────────
  var fmtBetaEnd = function (ts) { return new Date(ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }); };
  function renderBetaBanner() {
    var b = S.beta, el = $('betaBanner');
    if (!el || (!b && !S.earlyBird)) return;
    el.textContent = (b ? 'You are on the Beta plan: Vane is free for you while it is in Beta. ' +
      (b.endsAt ? 'It runs until ' + fmtBetaEnd(b.endsAt) + ' (' + b.daysLeft + (b.daysLeft === 1 ? ' day' : ' days') + ' left). ' : 'It has no end date. ') : '') +
      (S.earlyBird ? (b ? 'And ' : 'You ') + 'keep the Early Bird price for life: ' + S.earlyBird + '% off every plan when you upgrade.' : '');
    el.hidden = false;
  }

  // ───────────────────────── Guest ─────────────────────────
  function renderGuestBanner() {
    var g = S.guest, el = $('guestBanner');
    if (!g || !el) return;
    $('guestText').textContent = g.lapsed
      ? 'Your guest time is over. Create an account (free) to keep your channels and posts; guest data is deleted two weeks after it ends.'
      : 'You are trying Vane as a guest' + (g.daysLeft ? ': ' + g.daysLeft + (g.daysLeft === 1 ? ' day' : ' days') + ' left, ' : ', ') + 'with a few posts and channels. Create an account (free) to keep everything you make and unlock the rest.';
    el.hidden = false;
  }

  // ───────────────────────── boot ─────────────────────────
  async function boot() {
    var me = await Vane.api('GET', '/api/auth/me'); // 401 → /login
    if (!me.ok) return;
    S.user = me.data.user;
    // the question after sign-up ("What are you interested in?") is asked once; skipping it counts as an answer
    if (me.data.interests && me.data.interests.asked === false) { Vane.go('/welcome?next=' + encodeURIComponent(location.pathname + location.search)); return; }
    var feats = me.data.features || {};
    S.uploads = !!feats.uploads;
    S.quick = !!feats.quickConnect;
    if (feats.systemBot) S.systemBot = feats.systemBot;
    NET.linkedin.ready = !!feats.linkedin;
    NET.threads.ready = !!feats.threads;
    NET.reddit.ready = !!feats.reddit;
    NET.facebook.ready = !!feats.facebook;
    NET.pinterest.ready = !!feats.pinterest;
    NET.instagram.ready = !!feats.instagram;
    // networks the admin switched off (/admin → Networks): shown as paused and cannot be connected
    (feats.pausedNetworks || []).forEach(function (k) { if (NET[k]) { NET[k].ready = false; NET[k].paused = true; } });
    // the Beta plan (/admin → Beta): the banner with the days left, and the networks it does not include
    S.beta = me.data.beta && me.data.beta.active ? me.data.beta : null;
    S.earlyBird = me.data.earlyBird || 0;   // a Beta tester's lifetime discount at checkout, in percent (0 = none)
    if (S.beta) S.beta.locked.forEach(function (key) { var k = key.indexOf('network:') === 0 ? key.slice(8) : ''; if (NET[k]) { NET[k].ready = false; NET[k].paused = true; NET[k].beta = true; } });
    renderBetaBanner();
    S.guest = me.data.guest || null;   // a guest account: the banner with the days left and a way to make it a real one
    renderGuestBanner();

    var display = S.user.name || S.user.email.split('@')[0];
    $('userEmail').textContent = S.user.email;
    $('avatar').textContent = display.charAt(0).toUpperCase();
    var h = new Date().getHours();
    $('greeting').textContent = (h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening') + ', ' + display;
    $('today').textContent = fmtLong.format(new Date());
    $('tz').textContent = 'Times are in your timezone: ' + (Intl.DateTimeFormat().resolvedOptions().timeZone || 'local');
    picker.setEnabled(S.uploads);
    $('app').classList.remove('opacity-0');

    initQuick();
    var restored = restoreDraft();
    await Promise.all([loadChannels(), loadPosts('upcoming'), loadPosts('history'), loadPosts('finished'), loadApi()]);
    setTab('upcoming');
    renderAll();
    if (restored) Vane.toast('info', 'Your unsent draft is back.');
    reportConnectReturn();
    loadShares();

    setInterval(function () { renderStats(); renderPosts(); }, 30000);
    // live posts: poll while the tab is visible, and catch up the moment it is back in front
    // (a post may have been scheduled or sent from another device in the meantime)
    setInterval(function () { if (document.visibilityState === 'visible') refreshPostsQuietly(); }, 15000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refreshPostsQuietly(); });
    window.addEventListener('focus', refreshPostsQuietly);
    window.addEventListener('online', refreshPostsQuietly);
    setInterval(function () { if (document.visibilityState === 'visible') refreshApiQuietly(); }, 30000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') refreshApiQuietly(); });
  }

  // ───────────────────────── data ─────────────────────────
  async function loadChannels() {
    var r = await Vane.api('GET', '/api/channels');
    if (!r.ok) { Vane.toast('err', r.error); return; }
    S.channels = r.data.channels;
    S.profileChannel = r.data.profileChannel || 'none';
    var ids = new Set(S.channels.map(function (c) { return c.id; }));
    S.selected.forEach(function (id) { if (!ids.has(id)) S.selected.delete(id); });
    if (!S.selectionTouched) S.channels.forEach(function (c) { if (c.isActive !== false) S.selected.add(c.id); });   // a switched-off profile channel is not offered
    document.dispatchEvent(new Event('vane:posts-changed'));
  }
  async function loadPosts(view) {
    var r = await Vane.api('GET', '/api/posts?view=' + view + '&limit=' + S.limit[view]);
    if (!r.ok) { Vane.toast('err', r.error); return; }
    S.rev++;
    S[view] = r.data.posts;
    S.total[view] = typeof r.data.total === 'number' ? r.data.total : r.data.posts.length;
  }
  // changes whenever a post appears, disappears or moves to another state / time
  function postsSig() {
    return [S.upcoming, S.history, S.finished].map(function (list) {
      return list.map(function (p) { return p.id + ':' + p.status + ':' + p.attempts + ':' + p.scheduledAt; }).join('|');
    }).join('#');
  }
  // Silent refresh of both lists: no toasts, no full re-render (the composer and preview are left alone).
  async function refreshPostsQuietly() {
    if (S.refreshing || S.submitting) return;
    S.refreshing = true;
    var rev = S.rev, before = postsSig();
    var rs = await Promise.all([Vane.api('GET', '/api/posts?view=upcoming&limit=' + S.limit.upcoming), Vane.api('GET', '/api/posts?view=history&limit=' + S.limit.history), Vane.api('GET', '/api/posts?view=finished&limit=' + S.limit.finished)]);
    S.refreshing = false;
    if (!rs[0].ok || !rs[1].ok || !rs[2].ok) return;   // offline or a server hiccup: keep what is on screen, retry next tick
    if (rev !== S.rev) return;            // the user's own action reloaded the lists meanwhile: this answer is stale
    S.rev++;
    S.upcoming = rs[0].data.posts;
    S.history = rs[1].data.posts;
    S.finished = rs[2].data.posts;
    var totalBefore = S.total.upcoming + ':' + S.total.history;
    S.total.upcoming = typeof rs[0].data.total === 'number' ? rs[0].data.total : S.upcoming.length;
    S.total.history = typeof rs[1].data.total === 'number' ? rs[1].data.total : S.history.length;
    if (before !== postsSig() || totalBefore !== S.total.upcoming + ':' + S.total.history) { renderStats(); renderPosts(); }
  }

  // ───────────────────────── render: everything ─────────────────────────
  function renderAll() { renderStats(); renderChannels(); renderChips(); renderPreview(); renderPosts(); renderApi(); renderApiQuick(); validate(); }

  // ───────────────────────── stats ─────────────────────────
  function groupPosts(list) {
    var order = [], map = {};
    list.forEach(function (p) {
      if (!map[p.groupId]) { map[p.groupId] = []; order.push(p.groupId); }
      map[p.groupId].push(p);
    });
    return order.map(function (id) { return map[id]; });
  }
  function renderStats() {
    $('statChannels').textContent = S.channels.length;
    var groups = groupPosts(S.upcoming);
    $('statQueued').textContent = groups.length;
    var next = S.upcoming.filter(function (p) { return p.status === 'scheduled'; })[0];
    if (next) {
      var diff = next.scheduledAt * 1000 - Date.now();
      $('statNext').textContent = diff > 0 ? dur(diff) : 'now';
      $('statNextSub').textContent = fmtWhen.format(new Date(next.scheduledAt * 1000));
    } else {
      $('statNext').textContent = '—';
      $('statNextSub').textContent = 'Until your next post';
    }
    // everything below is derived from the same two lists: hashtag memory and the Insights card
    if (tags) tags.setPosts(S.history.concat(S.upcoming));
    var ins = Vane.renderInsights($('insights'), S.finished, S.upcoming, {
      limit: 200,                                   // the server returns at most 200 posts per list
      netIcon: netIcon,
      onTag: function (t) { tags.insert(t); }
    });
    Vane.renderLiveCard($('liveCard'), S.finished, { limit: 200 });
    var pill = $('streakPill');
    pill.textContent = '🔥 ' + ins.streak + ' days in a row';
    pill.classList.toggle('hidden', ins.streak < 2);
    syncUsual(ins.hour);
    renderWeek();
  }

  // ───────────────────────── channels ─────────────────────────
  function renderChannels() {
    var box = $('channels');
    if (!S.channels.length) {
      box.innerHTML =
        '<div class="rounded-2xl border border-dashed border-white/10 px-5 py-8 text-center sm:col-span-2">' +
          '<div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ' + netTile('other') + '">' + netIcon('other', 'h-5 w-5') + '</div>' +
          '<p class="mt-4 text-sm font-medium">No channels yet</p>' +
          '<p class="mx-auto mt-1 max-w-[16rem] text-xs leading-relaxed text-white/45">Connect a social network to start scheduling posts.</p>' +
          '<button type="button" data-act="connect" class="btn btn-white btn-sm mt-5">Connect a channel</button>' +
        '</div>';
      return;
    }
    box.innerHTML = groupChannels(S.channels).map(function (g, i) {
      return '<div class="min-w-0">' + groupHead(g) + '<div class="grid gap-2.5">' + g.items.map(function (c) {
        var armed = !!S.armed['del:' + c.id];
        var exp = expiryNote(c);
        return '<div class="flex w-full min-w-0 items-center gap-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/5">' +
          '<div class="net-tile ' + netTile(c.platform) + '">' + netIcon(c.platform, 'h-5 w-5') + '</div>' +
          '<div class="min-w-0 flex-1">' +
            '<div class="truncate text-sm font-medium">' + esc(c.name) + '</div>' +
            (exp
              ? '<div class="mt-0.5 text-xs ' + exp.cls + '">' + exp.text + '</div>'
              : c.platform === 'vane'
                ? '<div class="mt-0.5 text-xs ' + (c.isActive === false ? 'text-amber-300/90' : 'text-white/40') + '">' + (c.isActive === false ? 'Your public page is off' : 'Your public profile') + '</div>'
                : '<div class="mt-0.5 text-xs text-white/40">Added ' + esc(new Date(c.createdAt * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })) + '</div>') +
          '</div>' +
          (c.platform === 'vane' ? '<a href="/profile" class="btn btn-ghost btn-sm shrink-0">Profile</a>' : '') +
          (exp ? '<button type="button" data-act="reconnect" data-net="' + esc(c.platform) + '" class="btn btn-ghost btn-sm shrink-0">Reconnect</button>' : '') +
          (c.platform === 'telegram' ? '<button type="button" data-act="test" data-id="' + esc(c.id) + '" class="btn btn-ghost btn-sm shrink-0">Send test</button>' : '') +
          (c.platform === 'vane' ? '' : armed
            ? '<button type="button" data-act="del" data-id="' + esc(c.id) + '" class="btn btn-danger btn-sm shrink-0">Remove?</button>'
            : '<button type="button" data-act="del" data-id="' + esc(c.id) + '" class="icon-btn shrink-0" aria-label="Remove ' + esc(c.name) + '">' + ICON.trash + '</button>') +
        '</div>';
      }).join('') + '</div></div>';
    }).join('');
  }

  // LinkedIn and Threads sign-ins expire: from a week before, the card says so and offers Reconnect (which renews it in place)
  function expiryNote(c) {
    if (!c.expiresAt) return null;
    var days = Math.ceil((c.expiresAt * 1000 - Date.now()) / 86400000);
    if (days <= 0) return { text: 'Sign-in expired. Reconnect to keep posting', cls: 'text-red-300/90' };
    if (days <= 7) return { text: 'Sign-in expires in ' + days + (days === 1 ? ' day' : ' days'), cls: 'text-amber-300/90' };
    return null;
  }

  function arm(key, ms) {
    clearTimeout(S.armed[key]);
    S.armed[key] = setTimeout(function () { delete S.armed[key]; renderChannels(); renderPosts(); renderApiKeys(); }, ms || 3200);
  }
  function disarm(key) { clearTimeout(S.armed[key]); delete S.armed[key]; }

  window.Vane = window.Vane || {};
  Vane.openConnect = openConnect;
  Vane.reloadChannels = loadChannels;

  $('channels').addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act'), id = btn.getAttribute('data-id');

    if (act === 'connect') return openConnect();
    if (act === 'reconnect') return openConnect(btn.getAttribute('data-net'));

    if (act === 'test') {
      btn.disabled = true; var old = btn.textContent; btn.innerHTML = '<span class="spinner"></span>';
      var r = await Vane.api('POST', '/api/channels/' + encodeURIComponent(id) + '/test', {});
      btn.disabled = false; btn.textContent = old;
      if (r.ok) Vane.toast('ok', 'Test message sent. Check your channel.');
      else Vane.toast('err', r.error);
      return;
    }

    if (act === 'del') {
      var key = 'del:' + id;
      if (!S.armed[key]) { arm(key); renderChannels(); return; }
      disarm(key);
      btn.disabled = true;
      var d = await Vane.api('DELETE', '/api/channels/' + encodeURIComponent(id));
      if (!d.ok) { Vane.toast('err', d.error); renderChannels(); return; }
      var n = d.data.deletedScheduledPosts || 0;
      Vane.toast('ok', n ? 'Channel removed. ' + n + ' scheduled post' + (n > 1 ? 's were' : ' was') + ' cancelled.' : 'Channel removed.');
      S.selected.delete(id);
      await Promise.all([loadChannels(), loadPosts('upcoming'), loadPosts('history'), loadPosts('finished')]);
      renderAll();
    }
  });

  // ───────────────────────── connect dialog ─────────────────────────
  var dlg = $('connectDialog');
  var POLL_MS = window.__VANE_POLL_MS || 3000;

  /** Copies text; falls back to a hidden textarea where the Clipboard API is unavailable. */
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
    } catch (e) { /* fall through */ }
    try {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      var done = document.execCommand && document.execCommand('copy');
      ta.remove();
      return !!done;
    } catch (e) { return false; }
  }
  function copyWithToast(text, label) {
    copyText(text).then(function (ok) { Vane.toast(ok ? 'ok' : 'info', ok ? label + ' copied.' : 'Select the text and press Ctrl+C to copy it.'); });
  }

  function showErr(box, form, msg) {
    box.textContent = msg; box.classList.remove('hidden');
    if (form) { form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake'); }
  }
  function hideErr(box) { box.classList.add('hidden'); box.textContent = ''; }

  // ---- tabs
  function setConnTab(tab) {
    var quick = tab === 'quick';
    S.connTab = tab;
    $('connSeg').style.transform = quick ? 'translateX(0)' : 'translateX(100%)';
    $('tabQuick').setAttribute('aria-selected', String(quick));
    $('tabCustom').setAttribute('aria-selected', String(!quick));
    $('panelQuick').classList.toggle('hidden', !quick);
    $('panelCustom').classList.toggle('hidden', quick);
    $('connNote').textContent = quick
      ? 'Vane publishes through its own bot, so none of your credentials are stored.'
      : 'The bot token is encrypted (AES-256) before it is stored and is never shown again.';
    if (quick) qResume(); else qPause();
  }
  $('tabQuick').addEventListener('click', function () { setConnTab('quick'); });
  $('tabCustom').addEventListener('click', function () { setConnTab('custom'); });
  $('qOffSwitch').addEventListener('click', function () { setConnTab('custom'); });

  // ---- Quick Connect:  link the Telegram account (Start in the bot) → add the bot to a channel → press Connect
  // The server does the proving (see functions/api/lib/tglink.ts); this panel only polls /api/channels/quick/detected.
  var Q_IDLE_MS = 10 * 60 * 1000;     // stop polling after ten quiet minutes; "Check again" starts it once more
  var Q = qBlank();
  function qBlank() { return { linked: false, account: '', linkedAt: 0, relinkFrom: 0, url: '', urlExp: 0, linkRetryAt: 0, linking: false, addUrl: '', channels: [], timer: null, polling: false, until: 0, paused: false, busy: '', failed: 0, pollErr: false }; }

  function qStop() { clearInterval(Q.timer); Q.timer = null; }
  function qPause() { qStop(); }
  function qStart() { qStop(); Q.paused = false; Q.until = Date.now() + Q_IDLE_MS; Q.timer = setInterval(qPoll, POLL_MS); qRender(); qPoll(); }
  function qResume() { if (S.quick) qStart(); }

  function qRender() {
    var linked = Q.linked;
    $('qLinkTodo').classList.toggle('hidden', linked);
    $('qLinked').classList.toggle('hidden', !linked);
    $('qAccount').textContent = Q.account ? '@' + Q.account : 'your Telegram account';
    var open = $('qOpen'), ready = !!Q.url && !linked;
    if (ready) open.setAttribute('href', Q.url); else open.setAttribute('href', '#');
    open.classList.toggle('pointer-events-none', !ready); open.classList.toggle('opacity-50', !ready);
    open.setAttribute('aria-disabled', String(!ready));
    ['qS2', 'qS3'].forEach(function (id) { $(id).classList.toggle('opacity-40', !linked); });
    var add = $('qAdd'), canAdd = linked && !!Q.addUrl;
    add.setAttribute('href', canAdd ? Q.addUrl : '#');
    add.classList.toggle('pointer-events-none', !canAdd); add.classList.toggle('opacity-50', !canAdd);
    add.setAttribute('aria-disabled', String(!canAdd));

    var list = linked ? Q.channels : [];
    $('qList').innerHTML = list.map(function (c) {
      return '<div class="flex items-center gap-3 rounded-2xl bg-black/35 p-3 ring-1 ring-white/10">' +
        '<div class="min-w-0 flex-1"><p class="truncate font-medium text-white">' + esc(c.title) + '</p><p class="text-xs text-white/40">' + (c.type === 'channel' ? 'Channel' : 'Group') + '</p></div>' +
        '<button type="button" class="btn btn-white btn-sm shrink-0" data-vid="' + esc(c.verificationId) + '"' + (Q.busy ? ' disabled' : '') + '>' + (Q.busy === c.verificationId ? 'Connecting…' : 'Connect') + '</button></div>';
    }).join('');
    var waiting = linked && !list.length && !Q.paused;
    $('qEmpty').classList.toggle('hidden', !waiting); $('qEmpty').classList.toggle('flex', waiting);
    $('qPaused').classList.toggle('hidden', !(Q.paused && linked)); $('qPaused').classList.toggle('flex', Q.paused && linked);
  }

  /** The t.me link of step 1 holds a one-time code (15 minutes): fetch it once, and a new one only when it is about to run out. */
  async function qEnsureLink(force) {
    var now = Math.floor(Date.now() / 1000);
    if (Q.linking || Date.now() < Q.linkRetryAt || (!force && Q.url && Q.urlExp - now > 90)) return;
    Q.linking = true;
    var r = await Vane.api('POST', '/api/channels/quick/link', {});
    Q.linking = false;
    if (!r.ok) { Q.linkRetryAt = Date.now() + 60000; showErr($('qErr'), null, r.error); return; }
    hideErr($('qErr'));
    Q.url = r.data.url; Q.urlExp = r.data.expiresAt; qRender();
  }

  async function qPoll() {
    if (Q.polling || !S.quick) return;
    if (Date.now() > Q.until) { qStop(); Q.paused = true; qRender(); return; }
    Q.polling = true;
    var r = await Vane.api('GET', '/api/channels/quick/detected');
    Q.polling = false;
    if (!r.ok) {
      // 503: not available here, stop asking; anything else: the next poll tries again. Either way the person who waits is told why nothing happens,
      // and the step 1 link is still fetched (it does not depend on this answer), so "Open Telegram" never stays grey with no explanation
      if (r.status === 503) qStop();
      if (r.status === 503 || ++Q.failed >= 2) { Q.pollErr = true; showErr($('qErr'), null, r.error); }
      if (!Q.linked) qEnsureLink(false);
      return;
    }
    Q.failed = 0;
    if (Q.pollErr) { Q.pollErr = false; hideErr($('qErr')); }
    var d = r.data, was = Q.linked, had = Q.channels.length;
    // after "Use a different account" the old link still exists until the new Start arrives: only a newer link counts
    var fresh = !Q.relinkFrom || (d.account && d.account.linkedAt > Q.relinkFrom);
    Q.linked = !!d.linked && !!fresh;
    if (Q.linked) Q.relinkFrom = 0;
    Q.account = Q.linked && d.account ? (d.account.username || '') : '';
    Q.linkedAt = d.account ? d.account.linkedAt : 0;
    Q.addUrl = d.addUrl || '';
    Q.channels = Q.linked ? (d.channels || []) : [];
    if (d.bot) { S.systemBot = d.bot; $('qBot').textContent = d.bot; }
    qRender();
    if (!Q.linked) qEnsureLink(false);
    if (Q.linked && !was) Vane.toast('ok', 'Telegram linked. Now add the bot to your channel.');
    else if (Q.channels.length > had) Vane.toast('ok', 'Channel found. Press Connect.');
  }

  function qReset() { qStop(); Q = qBlank(); hideErr($('qErr')); qRender(); }

  $('qRelink').addEventListener('click', function () {
    Q.relinkFrom = Q.linkedAt || Math.floor(Date.now() / 1000);
    Q.linked = false; Q.account = ''; Q.channels = []; Q.url = '';
    qRender(); qEnsureLink(true);
  });
  $('qAgain').addEventListener('click', qStart);
  $('qOpen').addEventListener('click', function (e) {
    if (!Q.url) { e.preventDefault(); return; }
    // the code may have run out while the panel stood open: get a new one first
    if (Q.urlExp - Math.floor(Date.now() / 1000) < 20) { e.preventDefault(); qEnsureLink(true).then(function () { if (Q.url) window.open(Q.url, '_blank', 'noopener'); }); }
  });
  $('qAdd').addEventListener('click', function (e) { if (!Q.linked || !Q.addUrl) e.preventDefault(); });

  $('qList').addEventListener('click', async function (e) {
    var btn = e.target.closest('button[data-vid]');
    if (!btn || Q.busy) return;
    var vid = btn.getAttribute('data-vid');
    var ch = Q.channels.filter(function (c) { return c.verificationId === vid; })[0];
    hideErr($('qErr'));
    Q.busy = vid; qRender();
    var r = await Vane.api('POST', '/api/channels/add', { platform: 'telegram', method: 'quick', name: ((ch && ch.title) || 'My Telegram channel').slice(0, 80), credentials: { verificationId: vid } });
    Q.busy = '';
    if (!r.ok) {
      if (r.status === 404 || r.status === 410) Q.channels = Q.channels.filter(function (c) { return c.verificationId !== vid; });
      qRender();
      return showErr($('qErr'), null, r.error);
    }
    var title = r.data.telegram && r.data.telegram.chatTitle;
    closeConnect();
    Vane.toast('ok', 'Connected' + (title ? ' to ' + title : '') + '. Press “Send test” next to the channel to see a test message there.');
    S.selected.add(r.data.channel.id);
    await loadChannels();
    renderAll();
  });

  // ---- Custom bot (the original flow)
  $('cTokenToggle').addEventListener('click', function () {
    var show = $('cToken').type === 'password';
    $('cToken').type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });
  $('connectForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = $('cSubmit');
    hideErr($('cErr'));

    var name = $('cName').value.trim() || 'My Telegram channel';
    var token = $('cToken').value.trim();
    var chat = $('cChat').value.trim();
    if (!token) return showErr($('cErr'), $('connectForm'), 'Paste the bot token from @BotFather.');
    if (!chat) return showErr($('cErr'), $('connectForm'), 'Enter the channel @username or numeric id.');

    btn.disabled = true; $('cSpin').classList.remove('hidden'); $('cLabel').textContent = 'Checking with Telegram…';
    var r = await Vane.api('POST', '/api/channels/add', { platform: 'telegram', method: 'custom', name: name, credentials: { botToken: token, chatId: chat } });
    btn.disabled = false; $('cSpin').classList.add('hidden'); $('cLabel').textContent = 'Verify & connect';

    if (!r.ok) return showErr($('cErr'), $('connectForm'), r.error);
    var title = r.data.telegram && r.data.telegram.chatTitle;
    closeConnect();
    Vane.toast('ok', 'Connected' + (title ? ' to ' + title : '') + '. Press “Send test” next to the channel to see a test message there.');
    S.selected.add(r.data.channel.id);
    await loadChannels();
    renderAll();
  });

  // ---- Bluesky: handle + app password
  $('bPassToggle').addEventListener('click', function () {
    var show = $('bPass').type === 'password';
    $('bPass').type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });
  $('bForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = $('bSubmit');
    hideErr($('bErr'));

    var handle = $('bHandle').value.trim().replace(/^@/, '');
    var pass = $('bPass').value.trim();
    var name = $('bName').value.trim() || handle;
    if (!handle) return showErr($('bErr'), $('bForm'), 'Enter your Bluesky handle, like alice.bsky.social.');
    if (!pass) return showErr($('bErr'), $('bForm'), 'Paste the app password you created in Bluesky.');

    btn.disabled = true; $('bSpin').classList.remove('hidden'); $('bLabel').textContent = 'Checking with Bluesky…';
    var r = await Vane.api('POST', '/api/channels/add', { platform: 'bluesky', name: name, credentials: { identifier: handle, appPassword: pass } });
    btn.disabled = false; $('bSpin').classList.add('hidden'); $('bLabel').textContent = 'Verify & connect';

    if (!r.ok) return showErr($('bErr'), $('bForm'), r.error);
    closeConnect();
    Vane.toast('ok', 'Connected to ' + (r.data.bluesky && r.data.bluesky.handle ? '@' + r.data.bluesky.handle : 'Bluesky') + '.');
    S.selected.add(r.data.channel.id);
    await loadChannels();
    renderAll();
  });

  // ---- Discord: a webhook link; Dev.to: an API key (both are pasted, then checked on the server)
  $('dvKeyToggle').addEventListener('click', function () {
    var show = $('dvKey').type === 'password';
    $('dvKey').type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });
  function bindPasted(p, platform, what, field, fieldLabel, doneMsg) {
    $(p + 'Form').addEventListener('submit', async function (e) {
      e.preventDefault();
      hideErr($(p + 'Err'));
      var value = $(p + (platform === 'discord' || platform === 'slack' ? 'Url' : 'Key')).value.trim();
      var name = $(p + 'Name').value.trim() || what;
      if (!value) return showErr($(p + 'Err'), $(p + 'Form'), fieldLabel);
      var creds = {}; creds[field] = value;
      if (platform === 'hashnode' && $('hnBlog').value.trim()) creds.blog = $('hnBlog').value.trim();
      $(p + 'Submit').disabled = true; $(p + 'Spin').classList.remove('hidden'); $(p + 'Label').textContent = 'Checking with ' + what + '…';
      var r = await Vane.api('POST', '/api/channels/add', { platform: platform, name: name, credentials: creds });
      $(p + 'Submit').disabled = false; $(p + 'Spin').classList.add('hidden'); $(p + 'Label').textContent = 'Verify & connect';
      if (!r.ok) return showErr($(p + 'Err'), $(p + 'Form'), r.error);
      closeConnect();
      Vane.toast('ok', doneMsg(r.data));
      S.selected.add(r.data.channel.id);
      await loadChannels();
      renderAll();
    });
  }
  bindPasted('dc', 'discord', 'Discord', 'webhookUrl', 'Paste the webhook link you copied in Discord.', function () { return 'Connected to Discord.'; });
  bindPasted('sk', 'slack', 'Slack', 'webhookUrl', 'Paste the webhook link you copied in Slack.', function () { return 'Connected to Slack.'; });
  bindPasted('hn', 'hashnode', 'Hashnode', 'apiKey', 'Paste the token you created on Hashnode.', function (d) { return 'Connected to Hashnode' + (d.hashnode && d.hashnode.blog ? ' (' + d.hashnode.blog + ')' : '') + '.'; });
  $('hnKeyToggle').addEventListener('click', function () {
    var show = $('hnKey').type === 'password';
    $('hnKey').type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
  });
  bindPasted('dv', 'devto', 'Dev.to', 'apiKey', 'Paste the API key you created on Dev.to.', function (d) { return 'Connected to Dev.to' + (d.devto && d.devto.username ? ' as @' + d.devto.username : '') + '.'; });

  // ---- Webhook: the person's own https address; Vane sends a test call, then shows the signing secret once
  $('whForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    hideErr($('whErr'));
    var url = $('whUrl').value.trim();
    var name = $('whName').value.trim() || 'Webhook';
    if (!url) return showErr($('whErr'), $('whForm'), 'Paste the https address that should receive your posts.');
    $('whSubmit').disabled = true; $('whSpin').classList.remove('hidden'); $('whLabel').textContent = 'Sending a test call…';
    var r = await Vane.api('POST', '/api/channels/add', { platform: 'webhook', name: name, credentials: { url: url } });
    $('whSubmit').disabled = false; $('whSpin').classList.add('hidden'); $('whLabel').textContent = 'Verify & connect';
    if (!r.ok) return showErr($('whErr'), $('whForm'), r.error);
    S.selected.add(r.data.channel.id);
    $('whSecret').value = r.data.webhook && r.data.webhook.secret ? r.data.webhook.secret : '';
    $('whSetup').classList.add('hidden'); $('whDone').classList.remove('hidden');
    $('whSecret').focus(); $('whSecret').select();
    await loadChannels();
    renderAll();
  });
  $('whCopy').addEventListener('click', async function () {
    try { await navigator.clipboard.writeText($('whSecret').value); Vane.toast('ok', 'Secret copied.'); } catch (err) { $('whSecret').select(); Vane.toast('err', 'Could not copy. Press Ctrl+C.'); }
  });
  $('whFinish').addEventListener('click', closeConnect);

  // ---- Mastodon: the server address, then the server's own "Authorize" page
  $('mForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var btn = $('mSubmit');
    hideErr($('mErr'));

    var instance = $('mInstance').value.trim();
    if (!instance) return showErr($('mErr'), $('mForm'), 'Enter the address of your Mastodon server, like mastodon.social.');

    btn.disabled = true; $('mSpin').classList.remove('hidden'); $('mLabel').textContent = 'Contacting your server…';
    var r = await Vane.api('POST', '/api/channels/mastodon/start', { instance: instance, name: $('mName').value.trim() });
    if (!r.ok) {
      btn.disabled = false; $('mSpin').classList.add('hidden'); $('mLabel').textContent = 'Continue';
      return showErr($('mErr'), $('mForm'), r.error);
    }
    $('mLabel').textContent = 'Opening ' + r.data.instance + '…';
    Vane.go(r.data.authorizeUrl);
  });

  // ---- LinkedIn and Threads: one button, then the network's own "Allow" page (the server builds the address)
  function bindSignIn(net, p) {
    $(p + 'Form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var btn = $(p + 'Submit');
      hideErr($(p + 'Err'));
      btn.disabled = true; $(p + 'Spin').classList.remove('hidden'); $(p + 'Label').textContent = 'Opening ' + NET[net].name + '…';
      var payload = { name: $(p + 'Name').value.trim() };
      if (net === 'reddit') payload.subreddit = $('rdSub').value.trim();
      if (net === 'pinterest') payload.board = $('pnBoard').value.trim();
      var r = await Vane.api('POST', '/api/channels/' + net + '/start', payload);
      if (!r.ok) {
        btn.disabled = false; $(p + 'Spin').classList.add('hidden'); $(p + 'Label').textContent = 'Continue with ' + NET[net].name;
        return showErr($(p + 'Err'), $(p + 'Form'), r.error);
      }
      Vane.go(r.data.authorizeUrl);
    });
    $(p + 'Cancel').addEventListener('click', closeConnect);
  }
  bindSignIn('linkedin', 'li');
  bindSignIn('threads', 'th');
  bindSignIn('reddit', 'rd');
  bindSignIn('facebook', 'fb');
  bindSignIn('pinterest', 'pn');
  bindSignIn('instagram', 'ig');

  // ---- steps: pick a network, then set it up (each network's setup is the block with its data-step)
  function renderNetGrid() {
    $('netGrid').innerHTML = NET_ORDER.map(function (k) {
      var n = NET[k];
      return '<button type="button" class="net-card" data-net="' + k + '"' + (n.ready ? '' : ' disabled') + '>' +
        '<span class="net-tile ' + n.tile + '">' + netIcon(k, 'h-5 w-5') + '</span>' +
        '<span class="min-w-0 flex-1"><span class="block text-sm font-semibold">' + esc(n.name) + '</span><span class="block truncate text-xs text-white/45">' + esc(n.ready ? n.blurb : n.beta ? 'Not included in the Beta plan' : n.paused ? 'Switched off for now' : 'Not open yet') + '</span></span>' +
        (n.ready ? '' : '<span class="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/50">' + (n.beta ? 'Not in Beta' : n.paused ? 'Paused' : 'Soon') + '</span>') +
      '</button>';
    }).join('');
  }
  function showStep(step) {
    var n = NET[step];
    Array.prototype.forEach.call(dlg.querySelectorAll('[data-step]'), function (el) {
      el.classList.toggle('hidden', el.getAttribute('data-step') !== step);
    });
    $('connectBack').classList.toggle('hidden', !n);
    $('connIcon').className = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ' + netTile(step);
    $('connIcon').innerHTML = netIcon(step, 'h-5 w-5');
    $('connectTitle').textContent = n ? 'Connect ' + n.name : 'Connect a channel';
    $('connectSub').textContent = n ? n.setup : 'Choose a social network.';
    if (step === 'telegram') setConnTab(S.connTab); else qPause();
  }
  function openStep(step) {
    showStep(step);
    setTimeout(function () {
      var first = step === 'telegram' ? ($('panelQuick').classList.contains('hidden') ? $('cName') : $('qOpen')) : step === 'bluesky' ? $('bHandle') : step === 'mastodon' ? $('mInstance') : step === 'discord' ? $('dcUrl') : step === 'slack' ? $('skUrl') : step === 'hashnode' ? $('hnKey') : step === 'devto' ? $('dvKey') : step === 'webhook' ? $('whUrl') : step === 'linkedin' ? $('liName') : step === 'threads' ? $('thName') : step === 'reddit' ? $('rdSub') : step === 'pinterest' ? $('pnBoard') : step === 'facebook' ? $('fbName') : dlg.querySelector('.net-card:not(:disabled)');
      if (first) first.focus();
    }, 60);
  }
  $('netGrid').addEventListener('click', function (e) {
    var b = e.target.closest('[data-net]');
    if (b && !b.disabled) openStep(b.getAttribute('data-net'));
  });
  $('connectBack').addEventListener('click', function () { openStep('pick'); });

  // ---- open / close
  function openConnect(net) {
    $('connectForm').reset(); hideErr($('cErr'));
    $('cToken').type = 'password'; $('cTokenToggle').textContent = 'Show';
    $('mForm').reset(); hideErr($('mErr')); $('mSubmit').disabled = false; $('mSpin').classList.add('hidden'); $('mLabel').textContent = 'Continue';
    $('dcForm').reset(); hideErr($('dcErr')); $('dcSubmit').disabled = false; $('dcSpin').classList.add('hidden'); $('dcLabel').textContent = 'Verify & connect';
    $('skForm').reset(); hideErr($('skErr')); $('skSubmit').disabled = false; $('skSpin').classList.add('hidden'); $('skLabel').textContent = 'Verify & connect';
    $('hnForm').reset(); hideErr($('hnErr')); $('hnKey').type = 'password'; $('hnKeyToggle').textContent = 'Show'; $('hnSubmit').disabled = false; $('hnSpin').classList.add('hidden'); $('hnLabel').textContent = 'Verify & connect';
    $('dvForm').reset(); hideErr($('dvErr')); $('dvKey').type = 'password'; $('dvKeyToggle').textContent = 'Show'; $('dvSubmit').disabled = false; $('dvSpin').classList.add('hidden'); $('dvLabel').textContent = 'Verify & connect';
    $('whForm').reset(); hideErr($('whErr')); $('whSubmit').disabled = false; $('whSpin').classList.add('hidden'); $('whLabel').textContent = 'Verify & connect'; $('whSecret').value = ''; $('whSetup').classList.remove('hidden'); $('whDone').classList.add('hidden');
    $('bForm').reset(); hideErr($('bErr')); $('bPass').type = 'password'; $('bPassToggle').textContent = 'Show';
    [['li', 'LinkedIn'], ['th', 'Threads'], ['rd', 'Reddit'], ['fb', 'Facebook'], ['pn', 'Pinterest'], ['ig', 'Instagram']].forEach(function (n) {
      $(n[0] + 'Form').reset(); hideErr($(n[0] + 'Err')); $(n[0] + 'Submit').disabled = false; $(n[0] + 'Spin').classList.add('hidden'); $(n[0] + 'Label').textContent = 'Continue with ' + n[1];
    });
    qReset();

    $('qBot').textContent = S.systemBot;
    $('qOff').classList.toggle('hidden', S.quick);
    $('qOn').classList.toggle('hidden', !S.quick);
    $('tabQuickBadge').classList.toggle('hidden', !S.quick);
    S.connTab = S.quick ? 'quick' : 'custom';
    renderNetGrid();

    if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
    openStep(NET[net] && NET[net].ready ? net : 'pick');
  }
  function closeConnect() {
    qPause();
    $('cToken').value = ''; $('bPass').value = ''; $('whSecret').value = ''; // don't leave the secrets sitting in the DOM
    if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
  }
  $('connectBtn').addEventListener('click', function () { openConnect(); });
  $('connectClose').addEventListener('click', closeConnect);
  $('cCancel').addEventListener('click', closeConnect);
  $('bCancel').addEventListener('click', closeConnect);
  $('mCancel').addEventListener('click', closeConnect);
  $('dcCancel').addEventListener('click', closeConnect);
  $('dvCancel').addEventListener('click', closeConnect);
  $('skCancel').addEventListener('click', closeConnect);
  $('hnCancel').addEventListener('click', closeConnect);
  $('whCancel').addEventListener('click', closeConnect);
  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeConnect(); });
  dlg.addEventListener('close', function () { $('cToken').value = ''; $('bPass').value = ''; qPause(); });

  // ───────────────────────── composer ─────────────────────────
  var textEl = $('text'), whenEl = $('when');

  // Why the "Vane page" option is missing, when it is: the profile is switched off, or the database update was not run yet.
  function pageHint() {
    var note = function (t) { return '<p class="mt-3 text-xs leading-relaxed text-white/50">' + t + '</p>'; };
    if (S.profileChannel === 'off') return note('Your Vane page is switched off, so it is not offered here. <a href="/profile" class="underline underline-offset-2">Turn it on in Profile</a> to post to it.');
    if (S.profileChannel === 'needs_migration') return note('Posting to your Vane page needs a one-time database update: run <span class="font-mono">npm run db:migrate:profile-posts</span>.');
    return '';
  }
  function renderChips() {
    var box = $('chipsBox');
    if (!S.channels.length) {
      box.innerHTML = '<button type="button" data-act="connect" class="chip">' + netIcon('other', 'h-3.5 w-3.5') + ' Connect a channel first</button>' + pageHint();
      return;
    }
    box.innerHTML = groupChannels(S.channels.filter(function (c) { return !(c.platform === 'vane' && c.isActive === false); })).map(function (g) {
      return '<div>' + groupHead(g) + '<div class="flex flex-wrap gap-2.5">' + g.items.map(function (c) {
        return '<button type="button" class="chip" data-id="' + esc(c.id) + '" aria-pressed="' + S.selected.has(c.id) + '">' + netIcon(c.platform, 'h-3.5 w-3.5') + '<span>' + esc(c.name) + '</span></button>';
      }).join('') + '</div></div>';
    }).join('') + pageHint();
  }
  $('chipsBox').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.getAttribute('data-act') === 'connect') return openConnect();
    var id = b.getAttribute('data-id');
    S.selectionTouched = true;
    if (S.selected.has(id)) S.selected.delete(id); else S.selected.add(id);
    b.setAttribute('aria-pressed', String(S.selected.has(id)));
    renderPreview(); validate();
  });

  // quick time chips
  var QUICK = [];
  function initQuick() {
    var now = new Date();
    var h1 = new Date(now.getTime() + 3600e3); h1.setSeconds(0, 0);
    var t9 = new Date(now); t9.setDate(t9.getDate() + 1); t9.setHours(9, 0, 0, 0);
    var t18 = new Date(now); t18.setDate(t18.getDate() + 1); t18.setHours(18, 0, 0, 0);
    QUICK = [
      { label: 'In 1 hour', value: toLocalInput(h1) },
      { label: 'Tomorrow 09:00', value: toLocalInput(t9) },
      { label: 'Tomorrow 18:00', value: toLocalInput(t18) }
    ];
    usualVal = undefined; // the "usual time" chip is rebuilt by the next stats render
    best.list = null; best.val = ''; hideBest(); // a new post: the free slots may have changed
    whenEl.value = QUICK[1].value;
    renderQuick();
  }
  function renderQuick() {
    $('quick').innerHTML = QUICK.map(function (q, i) {
      return '<button type="button" class="chip" data-i="' + i + '" aria-pressed="false">' + ICON.clock + '<span>' + esc(q.label) + '</span></button>';
    }).join('') + '<button type="button" class="chip" data-best="1" aria-pressed="false" title="The hour when your own posts got the most reactions">' + ICON.spark + '<span>Best time</span></button>';
    syncQuick();
  }
  function syncQuick() {
    var btns = $('quick').querySelectorAll('button[data-i]');
    for (var i = 0; i < btns.length; i++) btns[i].setAttribute('aria-pressed', String(QUICK[i].value === whenEl.value));
    var bb = $('quick').querySelector('button[data-best]');
    if (bb) bb.setAttribute('aria-pressed', String(Boolean(best.val) && best.val === whenEl.value));
    if (best.val && best.val !== whenEl.value) { best.val = ''; hideBest(); } // another time was picked: the note no longer applies
    renderWeek();
  }

  // A 4th chip with the hour you post at most (from Insights): the next time that hour comes round. Hidden when it equals a chip already shown.
  var usualVal;
  function syncUsual(hour) {
    var val = '', label = '';
    if (hour !== null && hour !== undefined) {
      var t = new Date(); t.setHours(hour, 0, 0, 0);
      if (t.getTime() < Date.now() + 10 * 60000) t.setDate(t.getDate() + 1);
      val = toLocalInput(t); label = 'Your usual ' + pad(hour) + ':00';
    }
    if (val && QUICK.slice(0, 3).some(function (q) { return q.value === val; })) val = '';
    if (val === usualVal) return;
    usualVal = val;
    QUICK = QUICK.slice(0, 3);
    if (val) QUICK.push({ label: label, value: val });
    renderQuick();
  }

  // "Best time": the hours when your own posts got the most reactions (the calculation behind the MCP tool vane_best_times), on the free
  // days ahead. The first press asks the server; every press after that moves to the next of the 3 suggestions. Paid plans only.
  var best = { list: null, at: 0, i: -1, personal: false, busy: false, val: '' };
  var fmtBest = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function hideBest() { var h = $('bestHint'); if (h) { h.classList.add('hidden'); h.textContent = ''; } }
  function showBest(text, link) {
    var h = $('bestHint'); if (!h) return;
    h.textContent = text + (link ? ' ' : '');
    if (link) { var a = document.createElement('a'); a.href = link.href; a.textContent = link.label; a.className = 'underline underline-offset-2 hover:text-white'; h.appendChild(a); }
    h.classList.remove('hidden');
  }
  async function pickBest() {
    if (best.busy) return;
    var fresh = best.list && best.list.length && Date.now() - best.at < 5 * 60000 && best.list.every(function (t) { return t * 1000 > Date.now() + 5 * 60000; });
    if (!fresh) {
      best.busy = true;
      var btn = $('quick').querySelector('button[data-best]');
      if (btn) { btn.disabled = true; btn.querySelector('span').textContent = 'Finding…'; }
      var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* the server falls back to the saved zone */ }
      var r = await Vane.api('GET', '/api/posts/best-times?count=3' + (tz ? '&tz=' + encodeURIComponent(tz) : ''));
      best.busy = false;
      renderQuick();
      if (!r.ok) {
        if (r.status === 402) showBest('Best time is part of the paid plans.', { href: '/pricing', label: 'See plans' });
        else showBest(r.status === 429 ? 'Too many requests. Try again in a bit.' : 'Could not work out the best time. Pick a time yourself.');
        return;
      }
      best.list = r.data.slots || []; best.personal = Boolean(r.data.personal); best.at = Date.now(); best.i = -1;
    }
    if (!best.list.length) { showBest('No free slot was found in the coming days. Pick a time yourself.'); return; }
    best.i = (best.i + 1) % best.list.length;
    var when = new Date(best.list[best.i] * 1000);
    whenEl.value = toLocalInput(when);
    best.val = whenEl.value;
    var more = best.list.length > 1 ? ' Press again for the next one (' + (best.i + 1) + '/' + best.list.length + ').' : '';
    showBest(best.personal
      ? 'Best time: ' + fmtBest.format(when) + '. From when your own posts got the most reactions.' + more
      : 'Suggested: ' + fmtBest.format(when) + '. Not enough results yet to know your best hours, so this is a sensible default (morning, midday or evening).' + more);
    syncQuick(); renderPreview(); validate();
  }

  // The next 7 days as tiles: a dot for every post already scheduled that day; a tap sets the day and keeps the time of day.
  var fmtWd = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
  var ymd = function (d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  function renderWeek() {
    var box = $('week');
    var counts = {};
    groupPosts(S.upcoming).forEach(function (g) { var k = ymd(new Date(g[0].scheduledAt * 1000)); counts[k] = (counts[k] || 0) + 1; });
    var sel = (whenEl.value || '').slice(0, 10), now = new Date(), html = '';
    for (var i = 0; i < 7; i++) {
      var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), k = ymd(d), n = counts[k] || 0, dots = '';
      for (var j = 0; j < Math.min(n, 3); j++) dots += '<i></i>';
      html += '<button type="button" class="day-tile" data-d="' + k + '" aria-pressed="' + (k === sel) + '" title="' + (n ? n + (n === 1 ? ' post' : ' posts') + ' scheduled' : 'Nothing scheduled') + '">' +
        '<span class="day-wd">' + esc(fmtWd.format(d)) + '</span><span class="pixel day-num">' + pad(d.getDate()) + '</span><span class="day-dots">' + dots + '</span></button>';
    }
    box.innerHTML = html;
  }
  $('week').addEventListener('click', function (e) {
    var b = e.target.closest('.day-tile');
    if (!b) return;
    var v = b.getAttribute('data-d') + 'T' + ((whenEl.value || '').slice(11, 16) || '09:00');
    if (new Date(v).getTime() < Date.now() + 5 * 60000) { // today, and that time has gone: the next quarter of an hour
      var n = new Date(Date.now() + 15 * 60000); n.setMinutes(Math.ceil(n.getMinutes() / 15) * 15, 0, 0); v = toLocalInput(n);
    }
    whenEl.value = v;
    syncQuick(); renderPreview(); validate();
  });
  $('quick').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.getAttribute('data-best')) return pickBest();
    whenEl.value = QUICK[Number(b.getAttribute('data-i'))].value;
    syncQuick(); renderPreview(); validate();
  });
  whenEl.addEventListener('focus', function () {
    var min = new Date(Date.now() + 60000); whenEl.min = toLocalInput(min);
  });
  whenEl.addEventListener('input', function () { syncQuick(); renderPreview(); validate(); });

  // media: the MediaPicker component owns upload, progress and preview
  var picker = Vane.createMediaPicker($('media'), {
    enabled: false,                         // enabled in boot() once the server reports R2 is bound
    dropTarget: $('composer'),
    onChange: function () { renderPreview(); validate(); },
    onBusy: function () { validate(); }
  });
  function currentMedia() { return picker.getUrl(); }

  // Paste a screenshot / copied image straight into the text box.
  $('text').addEventListener('paste', function (e) {
    var files = e.clipboardData && e.clipboardData.files;
    if (!files || !files.length) return;
    for (var i = 0; i < files.length; i++) {
      if (/^(image|video)\//.test(files[i].type)) { e.preventDefault(); picker.handleFile(files[i]); return; }
    }
  });

  // text + counter
  textEl.addEventListener('input', function () { renderPreview(); validate(); });

  // Inserts text where the caret is (replacing a selection), the way typing would.
  function insertAtCaret(text) {
    var v = textEl.value, a = textEl.selectionStart, b = textEl.selectionEnd;
    if (typeof a !== 'number') a = b = v.length;
    textEl.value = v.slice(0, a) + text + v.slice(b);
    textEl.focus();
    textEl.setSelectionRange(a + text.length, a + text.length);
    textEl.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // What assets/ai.js needs from the editor: the text, a way to replace it, and the networks of the selected channels.
  Vane.composer = {
    text: function () { return textEl.value; },
    set: function (t) { textEl.value = String(t).slice(0, MAX_LEN); textEl.focus(); textEl.dispatchEvent(new Event('input', { bubbles: true })); },
    insert: function (t) { insertAtCaret(t); },
    state: function () {
      var m = picker.getMedia();
      return { text: textEl.value, channelIds: Array.from(S.selected), media: m ? { url: m.url, kind: m.kind, name: m.name, alt: (m.alt || '').trim() || undefined } : null };
    },
    load: function (d) {
      textEl.value = String(d.content || '').slice(0, MAX_LEN);
      var ids = (d.channelIds || []).filter(function (id) { return S.channels.some(function (c) { return c.id === id; }); });
      if (ids.length) { S.selected = new Set(ids); S.selectionTouched = true; }
      picker.set(d.media || null);
      renderChips(); renderPreview(); validate(); saveDraft();
    },
    channels: function () {
      return S.channels.filter(function (c) { return c.isActive !== false; }).map(function (c) { return { id: c.id, platform: c.platform, name: c.name, selected: S.selected.has(c.id) }; });
    },
    select: function (ids) {
      var own = {};
      S.channels.forEach(function (c) { own[c.id] = 1; });
      S.selected = new Set((ids || []).filter(function (id) { return own[id]; }));
      S.selectionTouched = true;
      renderChips(); renderPreview(); validate();
    },
    networks: function () {
      var seen = {};
      return S.channels.filter(function (c) { return S.selected.has(c.id); }).map(function (c) { return c.platform; }).filter(function (p) { return !seen[p] && (seen[p] = 1); });
    }
  };

  // emoji picker: a small curated set, plus the ones you used last (kept in this browser)
  var EMOJI = ['😀','😁','😂','🤣','😊','😍','🥰','😎','🤩','🤔','😅','😉','🙂','😭','😤','🙌',
    '👏','🙏','💪','👍','🔥','✨','🎉','🚀','💡','📌','📢','🔔','✅','❌','⚡','💯',
    '❤️','💙','🧡','💜','🌟','⭐','🎯','🏆','👀','📈','🛠️','💬','📅','⏰','🆕','🔗',
    '☕','🌍','📸','🎬','🎧','👇','👉','➡️'];
  var emojiBtn = $('emojiBtn'), emojiPop = $('emojiPop');
  function recentEmoji() {
    try { return JSON.parse(localStorage.getItem('vane:emoji') || '[]').filter(function (e) { return EMOJI.indexOf(e) > -1; }).slice(0, 8); }
    catch (e) { return []; }
  }
  function rememberEmoji(e) {
    try { localStorage.setItem('vane:emoji', JSON.stringify([e].concat(recentEmoji().filter(function (x) { return x !== e; })).slice(0, 8))); }
    catch (err) { /* storage blocked: recents are a convenience */ }
  }
  function emojiCell(e) { return '<button type="button" class="emoji-cell" data-e="' + e + '" aria-label="' + e + '">' + e + '</button>'; }
  function setEmojiOpen(open) {
    if (open) {
      var rec = recentEmoji();
      emojiPop.innerHTML =
        (rec.length ? '<div class="px-1 pb-1.5 text-[10px] font-medium uppercase tracking-widest text-white/35">Recent</div><div class="grid grid-cols-8 gap-0.5">' + rec.map(emojiCell).join('') + '</div><div class="my-2 h-px bg-white/10"></div>' : '') +
        '<div class="no-scrollbar grid max-h-48 grid-cols-8 gap-0.5 overflow-y-auto">' + EMOJI.map(emojiCell).join('') + '</div>';
    }
    emojiPop.classList.toggle('hidden', !open);
    emojiBtn.setAttribute('aria-expanded', String(open));
  }
  emojiBtn.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep the caret in the text box
  emojiPop.addEventListener('mousedown', function (e) { e.preventDefault(); });
  emojiBtn.addEventListener('click', function () { setEmojiOpen(emojiPop.classList.contains('hidden')); });
  emojiPop.addEventListener('click', function (e) {
    var c = e.target.closest('.emoji-cell');
    if (!c) return;
    var em = c.getAttribute('data-e');
    insertAtCaret(em); rememberEmoji(em);
  });
  document.addEventListener('click', function (e) { if (!emojiPop.classList.contains('hidden') && !e.target.closest('#emojiBtn, #emojiPop')) setEmojiOpen(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !emojiPop.classList.contains('hidden')) { setEmojiOpen(false); emojiBtn.focus(); } });

  // hashtag memory: suggestions from past posts while you type "#" (assets/insights.js)
  var tags = Vane.createTagAssist(textEl, $('tagBar'));

  // Ctrl/⌘ + Enter schedules
  textEl.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $('schedBtn').click(); }
  });
  $('schedBtn').title = 'Ctrl / ⌘ + Enter';

  // Draft: the text survives a reload or a closed tab. Kept per account in this browser only; removed on sign-out and once scheduled.
  var draftTimer = null;
  function draftKey() { return 'vane:draft:' + S.user.id; }
  function saveDraft() {
    clearTimeout(draftTimer);
    if (!S.user) return;
    try {
      if (textEl.value.trim()) localStorage.setItem(draftKey(), textEl.value); else localStorage.removeItem(draftKey());
    } catch (e) { /* storage blocked or full: the draft is a convenience, never an error */ }
  }
  function restoreDraft() {
    try {
      var d = localStorage.getItem(draftKey());
      if (d && d.trim() && !textEl.value) { textEl.value = d; return true; }
    } catch (e) { /* storage blocked */ }
    return false;
  }
  textEl.addEventListener('input', function () { clearTimeout(draftTimer); draftTimer = setTimeout(saveDraft, 400); });
  window.addEventListener('pagehide', saveDraft);

  // The selected network whose limit is closest to (or past) the text length: with several networks that is the strictest one.
  function tightest(raw, media) {
    var worst = null;
    S.channels.forEach(function (c) {
      if (!S.selected.has(c.id)) return;
      var limit = netLimit(c.platform, !!media), len = netLen(c.platform, raw);
      if (!worst || limit - len < worst.limit - worst.len) worst = { net: c.platform, len: len, limit: limit };
    });
    return worst || { net: 'telegram', len: raw.length, limit: media ? CAPTION_LIMIT : TG_LIMIT };
  }

  // the little progress ring in the counter: it fills with the text and turns amber, then red, near the limit
  var RING = 2 * Math.PI * 7;
  function ring(ratio) {
    var r = Math.max(0, Math.min(1, ratio));
    return '<svg class="h-3.5 w-3.5 -rotate-90" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true">' +
      '<circle cx="9" cy="9" r="7" stroke-opacity=".18"/>' +
      (r > 0 ? '<circle cx="9" cy="9" r="7" stroke-linecap="round" stroke-dasharray="' + RING.toFixed(2) + '" stroke-dashoffset="' + (RING * (1 - r)).toFixed(2) + '"/>' : '') +
      '</svg>';
  }

  // Networks that cannot take the attached video: said before the post is sent, not after (the server checks the same things in posts/create.ts).
  var NO_VIDEO = ['linkedin', 'slack', 'devto', 'hashnode', 'pinterest', 'vane'];
  function videoProblem() {
    var m = picker.getMedia();
    if (!m || m.kind !== 'video') return '';
    var nets = S.channels.filter(function (c) { return S.selected.has(c.id); }).map(function (c) { return c.platform; });
    var no = NO_VIDEO.filter(function (n) { return nets.indexOf(n) > -1; }).map(netName);
    if (no.length) return 'No video on ' + no.join(', ') + ' yet. Unselect ' + (no.length > 1 ? 'them' : 'it') + ' or attach an image.';
    if (nets.indexOf('bluesky') > -1 && /\.mov$/i.test(String(m.url).split(/[?#]/)[0])) return 'Bluesky takes MP4 videos only. Export this one as MP4.';
    return '';
  }

  // validation (live: drives the hint and the button)
  function validate() {
    var text = textEl.value.trim(), media = currentMedia();
    var t = tightest(textEl.value, media), len = t.len, limit = t.limit;
    var counter = $('count');
    counter.innerHTML = ring(limit ? len / limit : 0) + '<span>' + len + ' / ' + limit + '</span>';
    counter.className = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ' +
      (len > limit ? 'bg-red-500/15 text-red-300' : len > limit * 0.9 ? 'bg-amber-400/10 text-amber-200' : 'bg-white/[0.06] text-white/50');

    var msg = '';
    if (picker.isBusy()) msg = 'Waiting for the upload to finish…';
    else if (!S.channels.length) msg = 'Connect a channel to start.';
    else if (!S.selected.size) msg = 'Pick at least one channel.';
    else if (!text && !media) msg = 'Write something or add an image or video.';
    else if (len > limit) msg = media && t.net === 'telegram' ? 'With an image or video the text can be at most ' + CAPTION_LIMIT + ' characters.' : 'Text is too long for ' + netName(t.net) + '.';
    if (!msg) msg = videoProblem();
    var timeMsg = '';
    if (!whenEl.value || isNaN(new Date(whenEl.value).getTime())) timeMsg = 'Pick a date and time.';
    else if (new Date(whenEl.value).getTime() <= Date.now() + 30000) timeMsg = 'Pick a time at least a minute from now.';

    $('nowBtn').disabled = !!msg || S.submitting;
    $('hint').textContent = msg || timeMsg;
    $('schedBtn').disabled = !!(msg || timeMsg) || S.submitting;
    return msg || timeMsg;
  }

  // ───────────────────────── preview (per network) ─────────────────────────
  var EMPTY = '<span class="text-white/35">Your post will appear here…</span>';
  var segmenter = window.Intl && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

  function netLen(net, text) {
    if (net === 'mastodon') return Array.from(text.replace(/https?:\/\/[^\s]+/g, 'x'.repeat(23))).length;
    return net === 'bluesky' && segmenter ? Array.from(segmenter.segment(text)).length : text.length;
  }
  function netLimit(net, hasMedia) {
    if (!NET[net]) return MAX_LEN;
    return net === 'telegram' && hasMedia ? CAPTION_LIMIT : NET[net].limit;
  }

  function pvAvatar(px, name) {
    return '<div class="flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-sky-400 text-xs font-bold" style="width:' + px + 'px;height:' + px + 'px">' + esc(name.charAt(0).toUpperCase()) + '</div>';
  }
  function pvIco(path) {
    return '<svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
  }
  var PV_ACTIONS =
    pvIco('M21 12a8 8 0 01-11.6 7.1L3 21l1.9-5.4A8 8 0 1121 12z') +
    pvIco('M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3') +
    pvIco('M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z') +
    pvIco('M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M16 6l-4-4-4 4M12 2v13');

  function pvMedia(m, cls) {
    if (!m) return '';
    return m.kind === 'video'
      ? '<video src="' + esc(m.url) + '" controls playsinline preload="metadata" class="' + cls + ' bg-black"></video>'
      : '<img src="' + esc(m.url) + '" alt="" referrerpolicy="no-referrer" class="' + cls + ' bg-black/20 object-cover" data-hide-on-error />';
  }

  function viewTelegram(c) {
    return '<div class="flex items-center gap-2.5 border-b border-white/5 bg-[#17212b] px-3.5 py-2.5">' +
        '<div class="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-indigo-500 to-sky-400 text-sm font-bold">' + esc(c.title.charAt(0).toUpperCase()) + '</div>' +
        '<div class="min-w-0 leading-tight"><div class="truncate text-[13px] font-semibold">' + esc(c.title) + '</div><div class="text-[11px] text-white/45">channel</div></div>' +
      '</div>' +
      '<div class="p-3.5"><div class="max-w-[94%] overflow-hidden rounded-2xl rounded-tl-md bg-[#182533]">' +
        pvMedia(c.m, 'max-h-56 w-full') +
        '<div class="px-3 py-2 text-[13px] leading-snug">' +
          (c.text ? Vane.rich(c.text) : EMPTY) +
          '<div class="mt-1.5 flex justify-end text-[10.5px] text-white/40">' + esc(c.when) + '</div>' +
        '</div>' +
      '</div></div>';
  }
  function viewLinkedin(c) {
    var shown = c.text, more = false;
    if (shown.length > 220) { shown = shown.slice(0, 220).replace(/\s+\S*$/, ''); more = true; }
    return '<div class="p-3"><div class="overflow-hidden rounded-xl bg-[#1b1f23] ring-1 ring-white/10">' +
        '<div class="flex gap-2.5 p-3 pb-0">' + pvAvatar(40, c.name) +
          '<div class="min-w-0 leading-tight"><div class="truncate text-[13px] font-semibold">' + esc(c.name) + '</div><div class="text-[11px] text-white/40">' + esc(c.when || 'Scheduled') + '</div></div></div>' +
        '<div class="break-words px-3 pt-2.5 text-[13px] leading-snug text-white/90">' + (shown ? Vane.rich(shown) : EMPTY) + (more ? '… <span class="text-white/50">see more</span>' : '') + '</div>' +
        pvMedia(c.m, 'mt-2.5 max-h-56 w-full') +
        '<div class="mt-3 flex justify-between border-t border-white/10 px-3 py-2 text-[11.5px] text-white/55"><span>Like</span><span>Comment</span><span>Repost</span><span>Send</span></div>' +
      '</div></div>';
  }
  function viewThreads(c) {
    return '<div class="p-3.5"><div class="flex gap-2.5">' + pvAvatar(36, c.name) +
      '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-center gap-x-1.5 text-[13px]"><span class="font-semibold">' + esc(c.handle) + '</span><span class="text-white/40">' + esc(c.when) + '</span></div>' +
        '<div class="mt-1 break-words text-[13.5px] leading-snug">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div>' +
        pvMedia(c.m, 'mt-2.5 max-h-56 w-full rounded-xl') +
        '<div class="mt-3 flex gap-5 text-white/40">' + PV_ACTIONS + '</div>' +
      '</div></div></div>';
  }
  function viewBluesky(c) {
    return '<div class="p-3.5"><div class="flex gap-2.5">' + pvAvatar(40, c.name) +
      '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-baseline gap-x-1 text-[13px]"><span class="font-semibold">' + esc(c.name) + '</span><span class="truncate text-white/45">@' + esc(c.handle) + '.bsky.social</span>' + (c.when ? '<span class="text-white/35">· ' + esc(c.when) + '</span>' : '') + '</div>' +
        '<div class="mt-1 break-words text-[13.5px] leading-snug">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div>' +
        pvMedia(c.m, 'mt-2.5 max-h-56 w-full rounded-xl') +
        '<div class="mt-3 flex justify-between pr-6 text-white/40">' + PV_ACTIONS + '</div>' +
      '</div></div></div>';
  }
  function viewMastodon(c) {
    return '<div class="p-3.5"><div class="overflow-hidden rounded-xl bg-[#282c37] ring-1 ring-white/10"><div class="flex gap-2.5 p-3">' + pvAvatar(40, c.name) +
      '<div class="min-w-0 flex-1">' +
        '<div class="leading-tight"><div class="truncate text-[13px] font-semibold">' + esc(c.name) + '</div><div class="truncate text-[11.5px] text-white/45">@' + esc(c.handle) + (c.when ? ' · ' + esc(c.when) : '') + '</div></div>' +
        '<div class="mt-2 break-words text-[13.5px] leading-snug">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div>' +
        pvMedia(c.m, 'mt-2.5 max-h-56 w-full rounded-lg') +
        '<div class="mt-3 flex justify-between pr-6 text-white/40">' + PV_ACTIONS + '</div>' +
      '</div></div></div></div>';
  }
  function viewDiscord(c) {
    return '<div class="p-3.5"><div class="flex gap-2.5">' + pvAvatar(40, c.title) +
      '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-baseline gap-x-2 text-[13px]"><span class="font-semibold text-violet-200">' + esc(c.title) + '</span><span class="rounded bg-[#5865f2] px-1 text-[10px] font-semibold">APP</span>' + (c.when ? '<span class="text-[11px] text-white/40">' + esc(c.when) + '</span>' : '') + '</div>' +
        '<div class="mt-0.5 break-words text-[13.5px] leading-snug text-white/90">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div>' +
        pvMedia(c.m, 'mt-2 max-h-56 w-full rounded-lg') +
      '</div></div></div>';
  }
  function viewSlack(c) {
    return '<div class="p-3.5"><div class="flex gap-2.5">' + pvAvatar(36, c.title) +
      '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-baseline gap-x-2 text-[13px]"><span class="font-bold text-white">' + esc(c.title) + '</span><span class="rounded bg-white/10 px-1 text-[10px] font-semibold text-white/70">APP</span>' + (c.when ? '<span class="text-[11px] text-white/40">' + esc(c.when) + '</span>' : '') + '</div>' +
        '<div class="mt-0.5 break-words text-[13.5px] leading-snug text-white/90">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div>' +
        pvMedia(c.m, 'mt-2 max-h-56 w-full rounded-lg') +
      '</div></div></div>';
  }
  // a post on the author's own Vane profile: how it looks on vaneapp.dev/@handle
  function viewVane(c) {
    return '<div class="p-3.5"><div class="flex gap-2.5">' + pvAvatar(40, c.name) +
      '<div class="min-w-0 flex-1">' +
        '<div class="flex flex-wrap items-baseline gap-x-1 text-[13px]"><span class="font-bold">' + esc(c.name) + '</span><span class="truncate text-white/45">' + esc(c.title) + '</span>' + (c.when ? '<span class="text-white/35">· ' + esc(c.when) + '</span>' : '') + '</div>' +
        '<div class="mt-1 whitespace-pre-wrap break-words text-[13.5px] leading-snug">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div>' +
        pvMedia(c.m, 'mt-2.5 max-h-56 w-full rounded-2xl border border-white/10') +
        '<div class="mt-3 flex text-white/40">' + pvIco('M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z') + '</div>' +
      '</div></div></div>';
  }
  function viewHashnode(c) {
    return viewDevto(c);
  }
  function viewDevto(c) {
    var lines = c.text.split('\n'), title = (lines[0] || '').replace(/^#+\s*/, '').trim();
    var body = lines.slice(1).join('\n').trim();
    return '<div class="p-3.5"><div class="overflow-hidden rounded-xl bg-[#171717] ring-1 ring-white/10">' +
      pvMedia(c.m, 'max-h-44 w-full') +
      '<div class="p-3.5"><div class="flex items-center gap-2 text-[12px] text-white/60">' + pvAvatar(24, c.name) + '<span class="font-medium text-white/80">' + esc(c.name) + '</span><span>' + esc(c.when) + '</span></div>' +
        '<div class="mt-2 break-words text-[17px] font-bold leading-tight">' + (title ? esc(title) : EMPTY) + '</div>' +
        (body ? '<div class="mt-2 line-clamp-6 break-words text-[13px] leading-snug text-white/65">' + Vane.rich(body) + '</div>' : '') +
      '</div></div></div>';
  }
  function viewReddit(c) {
    var lines = c.text.split('\n'), title = (lines[0] || '').replace(/^#+\s*/, '').trim();
    var body = lines.slice(1).join('\n').trim();
    return '<div class="p-3.5"><div class="overflow-hidden rounded-xl bg-[#1a1a1b] ring-1 ring-white/10"><div class="p-3.5">' +
      '<div class="flex items-center gap-2 text-[12px] text-white/55">' + pvAvatar(20, 'r') + '<span class="font-semibold text-white/85">r/subreddit</span><span>· u/' + esc(c.handle) + ' · ' + esc(c.when || 'now') + '</span></div>' +
      '<div class="mt-2 break-words text-[16px] font-semibold leading-snug">' + (title ? esc(title) : EMPTY) + '</div>' +
      (body ? '<div class="mt-2 line-clamp-6 break-words text-[13px] leading-snug text-white/70">' + Vane.rich(body) + '</div>' : '') +
      pvMedia(c.m, 'mt-2 max-h-44 w-full rounded-lg') +
      '<div class="mt-3 flex gap-4 text-[11.5px] text-white/45"><span>▲ Vote ▼</span><span>Comments</span><span>Share</span></div></div></div></div>';
  }
  function viewFacebook(c) {
    return '<div class="p-3"><div class="overflow-hidden rounded-xl bg-[#242526] ring-1 ring-white/10">' +
      '<div class="flex gap-2.5 p-3 pb-0">' + pvAvatar(40, c.name) + '<div class="min-w-0 leading-tight"><div class="truncate text-[13px] font-semibold">' + esc(c.name) + '</div><div class="text-[11px] text-white/45">' + esc(c.when || 'Scheduled') + ' · Public</div></div></div>' +
      '<div class="break-words px-3 pt-2.5 text-[13.5px] leading-snug text-white/90">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div>' +
      pvMedia(c.m, 'mt-2.5 max-h-56 w-full') +
      '<div class="mt-3 flex justify-around border-t border-white/10 px-3 py-2 text-[12px] text-white/55"><span>Like</span><span>Comment</span><span>Share</span></div></div></div>';
  }
  function viewPinterest(c) {
    var lines = c.text.split('\n'), title = (lines[0] || '').replace(/^#+\s*/, '').trim();
    var body = lines.slice(1).join('\n').trim();
    return '<div class="p-3.5"><div class="mx-auto max-w-[17rem] overflow-hidden rounded-2xl bg-[#1c1c1c] ring-1 ring-white/10">' +
      pvMedia(c.m, 'max-h-72 w-full') +
      '<div class="p-3"><div class="break-words text-[14px] font-semibold leading-snug">' + (title ? esc(title) : EMPTY) + '</div>' +
        (body ? '<div class="mt-1 line-clamp-4 break-words text-[12px] leading-snug text-white/60">' + Vane.rich(body) + '</div>' : '') +
        '<div class="mt-2.5 flex items-center gap-2 text-[11px] text-white/50">' + pvAvatar(20, c.name) + '<span>' + esc(c.name) + '</span></div>' +
      '</div></div></div>';
  }
  function viewInstagram(c) {
    return '<div class="p-3.5"><div class="mx-auto max-w-[19rem] overflow-hidden rounded-2xl bg-black ring-1 ring-white/10">' +
      '<div class="flex items-center gap-2 px-3 py-2.5 text-[13px] font-semibold">' + pvAvatar(26, c.name) + '<span>' + esc(c.name) + '</span></div>' +
      (c.m ? pvMedia(c.m, 'max-h-80 w-full') : '<div class="flex h-40 items-center justify-center px-4 text-center text-[12px] text-white/45">Attach a JPEG picture or a video</div>') +
      '<div class="line-clamp-4 break-words p-3 text-[13px] leading-snug">' + (c.text ? Vane.rich(c.text) : EMPTY) + '</div></div></div>';
  }
  function viewWebhook(c) {
    var body = JSON.stringify({ type: 'post.publish', data: { post: { content: c.text || '', media: c.m ? [{ url: c.m.url, kind: c.m.kind }] : [] }, channel: { name: c.title } } }, null, 2);
    return '<div class="p-3.5"><div class="overflow-hidden rounded-xl bg-[#0a0f0c] font-mono ring-1 ring-white/10">' +
      '<div class="border-b border-white/10 px-3 py-2 text-[11px] text-white/50">POST · ' + esc(c.title) + '</div>' +
      '<pre class="whitespace-pre-wrap break-words p-3 text-[11.5px] leading-snug text-emerald-200/80">' + esc(body) + '</pre></div></div>';
  }
  var PV_VIEW = { instagram: viewInstagram, vane: viewVane, reddit: viewReddit, pinterest: viewPinterest, facebook: viewFacebook, telegram: viewTelegram, linkedin: viewLinkedin, threads: viewThreads, bluesky: viewBluesky, mastodon: viewMastodon, discord: viewDiscord, slack: viewSlack, hashnode: viewHashnode, devto: viewDevto, webhook: viewWebhook };

  // tabs are built once, then only their pressed state changes (keeps keyboard focus)
  function syncPvTabs() {
    var box = $('pvTabs');
    if (!box.children.length) {
      NET_ALL.forEach(function (k) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip !px-3 !py-1.5 !text-xs';
        b.setAttribute('data-net', k);
        b.textContent = NET[k].name;
        b.addEventListener('click', function () { S.net = k; renderPreview(); });
        box.appendChild(b);
      });
    }
    Array.prototype.forEach.call(box.children, function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-net') === S.net));
    });
  }

  function renderPreview() {
    var raw = textEl.value, text = raw.trim(), m = picker.getMedia();
    var chosen = S.channels.filter(function (c) { return S.selected.has(c.id); });
    var first = chosen.filter(function (c) { return c.platform === S.net; })[0] || chosen[0];
    var display = S.user ? (S.user.name || S.user.email.split('@')[0]) : 'You';
    var c = {
      text: text, m: m,
      title: first ? first.name : 'Your channel',
      name: display,
      handle: display.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'you',
      when: whenEl.value && !isNaN(new Date(whenEl.value).getTime()) ? fmtHM.format(new Date(whenEl.value)) : ''
    };
    var net = NET[S.net] ? S.net : 'telegram';
    syncPvTabs();
    $('preview').style.background = NET[net].bg;
    $('preview').innerHTML = PV_VIEW[net](c);

    var len = netLen(net, raw), limit = netLimit(net, !!m), over = len > limit;
    $('pvCount').textContent = len + ' / ' + limit;
    $('pvCount').className = 'rounded-full px-2.5 py-1 text-xs font-medium ' + (over ? 'bg-red-500/15 text-red-300' : 'bg-white/[0.06] text-white/50');
    $('pvNote').className = 'mt-3 min-h-[1rem] text-xs ' + (over ? 'text-red-300' : 'text-white/40');
    $('pvNote').textContent = over
      ? NET[net].name + ' allows ' + limit + ' characters' + (net === 'telegram' && m ? ' under an image or video' : '') + ', so this post is ' + (len - limit) + ' over.'
      : NET[net].hint;
  }
  document.addEventListener('error', function (e) {
    if (e.target && e.target.tagName === 'IMG' && e.target.hasAttribute('data-hide-on-error')) e.target.style.display = 'none';
  }, true);

  try { $('utmOn').checked = localStorage.getItem('vane.utm') === '1'; } catch (e) { /* private mode */ }
  try { if ($('trackOn')) { $('trackOn').checked = localStorage.getItem('vane.track') === '1'; $('trackOn').addEventListener('change', function () { try { localStorage.setItem('vane.track', this.checked ? '1' : '0'); } catch (e) { /* private mode */ } }); } } catch (e) { /* private mode */ }
  $('utmOn').addEventListener('change', function () { try { localStorage.setItem('vane.utm', this.checked ? '1' : '0'); } catch (e) { /* private mode */ } });

  // submit: Schedule uses the picked time; Post now queues it for the next sender run (it goes out within about a minute)
  async function submitPost(now) {
    var problem = validate();
    if (now ? (problem && problem !== 'Pick a date and time.' && problem.indexOf('Pick a time') !== 0) : problem) return;
    if (S.submitting) return;

    var btn = now ? 'now' : 'sched';
    S.submitting = true; $('schedBtn').disabled = true; $('nowBtn').disabled = true;
    $(btn + 'Spin').classList.remove('hidden'); $(btn + 'Label').textContent = now ? 'Sending…' : 'Scheduling…';

    var body = {
      content: textEl.value.trim(),
      channelIds: Array.from(S.selected),
      scheduledAt: now ? new Date(Date.now() + 5000).toISOString() : new Date(whenEl.value).toISOString()
    };
    if (currentMedia()) {
      body.mediaUrl = currentMedia();
      if ((picker.getMedia().alt || '').trim()) body.mediaAlt = picker.getMedia().alt.trim();
    }
    if ($('utmOn').checked) body.utm = true;
    if ($('trackOn') && $('trackOn').checked) body.track_links = true;

    var r = await Vane.api('POST', '/api/posts', body);
    S.submitting = false;
    $(btn + 'Spin').classList.add('hidden'); $(btn + 'Label').textContent = now ? 'Post now' : 'Schedule post';

    if (!r.ok) {
      Vane.toast('err', r.error); validate();
      if (r.status === 402) refreshApiQuietly();   // the quota is used up: show the banner and the balance at once
      return;
    }

    var n = r.data.posts.length;
    Vane.toast('ok', now ? 'Sending' + (n > 1 ? ' to ' + n + ' channels' : '') + ' now. It goes out within about a minute.' : 'Scheduled for ' + fmtWhen.format(new Date(r.data.scheduledAt * 1000)) + (n > 1 ? ' on ' + n + ' channels.' : '.'));
    textEl.value = ''; picker.clear(); saveDraft();
    document.dispatchEvent(new CustomEvent('vane:scheduled'));
    initQuick();
    refreshApiQuietly();   // dashboard posts count toward the quota
    await Promise.all([loadPosts('upcoming')]);
    S.tab = 'upcoming'; setTab('upcoming');
    renderAll();
    $('posts').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  $('schedBtn').addEventListener('click', function () { submitPost(false); });
  $('nowBtn').addEventListener('click', function () { submitPost(true); });

  // ───────────────────────── posts list ─────────────────────────
  function setTab(tab) {
    S.tab = tab;
    var h = tab === 'history';
    $('postsSeg').style.transform = h ? 'translateX(100%)' : 'translateX(0)';
    $('tabUpcoming').setAttribute('aria-selected', String(!h));
    $('tabHistory').setAttribute('aria-selected', String(h));
    renderPosts();
  }
  function postsCollapsed() { try { return localStorage.getItem('vane.postsCollapsed') === '1'; } catch (e) { return false; } }
  function applyCollapse() {
    var c = postsCollapsed(), n = (S.tab === 'upcoming' ? S.upcoming : S.history).length;
    $('posts').hidden = c;
    var t = $('postsToggle');
    t.setAttribute('aria-expanded', String(!c));
    t.textContent = c ? 'Show' + (n ? ' (' + n + ')' : '') : 'Collapse';
  }
  $('postsToggle').addEventListener('click', function () {
    try { localStorage.setItem('vane.postsCollapsed', postsCollapsed() ? '0' : '1'); } catch (e) { /* private mode */ }
    applyCollapse();
  });
  $('tabUpcoming').addEventListener('click', function () { setTab('upcoming'); });
  $('tabHistory').addEventListener('click', function () { setTab('history'); });

  var DOT = { scheduled: '#7dd3fc', processing: '#fcd34d', sent: '#6ee7b7', failed: '#fca5a5', cancelled: 'rgba(255,255,255,.35)' };
  function groupStatus(g) {
    var has = function (s) { return g.some(function (p) { return p.status === s; }); };
    if (has('failed')) return 'failed';
    if (has('processing')) return 'processing';
    var first = g[0].status;
    return g.every(function (p) { return p.status === first; }) ? first : (has('scheduled') ? 'scheduled' : 'sent');
  }

  // When the list holds fewer rows than exist, say where it stops and offer the next page (the cap is 1000 rows).
  var MORE_STEP = 200, MORE_MAX = 1000;
  function moreFooter(list) {
    var tab = S.tab;
    if (!list.length || list.length >= S.total[tab]) return '';
    var edge = esc(fmtWhen.format(new Date(list[list.length - 1].scheduledAt * 1000)));
    var note = tab === 'upcoming'
      ? 'Showing everything up to ' + edge + '. More posts are scheduled after that.'
      : 'Showing history back to ' + edge + '. Older posts exist.';
    var canMore = S.limit[tab] < MORE_MAX;
    return '<div class="flex flex-col items-center gap-2.5 py-4 text-center">' +
      '<p class="text-xs text-white/45">' + note + '</p>' +
      (canMore ? '<button type="button" data-act="more" class="btn btn-ghost btn-sm">Show more</button>' : '') +
    '</div>';
  }

  // Channel groups on the post list: look at the posts of one product (the person's own named set of channels) instead of all of them.
  var PG = { list: [], id: '', key: '' };
  try { PG.id = localStorage.getItem('vane_posts_group') || ''; } catch (e) { /* ignore */ }
  function groupBarPosts() {
    var gb = $('postGroups');
    if (!gb || !window.VaneGroups) return;
    var chans = S.channels.filter(function (c) { return !(c.platform === 'vane' && c.isActive === false); }).map(function (c) { return { id: c.id, type: c.platform, name: c.name }; });
    if (PG.id && !PG.list.some(function (g) { return g.id === PG.id; })) PG.id = '';
    var key = JSON.stringify([PG.list, PG.id, chans.length]);
    gb.classList.toggle('hidden', !chans.length);
    if (key === PG.key) return;
    PG.key = key;
    VaneGroups.bar(gb, { groups: PG.list, channels: chans, activeId: PG.id || null, allLabel: 'All channels',
      onPick: function (g) { PG.id = g ? g.id : ''; try { if (PG.id) localStorage.setItem('vane_posts_group', PG.id); else localStorage.removeItem('vane_posts_group'); } catch (e) { /* ignore */ } PG.key = ''; renderPosts(); },
      onChange: function (gs) { PG.list = gs; PG.key = ''; renderPosts(); } });
  }
  fetch('/api/groups', { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (r) { return r.json(); }).then(function (d) { if (d && d.ok) { PG.list = d.groups || []; PG.key = ''; if (S.channels) groupBarPosts(); } }).catch(function () { /* groups are optional */ });

  function renderPosts() {
    var box = $('posts');
    var list = S.tab === 'upcoming' ? S.upcoming : S.history;
    groupBarPosts();
    var inGroup = PG.id ? (PG.list.filter(function (g) { return g.id === PG.id; })[0] || { channelIds: [] }).channelIds : null;
    if (inGroup) list = list.filter(function (p) { return inGroup.indexOf(p.channelId) >= 0; });
    var groups = groupPosts(list);
    applyCollapse();

    if (!groups.length) {
      box.innerHTML =
        '<div class="rounded-2xl border border-dashed border-white/10 px-5 py-12 text-center">' +
          '<div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.06] text-white/60">' + ICON.clock + '</div>' +
          '<p class="mt-4 text-sm font-medium">' + (PG.id ? 'No posts for this group' : S.tab === 'upcoming' ? 'Nothing scheduled' : 'No history yet') + '</p>' +
          '<p class="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-white/45">' + (PG.id ? 'Nothing from the channels of this group in this list. Pick All channels to see everything.' : S.tab === 'upcoming' ? 'Write a post above and pick a time. It will show up here.' : 'Sent, failed and cancelled posts will appear here.') + '</p>' +
        '</div>';
      return;
    }

    box.innerHTML = groups.map(function (g) {
      var p = g[0], d = new Date(p.scheduledAt * 1000), st = groupStatus(g);
      var cancellable = g.some(function (x) { return x.status === 'scheduled'; });
      var armed = !!S.armed['cancel:' + p.groupId];
      var errs = g.filter(function (x) { return x.status === 'failed' && x.error; });

      // a sent post that has a link on its network turns its channel pill into a link to it
      var pills = g.map(function (x) {
        var link = x.status === 'sent' && typeof x.url === 'string' && x.url.indexOf('https://') === 0;
        var inner = '<span class="h-1.5 w-1.5 rounded-full" style="background:' + (DOT[x.status] || DOT.scheduled) + '"></span>' +
          netIcon(x.platform, 'h-3 w-3 text-white/50') + esc(x.channelName) + (link ? EXT : '');
        var base = 'inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-xs text-white/70';
        var net = NET[x.platform] ? NET[x.platform].name : 'the network';
        return link
          ? '<a href="' + esc(x.url) + '" target="_blank" rel="noopener noreferrer" class="' + base + ' transition-colors hover:bg-white/[0.14] hover:text-white" title="Open the post on ' + esc(net) + '" aria-label="Open the post on ' + esc(net) + ' (' + esc(x.channelName) + ')">' + inner + '</a>'
          : '<span class="' + base + '">' + inner + '</span>';
      }).join('');

      return '<article class="pcard flex flex-wrap gap-x-4 gap-y-3 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/5 transition-colors hover:bg-white/[0.06] sm:flex-nowrap">' +
        '<div class="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl bg-white/[0.06]">' +
          '<span class="text-[10px] uppercase tracking-widest text-white/40">' + esc(fmtMon.format(d)) + '</span>' +
          '<span class="pixel text-xl leading-none">' + pad(d.getDate()) + '</span>' +
        '</div>' +
        '<div class="pcard-main min-w-0 flex-1 basis-[12rem]">' +
          '<div class="flex flex-wrap items-center gap-x-2.5 gap-y-1">' +
            '<span class="badge badge-' + st + '">' + st + '</span>' +
            '<span class="text-xs text-white/45">' + esc(fmtWhen.format(d)) + ' · ' + esc(rel(p.scheduledAt)) + '</span>' +
          '</div>' +
          '<p class="mt-2 line-clamp-2 break-words text-sm leading-relaxed text-white/85">' + esc(p.content) + '</p>' +
          '<div class="mt-2.5 flex flex-wrap items-center gap-1.5">' + pills +
            (p.mediaUrl ? '<span class="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-xs text-white/55">' + (p.mediaKind === 'video' ? ICON.video + 'Video' : ICON.image + 'Image') + '</span>' : '') +
          '</div>' +
          errs.map(function (x) { return '<p class="mt-2 break-words text-xs text-red-300/90">' + esc(x.channelName) + ': ' + esc(x.error) + '</p>'; }).join('') +
          g.filter(function (x) { return (x.status === 'scheduled' || x.status === 'processing') && x.attempts > 0 && x.error; }).map(function (x) {
            return '<p class="mt-2 break-words text-xs text-amber-300/90">Retrying (attempt ' + x.attempts + '): ' + esc(x.error) + '</p>';
          }).join('') +
        '</div>' +
        (cancellable
          ? '<div class="pcard-actions ml-[4.5rem] shrink-0 self-start sm:ml-0">' +
              (armed
                ? '<button type="button" data-act="cancel" data-group="' + esc(p.groupId) + '" class="btn btn-danger btn-sm">Cancel post?</button>'
                : '<button type="button" data-act="cancel" data-group="' + esc(p.groupId) + '" class="btn btn-ghost btn-sm">Cancel</button>') +
            '</div>'
          : S.tab === 'history'
            ? '<div class="pcard-actions ml-[4.5rem] flex shrink-0 flex-wrap items-center gap-1.5 self-start sm:ml-0">' +
                (g.some(function (x) { return x.status === 'sent'; })
                  ? (S.shares[p.groupId]
                      ? '<button type="button" data-act="sharecopy" data-group="' + esc(p.groupId) + '" class="btn btn-white btn-sm" title="Copy the public link">Copy link</button>' +
                        '<button type="button" data-act="shareoff" data-group="' + esc(p.groupId) + '" class="btn btn-ghost btn-sm" title="The link stops working">Stop sharing</button>'
                      : '<button type="button" data-act="share" data-group="' + esc(p.groupId) + '" class="btn btn-ghost btn-sm" title="Get a public page for this post">Share preview</button>')
                  : '') +
                '<button type="button" data-act="reuse" data-group="' + esc(p.groupId) + '" class="btn btn-ghost btn-sm" title="Copy this post into the editor">Reuse</button>' +
              '</div>'
            : '') +
      '</article>';
    }).join('') + moreFooter(list);
  }

  // Reuse: a finished post's text (and the channels it went to, where they still exist) goes back into the editor.
  function reusePost(gid) {
    var g = S.history.filter(function (p) { return p.groupId === gid; });
    if (!g.length) return;
    textEl.value = g[0].content;
    var ids = g.map(function (p) { return p.channelId; }).filter(function (id) {
      return S.channels.some(function (c) { return c.id === id; });
    });
    if (ids.length) { S.selected = new Set(ids); S.selectionTouched = true; }
    picker.clear();
    renderChips(); renderPreview(); validate(); saveDraft();
    $('composer').scrollIntoView({ behavior: 'smooth', block: 'start' });
    textEl.focus();
    Vane.toast('ok', g[0].mediaUrl ? 'Text copied to the editor. Add the image or video again.' : 'Copied to the editor. Pick a time and schedule it.');
  }

  async function loadShares() {
    var r = await Vane.api('GET', '/api/posts/share');
    if (r.ok && r.data.shares) { S.shares = r.data.shares; renderPosts(); }
  }
  async function sharePreview(btn) {
    var gid = btn.getAttribute('data-group');
    btn.disabled = true;
    var r = await Vane.api('POST', '/api/posts/share', { groupId: gid });
    if (!r.ok) { btn.disabled = false; Vane.toast('err', r.error); return; }
    S.shares[gid] = r.data.url;
    renderPosts();
    copyText(r.data.url).then(function (ok) { Vane.toast('ok', ok ? 'Public link copied. Paste it anywhere.' : 'Public page is ready: ' + r.data.url); });
  }
  async function stopShare(btn) {
    var gid = btn.getAttribute('data-group');
    btn.disabled = true;
    var r = await Vane.api('DELETE', '/api/posts/share?groupId=' + encodeURIComponent(gid));
    if (!r.ok) { btn.disabled = false; Vane.toast('err', r.error); return; }
    delete S.shares[gid];
    renderPosts();
    Vane.toast('ok', 'Sharing stopped. The link no longer works.');
  }

  $('posts').addEventListener('click', async function (e) {
    var share = e.target.closest('[data-act="share"]');
    if (share) return sharePreview(share);
    var off = e.target.closest('[data-act="shareoff"]');
    if (off) return stopShare(off);
    var cp = e.target.closest('[data-act="sharecopy"]');
    if (cp) return copyWithToast(S.shares[cp.getAttribute('data-group')] || '', 'Public link');
    var reuse = e.target.closest('[data-act="reuse"]');
    if (reuse) return reusePost(reuse.getAttribute('data-group'));
    var more = e.target.closest('[data-act="more"]');
    if (more) {
      var view = S.tab;
      S.limit[view] = Math.min(S.limit[view] + MORE_STEP, MORE_MAX);
      more.disabled = true;
      await loadPosts(view);
      renderPosts();
      return;
    }
    var btn = e.target.closest('[data-act="cancel"]');
    if (!btn) return;
    var gid = btn.getAttribute('data-group'), key = 'cancel:' + gid;
    if (!S.armed[key]) { arm(key); renderPosts(); return; }
    disarm(key);
    btn.disabled = true;

    var targets = S.upcoming.filter(function (p) { return p.groupId === gid && p.status === 'scheduled'; });
    var results = await Promise.all(targets.map(function (p) { return Vane.api('DELETE', '/api/posts/' + encodeURIComponent(p.id)); }));
    var failed = results.filter(function (r) { return !r.ok; });
    if (failed.length) Vane.toast('err', failed[0].error); else Vane.toast('ok', 'Post cancelled.');
    await Promise.all([loadPosts('upcoming'), loadPosts('history'), loadPosts('finished')]);
    renderAll();
  });

  // ───────────────────────── API access ─────────────────────────
  S.keys = null;        // null until loaded
  S.usage = null;
  S.apiFailed = false;  // e.g. the usage tables are not in the database yet: the section says so instead of breaking
  S.keyMax = 10;

  async function loadApi() {
    var rs = await Promise.all([Vane.api('GET', '/api/usage'), Vane.api('GET', '/api/keys?scope=post')]);
    if (!rs[0].ok || !rs[1].ok) { if (!S.usage) S.apiFailed = true; return; }   // keep what is on screen on a hiccup
    S.apiFailed = false;
    S.usage = rs[0].data.usage;
    S.keys = rs[1].data.keys;
    S.keyMax = rs[1].data.max || 10;
    renderLimit();
  }

  // ── the balance pill and the hard-stop banner (backend: usage.limit and usage.balanceUsd, see functions/api/lib/usage.ts)
  var TOPUP = (/^(post|studio)\.vaneapp\.dev$/i.test(location.hostname) ? 'https://vaneapp.dev' : '') + '/topup';
  var balUsd = function (n) { return '$' + (Math.round(n * 1000) / 1000); };
  var fmtResetDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  function renderLimit() {
    var u = S.usage, pill = $('balancePill'), bar = $('quotaStop');
    if (!u || !pill || !bar) return;
    $('balanceVal').textContent = balUsd(u.balanceUsd);
    pill.setAttribute('href', TOPUP); pill.hidden = false;
    var l = u.limit;
    // The yellow "go Pro" nudge: only on the Free Trial, and not while the stop banner below already says "Choose a plan".
    var promo = $('proPromo'), showPromo = !!promo && u.plan.id === 'free' && !(l && l.reached);
    if (promo) {
      promo.hidden = !showPromo; promo.style.display = showPromo ? 'flex' : '';
      if (showPromo) { $('proPromoPlan').textContent = u.plan.label; promo.setAttribute('href', Vane.siteHome() + 'pricing'); }
    }
    if (!l || !l.reached) { bar.hidden = true; bar.style.display = ''; return; }
    var when = l.resetsAt ? 'It resets on ' + fmtResetDay.format(new Date(l.resetsAt * 1000)) + '.' : 'It does not reset.';
    var text, cta = 'Add funds', href = TOPUP;
    if (l.offersExtra && l.extraOn) {
      text = 'Your balance is too low for another extra post (' + balUsd(l.extraPostUsd) + ' each), so posting is paused. Add funds to continue. Or wait: your quota resets' + (l.resetsAt ? ' on ' + fmtResetDay.format(new Date(l.resetsAt * 1000)) : ' never') + '.';
    } else if (l.offersExtra) {
      text = 'You have reached your ' + u.plan.label + ' quota of posts, so posting is paused. ' + when + ' To continue now, add funds to your balance and switch on paying for extra use (' + balUsd(l.extraPostUsd) + ' per extra post).';
    } else {
      text = 'You have reached your ' + u.plan.label + ' quota of posts, so posting is paused. ' + when + ' Choose a plan to continue.';
      cta = 'Choose a plan'; href = (/^(post|studio)\.vaneapp\.dev$/i.test(location.hostname) ? 'https://vaneapp.dev' : '') + '/pricing';
    }
    $('quotaStopText').textContent = text;
    $('quotaStopCta').textContent = cta; $('quotaStopCta').setAttribute('href', href);
    bar.hidden = false; bar.style.display = 'flex';
  }
  // Silent refresh (a post may have been sent through the API from another place, which changes the numbers).
  async function refreshApiQuietly() {
    if (S.refreshingApi) return;
    S.refreshingApi = true;
    await loadApi();
    S.refreshingApi = false;
    renderApi();
  }

  var METER = function (pct) { return pct >= 100 ? '#f87171' : pct >= 80 ? '#fbbf24' : '#34d399'; };
  var fmtDay = function (ts) { return new Date(ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };

  function renderApi() { renderApiQuota(); renderApiKeys(); }

  function renderApiQuota() {
    var box = $('apiQuota');
    if (!S.usage) {
      if (S.apiFailed) box.innerHTML = '<p class="text-sm leading-relaxed text-white/55">API access could not be loaded right now. Try again in a moment.</p>';
      return;
    }
    var u = S.usage, html =
      '<div class="flex items-start justify-between gap-3">' +
        '<div><div class="text-xs font-medium uppercase tracking-widest text-white/40">Your plan</div>' +
        '<div class="mt-1 text-base font-semibold">' + esc(u.plan.label) + '</div>' +
        (u.plan.id === 'beta' && !u.plan.lapsed ? '<div class="mt-0.5 text-xs text-emerald-200">' + (u.plan.currentPeriodEnd ? 'Beta runs until ' + fmtBetaEnd(u.plan.currentPeriodEnd) : 'Beta, no end date') + '</div>' : '') + '</div>' +
        '<a href="' + esc(Vane.siteHome()) + '#pricing" class="shrink-0 text-xs text-white/45 underline underline-offset-4 transition-colors hover:text-white">Compare plans</a>' +
      '</div>';

    if (u.plan.lapsed) {
      html += '<div class="mt-4 rounded-xl border border-amber-300/20 bg-amber-400/10 p-3.5 text-sm leading-relaxed text-amber-200">Your paid plan has ended, so Free Trial limits apply until it is renewed.</div>';
    }

    if (!u.apiAccess) {
      html += '<div class="mt-5 rounded-xl border border-amber-300/20 bg-amber-400/10 p-3.5 text-sm leading-relaxed text-amber-200">' +
        'Your plan does not include API access yet. Add the API add-on to send live requests. Test keys work today.</div>';
    } else {
      var a = u.api, pct = a.limit ? Math.min(100, Math.round(a.used / a.limit * 100)) : 100;
      var lifetime = u.period.key === 'lifetime';
      var sub = (u.shared ? 'Dashboard and API posts share these ' + a.limit + ' posts. ' : '') +
        (u.period.resetsAt ? 'Resets on ' + fmtDay(u.period.resetsAt) + ' (UTC).' : 'A one-time allowance: it does not reset.');
      html +=
        '<div class="mt-5">' +
          '<div class="text-xs text-white/45">' + (lifetime ? 'Posts used' : 'API posts used this month') + '</div>' +
          '<div class="mt-1.5 flex items-end justify-between gap-3">' +
            '<div><span class="pixel text-3xl tracking-tight">' + a.used + '</span><span class="ml-1.5 text-sm text-white/45">/ ' + a.limit + '</span></div>' +
            '<span class="text-xs text-white/45">' + a.remaining + ' left</span>' +
          '</div>' +
          '<div class="meter mt-3" role="progressbar" aria-label="Posts used" aria-valuemin="0" aria-valuemax="' + a.limit + '" aria-valuenow="' + a.used + '"><i style="width:' + pct + '%;background:' + METER(pct) + '"></i></div>' +
          '<p class="mt-3 text-xs leading-relaxed text-white/45">' + esc(sub) + '</p>' +
        '</div>';

      var ov = u.overage, line;
      if (ov.enabled) {
        line = 'Extra posts are paid from your balance at $' + ov.postUsd + ' each' + (ov.posts ? ' (' + ov.posts + ' so far, $' + ov.costUsd.toFixed(2) + ')' : '') + '.' +
          (ov.aiUses ? ' Extra AI credits so far this period: ' + ov.aiUses + ', $' + ov.aiCostUsd.toFixed(2) + '.' : '');
      } else if (u.plan.id === 'free') {
        line = 'When the allowance is used up, posting pauses. You are never charged.';
      } else {
        line = 'Over the limit, requests are refused with a 402. Nothing is charged automatically.';
      }
      html += '<p class="mt-4 border-t border-white/10 pt-4 text-xs leading-relaxed text-white/45">' + esc(line) + '</p>';
    }
    box.innerHTML = html;
    // Vane Suite = posting + video + analytics + AI Pass (+ 75 API posts a month) in one plan. Offered to everyone who is not on it yet, once it is switched on.
    if (u.plan.id !== 'suite') {
      Vane.api('GET', '/api/billing/plan?id=suite').then(function (r) {
        if (!r.ok || !r.data.plan || !r.data.plan.buyable || !box.isConnected || box.querySelector('[data-suite]')) return;
        var a = document.createElement('a');
        a.setAttribute('data-suite', '1');
        a.className = 'btn btn-white mt-4 inline-flex';
        a.href = '/checkout?plan=suite';
        a.textContent = 'Get Vane Suite: posting, video, analytics and AI';
        box.appendChild(a);
      }).catch(function () { /* the offer is optional */ });
    }
  }

  var KEY_ICON = '<svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M10.7 12.3L21 2M17 6l3 3M14 9l2 2"/></svg>';

  function renderApiKeys() {
    var box = $('apiKeys'), btn = $('keyNewBtn');
    if (!S.keys) { box.innerHTML = S.apiFailed ? '' : box.innerHTML; return; }
    var full = S.keys.length >= S.keyMax;
    btn.disabled = full;
    btn.title = full ? 'You can have up to ' + S.keyMax + ' active keys. Revoke one you no longer use.' : '';

    if (!S.keys.length) {
      box.innerHTML =
        '<div class="rounded-2xl border border-dashed border-white/10 px-5 py-8 text-center">' +
          '<div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.07] text-white/80">' + KEY_ICON + '</div>' +
          '<p class="mt-4 text-sm font-medium">No API keys yet</p>' +
          '<p class="mx-auto mt-1 max-w-[18rem] text-xs leading-relaxed text-white/45">Create a key to connect Make, Zapier or your own scripts.</p>' +
          '<button type="button" data-act="newkey" class="btn btn-white btn-sm mt-5">Create your first key</button>' +
        '</div>';
      return;
    }
    box.innerHTML = S.keys.map(function (k) {
      var armed = !!S.armed['key:' + k.id];
      var used = k.lastUsedAt ? 'Last used ' + rel(k.lastUsedAt) : 'Never used';
      return '<div class="flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3 ring-1 ring-white/5">' +
        '<div class="net-tile bg-white/[0.07] text-white/80">' + KEY_ICON + '</div>' +
        '<div class="min-w-0 flex-1">' +
          '<div class="flex flex-wrap items-center gap-x-2 gap-y-0.5"><span class="max-w-full truncate text-sm font-medium">' + esc(k.name) + '</span>' +
            '<span class="badge ' + (k.mode === 'live' ? 'badge-sent' : 'badge-scheduled') + '">' + (k.mode === 'live' ? 'Live' : 'Test') + '</span>' +
          (k.integration ? '<span class="max-w-full truncate text-[11px] text-white/45">' + esc(INT_NAMES[k.integration] || k.integration) + '</span>' : '') + '</div>' +
          '<div class="mt-0.5 truncate font-mono text-xs text-white/50">' + esc(k.display) + '</div>' +
          '<div class="mt-0.5 text-xs text-white/35">Created ' + esc(fmtDay(k.createdAt)) + ' · ' + esc(used) + '</div>' +
        '</div>' +
        (armed
          ? '<button type="button" data-act="revoke" data-id="' + esc(k.id) + '" class="btn btn-danger btn-sm shrink-0">Revoke?</button>'
          : '<button type="button" data-act="revoke" data-id="' + esc(k.id) + '" class="icon-btn shrink-0" aria-label="Revoke key ' + esc(k.name) + '">' + ICON.trash + '</button>') +
      '</div>';
    }).join('');
  }

  $('apiKeys').addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act'), id = btn.getAttribute('data-id');
    if (act === 'newkey') return openKeyDialog();
    if (act === 'revoke') {
      var key = 'key:' + id;
      if (!S.armed[key]) { arm(key); renderApiKeys(); return; }
      disarm(key);
      btn.disabled = true;
      var d = await Vane.api('DELETE', '/api/keys/' + encodeURIComponent(id));
      if (!d.ok) { Vane.toast('err', d.error); renderApiKeys(); return; }
      Vane.toast('ok', 'Key revoked. Anything still using it stops working now.');
      await loadApi();
      renderApi();
    }
  });
  $('keyNewBtn').addEventListener('click', openKeyDialog);

  // ---- quick start: base URL, channel ids and a ready-made request (never contains a real key)
  var quickSnippet = '';
  function renderApiQuick() {
    var base = location.origin + '/api/v1';
    var first = S.channels[0];
    var when = new Date(Date.now() + 3600e3).toISOString().replace(/\.\d+Z$/, 'Z');
    quickSnippet =
      'curl -X POST ' + base + '/posts \\\n' +
      '  -H "Authorization: Bearer $VANE_API_KEY" \\\n' +
      '  -H "Content-Type: application/json" \\\n' +
      '  -H "Idempotency-Key: $(uuidgen)" \\\n' +
      '  -d \'{"content":"Hello from the API","channelIds":["' + (first ? first.id : '<channel-id>') + '"],"scheduledAt":"' + when + '"}\'';

    var chans = S.channels.length
      ? S.channels.map(function (c) {
          return '<div class="flex items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2 ring-1 ring-white/5">' +
            '<div class="min-w-0 flex-1"><div class="truncate text-sm">' + esc(c.name) + '</div>' +
            '<div class="truncate font-mono text-[11px] text-white/45">' + esc(c.id) + '</div></div>' +
            '<button type="button" data-copy="' + esc(c.id) + '" data-label="Channel ID" class="btn btn-ghost btn-sm shrink-0">Copy</button></div>';
        }).join('')
      : '<p class="text-xs text-white/45">Connect a channel to get its ID.</p>';

    $('apiQuickBody').innerHTML =
      '<div><span class="mb-2 block text-[0.7rem] font-medium uppercase tracking-widest text-white/40">Base URL</span>' +
        '<div class="flex items-center gap-2.5"><code class="field min-w-0 flex-1 truncate font-mono !text-[13px]">' + esc(base) + '</code>' +
        '<button type="button" data-copy="' + esc(base) + '" data-label="URL" class="btn btn-ghost btn-sm shrink-0">Copy</button></div></div>' +
      '<div><span class="mb-2 block text-[0.7rem] font-medium uppercase tracking-widest text-white/40">OpenAPI spec</span>' +
        '<div class="flex items-center gap-2.5"><code class="field min-w-0 flex-1 truncate font-mono !text-[13px]">' + esc(base + '/openapi.json') + '</code>' +
        '<button type="button" data-copy="' + esc(base + '/openapi.json') + '" data-label="Spec URL" class="btn btn-ghost btn-sm shrink-0">Copy</button></div>' +
        '<p class="mt-2 text-xs leading-relaxed text-white/45">Paste it into Postman or any tool that reads OpenAPI.</p></div>' +
      '<div><span class="mb-2 block text-[0.7rem] font-medium uppercase tracking-widest text-white/40">Channel IDs <span class="normal-case tracking-normal text-white/30">(use them as channelIds)</span></span><div class="space-y-2">' + chans + '</div></div>' +
      '<div><div class="flex items-center justify-between"><span class="block text-[0.7rem] font-medium uppercase tracking-widest text-white/40">Example request</span>' +
        '<button type="button" data-copy-snippet class="text-xs text-white/45 transition-colors hover:text-white">Copy</button></div>' +
        '<pre class="no-scrollbar mt-2 overflow-x-auto rounded-2xl bg-black/35 p-4 font-mono text-[12px] leading-relaxed text-white/80 ring-1 ring-white/10"><code id="apiSnippet"></code></pre></div>' +
      '<p class="text-xs leading-relaxed text-white/45">In Make, add an <b class="font-semibold text-white/70">HTTP → Make a request</b> module, paste the URL, add the header <code class="rounded bg-white/10 px-1.5 py-0.5">Authorization: Bearer your-key</code> and send the body as JSON. Add an <code class="rounded bg-white/10 px-1.5 py-0.5">Idempotency-Key</code> header with a value that stays the same on a retry (for example the execution id), so a retried run never posts twice. When a run is out of quota the API answers <code class="rounded bg-white/10 px-1.5 py-0.5">402</code>.</p>';
    $('apiSnippet').textContent = quickSnippet;   // textContent: nothing from the server is ever parsed as HTML
  }
  $('apiQuickBody').addEventListener('click', function (e) {
    var c = e.target.closest('[data-copy]');
    if (c) return copyWithToast(c.getAttribute('data-copy'), c.getAttribute('data-label') || 'Text');
    if (e.target.closest('[data-copy-snippet]')) copyWithToast(quickSnippet, 'Request');
  });

  // ---- create-a-key dialog
  var kdlg = $('keyDialog');
  var K = { mode: 'live', revealed: false, copied: false, busy: false };

  function setKeyMode(mode) {
    K.mode = mode;
    $('modeLive').setAttribute('aria-pressed', String(mode === 'live'));
    $('modeTest').setAttribute('aria-pressed', String(mode === 'test'));
  }
  $('modeLive').addEventListener('click', function () { if (!this.disabled) setKeyMode('live'); });
  $('modeTest').addEventListener('click', function () { setKeyMode('test'); });

  function openKeyDialog() {
    K.revealed = false; K.copied = false; K.busy = false;
    $('keyForm').reset(); hideErr($('keyErr'));
    $('keyForm').classList.remove('hidden'); $('keyDone').classList.add('hidden');
    $('keyTitle').textContent = 'Create an API key';
    $('keySub').textContent = 'Name it after the place you will use it.';
    $('keySecret').textContent = '';
    $('keyCopy').textContent = 'Copy';
    $('keySubmit').disabled = false; $('keySpin').classList.add('hidden'); $('keyLabel').textContent = 'Create key';

    var live = !S.usage || S.usage.apiAccess;
    $('modeLive').disabled = !live;
    var note = $('keyModeNote');
    note.classList.toggle('hidden', live);
    if (!live) note.textContent = 'Live keys need API access, which your plan does not include yet. A test key is perfect while you build.';
    setKeyMode(live ? 'live' : 'test');

    if (typeof kdlg.showModal === 'function') kdlg.showModal(); else kdlg.setAttribute('open', '');
    setTimeout(function () { $('keyName').focus(); }, 60);
  }
  function closeKeyDialog() {
    if (typeof kdlg.close === 'function') kdlg.close(); else kdlg.removeAttribute('open');
  }

  var INT_NAMES = { claude: 'Claude', notion: 'Notion', chatgpt: 'ChatGPT', make: 'Make', zapier: 'Zapier', wordpress: 'WordPress plugin', obsidian: 'Obsidian plugin', shortcuts: 'Apple Shortcuts', api: 'Own script / other' };
  // Picking where the key will be used fills in the name if it is still empty (it stays editable).
  $('keyIntegration').addEventListener('change', function () {
    var n = $('keyName');
    if (!n.value.trim() && this.value && this.value !== 'api') n.value = INT_NAMES[this.value];
  });

  $('keyForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    if (K.busy) return;
    hideErr($('keyErr'));
    var name = $('keyName').value.trim();
    if (!name) return showErr($('keyErr'), $('keyForm'), 'Give the key a name, for example Make.com.');

    K.busy = true; $('keySubmit').disabled = true; $('keySpin').classList.remove('hidden'); $('keyLabel').textContent = 'Creating…';
    var r = await Vane.api('POST', '/api/keys', { name: name, mode: K.mode, integration: $('keyIntegration').value || undefined });
    K.busy = false; $('keySubmit').disabled = false; $('keySpin').classList.add('hidden'); $('keyLabel').textContent = 'Create key';
    if (!r.ok) return showErr($('keyErr'), $('keyForm'), r.error);

    // The secret exists only in this response: put it on screen once, and wipe it when the dialog closes.
    K.revealed = true;
    $('keySecret').textContent = r.data.secret;
    $('keyTitle').textContent = 'Your new key';
    $('keySub').textContent = r.data.key.name + ' · ' + (r.data.key.mode === 'live' ? 'Live' : 'Test');
    $('keyForm').classList.add('hidden'); $('keyDone').classList.remove('hidden');
    refreshApiQuietly();   // the list behind the dialog
  });

  $('keyCopy').addEventListener('click', async function () {
    var ok = await copyText($('keySecret').textContent);
    if (ok) {
      K.copied = true; this.textContent = 'Copied';
      var btn = this; setTimeout(function () { btn.textContent = 'Copy'; }, 2000);
    } else {
      Vane.toast('info', 'Select the key and press Ctrl+C to copy it.');
    }
  });

  $('keyClose').addEventListener('click', closeKeyDialog);
  $('keyCancel').addEventListener('click', closeKeyDialog);
  $('keyFinish').addEventListener('click', closeKeyDialog);
  // While the secret is on screen a stray click outside or Esc must not throw it away.
  kdlg.addEventListener('click', function (e) { if (e.target === kdlg && !K.revealed) closeKeyDialog(); });
  kdlg.addEventListener('cancel', function (e) {
    if (K.revealed && !K.copied) {
      e.preventDefault();
      var w = $('keyWarn'); w.classList.remove('shake'); void w.offsetWidth; w.classList.add('shake');
    }
  });
  kdlg.addEventListener('close', function () { $('keySecret').textContent = ''; K.revealed = false; });

  // ───────────────────────── sign out ─────────────────────────
  $('logoutBtn').addEventListener('click', async function () {
    this.disabled = true;
    try { localStorage.removeItem(draftKey()); } catch (e) { /* storage blocked */ }
    await Vane.api('POST', '/api/auth/logout', {}, { noRedirect: true });
    Vane.go('/login');
  });

  boot();
})();
