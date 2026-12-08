/**
 * One page per competitor (/compare/<id>): Vane against that tool, one tool at a time.
 * Every Vane line is taken from what the product does today (scripts/plans-snapshot.json, scripts/network-pages.mjs, public/llms.txt):
 * when a plan, a price or a network changes there, change it here too. Every competitor line is a public price or feature read on the
 * vendor's own pricing page (`url`) in CHECKED; those prices move, so when the date is old, read the page again before editing.
 * Only what was read is written: where a tool's page does not say something, the page here does not say it either.
 * `{PRO}` and `{API}` are replaced by scripts/build-site-pages.mjs with the Pro and Developer API prices of the plans snapshot, so the
 * numbers on these pages never drift from /pricing. Used by scripts/build-site-pages.mjs.
 * The title, the heading and an "Is Vane a … alternative?" question of every page carry the words people search for ("Buffer alternative"):
 * when one of these English lines changes, the Russian and Ukrainian twins need its line in public/assets/lang-ru.js and lang-uk.js.
 */
export const CHECKED = 'December 2026';

/** Lines every page repeats about Vane, so each page can stand alone. */
const VANE_NOW = 'Telegram, Bluesky, Mastodon, Discord, Slack, Dev.to and Hashnode are live today; LinkedIn, Threads, Reddit, Facebook Pages, YouTube and Instagram Reels open as each network approves Vane.';

export const COMPARE_PAGES = [
  {
    id: 'buffer', name: 'Buffer', url: 'https://buffer.com/pricing',
    model: 'Per channel', entry: '$6 per channel / month',
    summary: 'Buffer bills every connected channel. Vane is one flat price for unlimited channels.',
    h1: 'A Buffer alternative with one flat price: Vane vs Buffer',
    lead: 'Buffer is a well-known scheduler that charges for each channel you connect. Vane charges one flat monthly price, so ten channels cost what two do. Here is the comparison, line by line.',
    glance: [
      ['How the price is built', 'One flat price per plan. No per-channel fees on any plan', 'Per connected channel: $6 on Essentials, $12 on Team (monthly billing)'],
      ['Paid plan, 1 channel', '{PRO} a month', '$6 a month (Essentials)'],
      ['Paid plan, 10 channels', '{PRO} a month', '$60 a month (Essentials) or $120 (Team)'],
      ['Free option', 'Free Trial: 30 posts in total, 2 channels, no card', 'Free plan: 3 channels, 10 queued posts per channel'],
      ['Paid trial', 'Free Trial first, no card; Pro when you are ready', '14 days on the paid plans'],
      ['Scheduled posts', '1,000 a month on Pro; extra posts $0.015 each, only if you switch that on', 'Unlimited scheduled posts per channel (fair use)'],
    ],
    costs: [
      ['3 channels', '{PRO} a month', '$18 a month (Essentials), $36 (Team)'],
      ['5 channels', '{PRO} a month', '$30 a month (Essentials), $60 (Team)'],
      ['10 channels', '{PRO} a month', '$60 a month (Essentials), $120 (Team)'],
    ],
    costNote: 'Buffer lowers its rate to $4 per channel from the eleventh channel on, so the gap narrows at 20 or 50 channels, but it never becomes a flat price.',
    better: [
      'Buffer connects the large networks Vane has not opened yet, such as Instagram, Facebook, TikTok and X. If those are your daily networks, Buffer works for you today.',
      'Buffer has a free plan with no end date (3 channels), where Vane’s free offer is a trial of 30 posts.',
      'Buffer has no monthly cap on scheduled posts (fair use); Vane Pro has 1,000 a month.',
    ],
    faq: [
      ['Is Vane a good Buffer alternative?', 'For publishing to Telegram, Bluesky, Mastodon, Discord, Slack, Dev.to and Hashnode at one flat price, yes: Vane charges once for unlimited channels, where Buffer charges for each one. If your daily networks are Instagram, Facebook, TikTok or X, Buffer connects them today and Vane does not yet.'],
      ['Is Vane cheaper than Buffer?', 'For one or two channels the two are close. From about three channels a month Vane is cheaper, because Buffer charges $6 a month for every channel on Essentials and Vane charges one flat price for unlimited channels.'],
      ['Does Vane charge per channel like Buffer?', 'No. There are no per-channel fees on any Vane plan. You pay for the plan, and only posts beyond your monthly quota are billed per post, if you switch that on.'],
      ['Which networks does Vane post to compared with Buffer?', VANE_NOW + ' Buffer already supports the large ones such as Instagram and TikTok.'],
    ],
  },
  {
    id: 'hootsuite', name: 'Hootsuite', url: 'https://www.hootsuite.com/plans',
    model: 'Per user', entry: '$99 per user / month',
    summary: 'Hootsuite starts at $99 per user a month. Vane Pro is a flat price for unlimited channels.',
    h1: 'A Hootsuite alternative with a flat price, not a price per user: Vane vs Hootsuite',
    lead: 'Hootsuite is built for large teams and prices every seat. Vane is built for people who want to schedule posts without a sales call: one flat price, no seats, no account cap. Here is the comparison.',
    glance: [
      ['How the price is built', 'One flat price per plan. No per-channel fees on any plan', 'Per user: from $99 per user a month (Standard), $199 (Professional), $399 (Advanced), billed annually'],
      ['Entry paid plan', '{PRO} a month', '$99 a month for one user (Standard)'],
      ['Social accounts', 'Unlimited channels and workspaces on Pro', 'Up to 10 on Standard; unlimited from Professional'],
      ['A second person', 'Same flat price', 'Standard doubles to $198 a month for two users'],
      ['Free option', 'Free Trial: 30 posts in total, 2 channels, no card', '14-day free trial on every plan'],
      ['Top plan', 'Published price, on the pricing page', 'Enterprise: a custom quote'],
    ],
    costs: [
      ['1 person, up to 10 channels', '{PRO} a month', '$99 a month (Standard)'],
      ['1 person, more than 10 channels', '{PRO} a month', '$199 a month (Professional)'],
      ['2 people, up to 10 channels', '{PRO} a month', '$198 a month (Standard)'],
    ],
    costNote: 'Hootsuite prices are per user and billed annually, as its pricing page shows them. Vane prices are the plan prices on /pricing.',
    better: [
      'Hootsuite is a platform for companies: a unified inbox, brand monitoring, approval workflows (on Advanced) and paid promotion of posts. Vane does none of that.',
      'Hootsuite already connects the major networks such as Instagram, Facebook, X and TikTok, where Vane is opening them one by one.',
      'If you need a contract, single sign-on and dedicated support, Hootsuite’s Enterprise plan is made for that.',
    ],
    faq: [
      ['Is Vane a Hootsuite alternative?', 'For scheduling and publishing, yes, at a fraction of the price: Vane Pro is a flat monthly price for unlimited channels and workspaces. For a company inbox, listening and approvals, Hootsuite is the bigger platform.'],
      ['Why is Hootsuite so much more expensive?', 'Hootsuite charges per user and puts its account cap and approval workflows behind higher plans. Vane has no seats and no account cap.'],
      ['Does Vane have a free trial like Hootsuite?', 'Yes. Vane’s Free Trial has 30 posts in total and up to 2 channels, and it needs no card.'],
    ],
  },
  {
    id: 'publer', name: 'Publer', url: 'https://publer.com/plans',
    model: 'Per account and member', entry: '$5 for 1 account',
    summary: 'Publer’s price grows with every account and member. Vane stays flat.',
    h1: 'A Publer alternative whose price does not grow with every account: Vane vs Publer',
    lead: 'Publer is a low-priced scheduler where each extra social account and each extra team member adds to the bill. Vane keeps one flat price. Here is where the two part ways.',
    glance: [
      ['How the price is built', 'One flat price per plan. No per-channel fees on any plan', 'Per social account and per member'],
      ['Entry paid plan', '{PRO} a month for unlimited channels', '$5 a month for 1 account and 1 user (Professional), $10 on Business'],
      ['Each extra account', '$0', '$4 a month on Professional, $7 on Business'],
      ['Each extra member', 'Same flat price', '$2 a month on Professional, $3 on Business'],
      ['Free option', 'Free Trial: 30 posts in total, 2 channels, no card', 'Free plan: 3 accounts (not X), 10 scheduled posts per account at a time'],
      ['Trials', 'Free Trial first, no card', '7 days on Professional, 14 days on Business'],
      ['AI', 'Vane AI Pass included in Pro', 'AI Assist with unlimited prompts is on Business'],
    ],
    costs: [
      ['1 account', '{PRO} a month', 'From $5 a month (Professional) or $10 (Business)'],
      ['Each extra account', '$0', '+$4 a month (Professional) or +$7 (Business)'],
      ['Each extra team member', '$0', '+$2 a month (Professional) or +$3 (Business)'],
    ],
    costNote: 'Publer says every tenth account or member is free, and its plans page works out the exact total for your numbers: use it next to the Vane price.',
    better: [
      'Publer’s first account is cheaper than Vane Pro: if you only ever need one or two accounts, $5 a month is hard to beat.',
      'Publer connects more of the large networks today, and publishes to Facebook Groups and to WordPress.',
      'Publer has a permanent free plan with 3 accounts, where Vane’s free offer is a trial.',
    ],
    faq: [
      ['Is Vane a Publer alternative?', 'Yes, if you want a price that stays flat as you add accounts and team members: Vane Pro covers unlimited channels and workspaces. If you only need one or two accounts, Publer’s first account costs less, and Publer connects more of the large networks today.'],
      ['Is Vane cheaper than Publer?', 'For one or two accounts, Publer starts lower. As accounts and members are added, Publer’s total grows with each one and Vane’s stays the same, so from a handful of accounts Vane Pro costs less.'],
      ['Does Vane charge for team members?', 'No. Vane has no seat fees and no per-channel fees: the plan price covers unlimited channels and workspaces on Pro.'],
      ['Which is better for developers, Vane or Publer?', 'Vane ships a REST API with an OpenAPI spec, an MCP connector for Claude and Notion, webhooks, Make, Zapier, a WordPress plugin and an Obsidian plugin on the same account.'],
    ],
  },
  {
    id: 'later', name: 'Later', url: 'https://later.com/pricing/',
    model: 'Per social set', entry: '$25 a month for 1 set',
    summary: 'Later sells social sets and seats. Vane is flat, with no sets to count.',
    h1: 'A Later alternative with flat pricing instead of social sets: Vane vs Later',
    lead: 'Later sells plans by social set (one profile per network) and by user. Vane has one flat price and no sets to count. Here is the comparison.',
    glance: [
      ['How the price is built', 'One flat price per plan. No per-channel fees on any plan', 'By social set and user: Starter 1 set, Growth 2, Scale 6'],
      ['Entry paid plan', '{PRO} a month', '$25 a month, or $18.75 billed yearly (Starter)'],
      ['Second brand', 'Same flat price', 'Needs Growth: $50 a month, or $37.50 billed yearly'],
      ['Six brands', 'Same flat price', 'Scale: $110 a month, or $82.50 billed yearly'],
      ['Add-ons on the entry plan', 'Nothing to add: unlimited channels and workspaces', 'None: Starter cannot add sets, users or AI credits'],
      ['Free option', 'Free Trial: 30 posts in total, 2 channels, no card', '14-day free trial on every plan'],
    ],
    costs: [
      ['1 brand', '{PRO} a month', '$25 a month (Starter)'],
      ['2 brands', '{PRO} a month', '$50 a month (Growth)'],
      ['6 brands', '{PRO} a month', '$110 a month (Scale)'],
    ],
    costNote: 'Later’s yearly billing is cheaper than the monthly figures above ($18.75, $37.50 and $82.50); the Vane price is the same either way you read it.',
    better: [
      'Later is a visual planner built around Instagram and TikTok: if your work is mostly pictures and Reels, it is the stronger fit today.',
      'A Later social set covers one profile on each of the major networks, many of which Vane has not opened yet.',
    ],
    faq: [
      ['Is Vane a Later alternative?', 'If you mostly post to text networks such as Telegram, Bluesky, Mastodon, Discord, Slack, Dev.to or Hashnode, yes, and at a lower price. If you mostly post Instagram and TikTok pictures, Later fits better for now.'],
      ['What is a social set?', 'On Later, one social set is one profile on each supported network. Vane has no sets: you connect as many channels as you like on one flat price.'],
      ['Can I try Vane first?', 'Yes. The Free Trial has 30 posts in total and up to 2 channels, and it needs no card.'],
    ],
  },
  {
    id: 'metricool', name: 'Metricool', url: 'https://metricool.com/pricing/',
    model: 'Per brand', entry: '$20 for up to 5 brands (yearly)',
    summary: 'Metricool is analytics-first and priced by brand. Vane is a fast scheduler at a flat price.',
    h1: 'A Metricool alternative: Vane, a fast scheduler, against an analytics suite',
    lead: 'Metricool prices by the number of brands and puts analytics and ads in front. Vane is a fast scheduler and publisher with one flat price. Here is where each one fits.',
    glance: [
      ['How the price is built', 'One flat price per plan. No per-channel fees on any plan', 'By the number of brands: more brands, a higher tier'],
      ['Entry paid plan', '{PRO} a month', '$20 a month billed yearly, $25 monthly (Starter, up to 5 brands)'],
      ['10 brands', '{PRO} a month', '$36 a month billed yearly, $45 monthly (Starter)'],
      ['Team members', 'Same flat price', 'Not on Free or Starter; unlimited team members from Advanced ($53 a month yearly for 15 brands)'],
      ['X (Twitter)', 'Not offered yet', 'A paid add-on'],
      ['Free option', 'Free Trial: 30 posts in total, 2 channels, no card', 'A free plan for 1 brand'],
      ['AI and agents', 'Vane AI Pass included in Pro, MCP for Claude and Notion', 'Metricool MCP, AI assistant'],
    ],
    costs: [
      ['5 brands, 1 person', '{PRO} a month', '$20 a month billed yearly (Starter)'],
      ['10 brands, 1 person', '{PRO} a month', '$36 a month billed yearly (Starter)'],
      ['2 people, a few brands', '{PRO} a month', '$53 a month billed yearly (Advanced)'],
    ],
    costNote: 'Metricool prices are in US dollars as its pricing page shows them for yearly billing; monthly billing costs more.',
    better: [
      'Metricool is an analytics and reporting tool first: competitor tracking, custom report templates and a Looker Studio connector. Vane’s analytics are lighter.',
      'It manages many client brands with roles and approvals on Advanced, which Vane does not.',
      'Metricool has a free plan for one brand with no end date, and connects the large networks today.',
    ],
    faq: [
      ['Is Vane a Metricool alternative?', 'For scheduling and publishing, yes, with a flat price and a faster, simpler dashboard. For reports for many clients and competitor analytics, Metricool is the deeper tool.'],
      ['Does Vane charge by brand?', 'No. Vane has no brand tiers: one flat price covers unlimited channels and workspaces on Pro.'],
      ['Does Vane have analytics?', 'Yes: an Activity tab for every network, post growth and formats, with the previous period alongside. It is lighter than a dedicated analytics suite.'],
    ],
  },
  {
    id: 'socialbee', name: 'SocialBee', url: 'https://socialbee.com/pricing/',
    model: 'Per profile pack', entry: '$29 for 5 profiles',
    summary: 'SocialBee caps profiles per plan. Vane has no profile cap.',
    h1: 'A SocialBee alternative with no profile cap and no workspace tiers: Vane vs SocialBee',
    lead: 'SocialBee sets how many profiles, users and workspaces each plan includes. Vane has none of those limits on Pro: one flat price, unlimited channels and workspaces. Here is the comparison.',
    glance: [
      ['How the price is built', 'One flat price per plan. No per-channel fees on any plan', 'By plan: each one sets profiles, users and workspaces'],
      ['Entry paid plan', '{PRO} a month', '$29 a month for 5 profiles and 1 user (Bootstrap)'],
      ['10 profiles', '{PRO} a month', '$49 a month (Accelerate)'],
      ['25 profiles', '{PRO} a month', '$99 a month (Pro), 3 users per workspace'],
      ['Free option', 'Free Trial: 30 posts in total, 2 channels, no card', 'No free plan; a 14-day free trial, no credit card'],
      ['Workspaces', 'Unlimited on Pro', '1 on Bootstrap and Accelerate, 5 on Pro'],
    ],
    costs: [
      ['5 profiles', '{PRO} a month', '$29 a month (Bootstrap)'],
      ['10 profiles', '{PRO} a month', '$49 a month (Accelerate)'],
      ['25 profiles', '{PRO} a month', '$99 a month (Pro)'],
    ],
    costNote: 'SocialBee’s yearly billing is 16% cheaper than the monthly prices above. Agency plans start at $179 a month for 50 profiles.',
    better: [
      'SocialBee organises posts in content categories and has done-for-you content services, a different style of work from Vane’s plain scheduler.',
      'Its higher plans add workspaces, users and approvals for agencies, with agency tiers up to 150 profiles.',
      'It connects the large networks such as Instagram and Facebook today.',
    ],
    faq: [
      ['Is Vane a SocialBee alternative?', 'Yes, if you want no profile cap: Vane Pro has unlimited channels and workspaces at one flat price. SocialBee fits better if you need content categories, done-for-you content or agency workspaces with approvals.'],
      ['Is Vane cheaper than SocialBee?', 'Yes at every size listed above: SocialBee’s cheapest paid plan is $29 a month for 5 profiles, and Vane Pro is one flat price for unlimited channels.'],
      ['Does Vane limit profiles or workspaces?', 'No. Pro has unlimited channels and workspaces. The only monthly limit is 1,000 posts, and posts beyond it are billed per post only if you switch that on.'],
      ['Does Vane have a free plan?', 'Vane has a Free Trial with 30 posts in total and up to 2 channels, with no card needed.'],
    ],
  },
];

/** What every page lists under “Why choose Vane”: each line is something the product does today. */
export const VANE_WINS = [
  ['One flat price', 'No per-channel fees, no per-seat fees, no profile caps. Connect every account and workspace you own and the price stays put.'],
  ['A free start without a card', 'The Free Trial has 30 posts and 2 channels, and needs no card. Pay only when you are ready.'],
  ['Telegram, done properly', 'Quick Connect links your Telegram account with one tap on Start and you pick the channel in Telegram, with no bot token to copy. Pro adds inline buttons, spoilers and polls.'],
  ['Networks writers actually use', VANE_NOW],
  ['Built for developers and agents', 'A REST API with an OpenAPI spec, webhooks, an MCP connector for Claude and Notion, Make, Zapier, a WordPress plugin and an Obsidian plugin, on the same account.'],
  ['AI included, not upsold', 'Free AI utilities from the start, and Vane AI Pass is included in Pro: hashtags, tone, hooks, a post generator and more.'],
  ['On the second you chose', 'Pro posts leave from their own priority lane on the second you picked: set 09:00:30 and it goes at 09:00:30, not at the next minute.'],
  ['Previews that know the limits', 'See the post as it will look on each network, with a warning before you cross its character limit.'],
  ['A calendar, a Kanban board and a media library', 'Plan the month on a calendar, move drafts across a board and keep pictures in a library on Cloudflare R2.'],
  ['Delivery logs you can read', 'Every attempt is recorded, so when something fails you know which channel and why.'],
  ['In English, Russian and Ukrainian', 'The whole site, with the pricing and every network page, reads in all three languages.'],
];
