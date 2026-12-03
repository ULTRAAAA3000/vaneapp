/**
 * The networks a profile link can point at (vaneapp.dev/@handle): its brand glyph, how a bare username becomes an address, and how an
 * address is recognised again.
 *  - The editor on /profile gets this list from GET /api/profile (see `platformCatalog`), so the browser keeps no second copy.
 *  - `kind: 'user'`: a person types only a username and the address is `base` + username. `kind: 'url'`: the network has no single
 *    address shape (any Mastodon server, a Discord invite, a personal site), so a full address is needed.
 *  - The glyphs are the brand marks of scripts/net-icons.json plus X, TikTok, Pinterest and GitHub (simple-icons, CC0);
 *    scripts/profilelinks-unit.mjs checks them against that file.
 *  - Only addresses are stored. The server accepts a bare `instagram.com/name` and turns it into https; plain http:// is still refused.
 */
import { publicHttpsUrl } from './netsafe';

export interface LinkPlatform {
  id: string;
  name: string;
  /** The brand colour, tuned to stay readable on the dark profile page. */
  color: string;
  /** 24×24 glyph path. */
  d: string;
  /** Tested against the lower-case host name of an address. */
  hosts: RegExp;
  kind: 'user' | 'url';
  /** kind 'user': what a username is appended to, and the shorter form shown in front of the input. */
  base?: string;
  prefix?: string;
  placeholder: string;
  /** kind 'user': what a valid username looks like. */
  pattern?: RegExp;
}

/** The glyph of an address that is no known network: a chain link. */
export const WEBSITE_GLYPH = 'M10 13a5 5 0 0 0 7.07 0l2.83-2.83a5 5 0 0 0-7.07-7.07L11.5 4.43M14 11a5 5 0 0 0-7.07 0L4.1 13.83a5 5 0 0 0 7.07 7.07l1.33-1.33';

const GLYPH = {
  instagram: 'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077',
  tiktok: 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z',
  x: 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z',
  youtube: 'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z',
  telegram: 'M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z',
  threads: 'M18.263 11.097c-.03-3.486-1.92-5.586-5.111-5.586-2.13 0-3.922.963-4.863 2.499l2.062 1.438c.535-.843 1.272-1.543 2.628-1.543 1.528 0 2.318.85 2.544 2.431a15 15 0 0 0-2.236-.173c-4.125 0-6.068 1.867-6.068 4.336s1.943 3.99 4.804 3.99c3.139 0 5.013-2.115 5.781-4.735.798.361 1.348 1.204 1.348 2.47 0 3.387-3.907 5.232-7.22 5.232-4.885 0-8.077-3.207-8.077-8.424 0-6.392 4.223-10.487 9.9-10.487 3.808 0 5.69 1.671 6.97 3.914l2.108-1.475C21.44 2.078 18.331 0 13.663 0 6.227 0 1.168 5.277 1.168 12.934c0 7 4.953 11.066 10.856 11.066 4.878 0 9.809-2.846 9.809-7.716 0-2.545-1.46-4.231-3.569-5.187m-6.33 4.855c-1.077 0-2.026-.512-2.026-1.453 0-1.483 1.822-1.934 3.606-1.934.678 0 1.34.045 1.927.173-.422 1.927-1.671 3.215-3.508 3.214Z',
  bluesky: 'M5.202 2.857C7.954 4.922 10.913 9.11 12 11.358c1.087-2.247 4.046-6.436 6.798-8.501C20.783 1.366 24 .213 24 3.883c0 .732-.42 6.156-.667 7.037-.856 3.061-3.978 3.842-6.755 3.37 4.854.826 6.089 3.562 3.422 6.299-5.065 5.196-7.28-1.304-7.847-2.97-.104-.305-.152-.448-.153-.327 0-.121-.05.022-.153.327-.568 1.666-2.782 8.166-7.847 2.97-2.667-2.737-1.432-5.473 3.422-6.3-2.777.473-5.899-.308-6.755-3.369C.42 10.04 0 4.615 0 3.883c0-3.67 3.217-2.517 5.202-1.026',
  linkedin: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z',
  facebook: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z',
  pinterest: 'M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.401.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.354-.629-2.758-1.379l-.749 2.848c-.269 1.045-1.004 2.352-1.498 3.146 1.123.345 2.306.535 3.55.535 6.607 0 11.985-5.365 11.985-11.987C23.97 5.39 18.592.026 11.985.026L12.017 0z',
  github: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12',
  mastodon: 'M23.268 5.313c-.35-2.578-2.617-4.61-5.304-5.004C17.51.242 15.792 0 11.813 0h-.03c-3.98 0-4.835.242-5.288.309C3.882.692 1.496 2.518.917 5.127.64 6.412.61 7.837.661 9.143c.074 1.874.088 3.745.26 5.611.118 1.24.325 2.47.62 3.68.55 2.237 2.777 4.098 4.96 4.857 2.336.792 4.849.923 7.256.38.265-.061.527-.132.786-.213.585-.184 1.27-.39 1.774-.753a.057.057 0 0 0 .023-.043v-1.809a.052.052 0 0 0-.02-.041.053.053 0 0 0-.046-.01 20.282 20.282 0 0 1-4.709.545c-2.73 0-3.463-1.284-3.674-1.818a5.593 5.593 0 0 1-.319-1.433.053.053 0 0 1 .066-.054c1.517.363 3.072.546 4.632.546.376 0 .75 0 1.125-.01 1.57-.044 3.224-.124 4.768-.422.038-.008.077-.015.11-.024 2.435-.464 4.753-1.92 4.989-5.604.008-.145.03-1.52.03-1.67.002-.512.167-3.63-.024-5.545zm-3.748 9.195h-2.561V8.29c0-1.309-.55-1.976-1.67-1.976-1.23 0-1.846.79-1.846 2.35v3.403h-2.546V8.663c0-1.56-.617-2.35-1.848-2.35-1.112 0-1.668.668-1.67 1.977v6.218H4.822V8.102c0-1.31.337-2.35 1.011-3.12.696-.77 1.608-1.164 2.74-1.164 1.311 0 2.302.5 2.962 1.498l.638 1.06.638-1.06c.66-.999 1.65-1.498 2.96-1.498 1.13 0 2.043.395 2.74 1.164.675.77 1.012 1.81 1.012 3.12z',
  reddit: 'M12 0C5.373 0 0 5.373 0 12c0 3.314 1.343 6.314 3.515 8.485l-2.286 2.286C.775 23.225 1.097 24 1.738 24H12c6.627 0 12-5.373 12-12S18.627 0 12 0Zm4.388 3.199c1.104 0 1.999.895 1.999 1.999 0 1.105-.895 2-1.999 2-.946 0-1.739-.657-1.947-1.539v.002c-1.147.162-2.032 1.15-2.032 2.341v.007c1.776.067 3.4.567 4.686 1.363.473-.363 1.064-.58 1.707-.58 1.547 0 2.802 1.254 2.802 2.802 0 1.117-.655 2.081-1.601 2.531-.088 3.256-3.637 5.876-7.997 5.876-4.361 0-7.905-2.617-7.998-5.87-.954-.447-1.614-1.415-1.614-2.538 0-1.548 1.255-2.802 2.803-2.802.645 0 1.239.218 1.712.585 1.275-.79 2.881-1.291 4.64-1.365v-.01c0-1.663 1.263-3.034 2.88-3.207.188-.911.993-1.595 1.959-1.595Zm-8.085 8.376c-.784 0-1.459.78-1.506 1.797-.047 1.016.64 1.429 1.426 1.429.786 0 1.371-.369 1.418-1.385.047-1.017-.553-1.841-1.338-1.841Zm7.406 0c-.786 0-1.385.824-1.338 1.841.047 1.017.634 1.385 1.418 1.385.785 0 1.473-.413 1.426-1.429-.046-1.017-.721-1.797-1.506-1.797Zm-3.703 4.013c-.974 0-1.907.048-2.77.135-.147.015-.241.168-.183.305.483 1.154 1.622 1.964 2.953 1.964 1.33 0 2.47-.81 2.953-1.964.057-.137-.037-.29-.184-.305-.863-.087-1.795-.135-2.769-.135Z',
  discord: 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z',
  devto: 'M7.42 10.05c-.18-.16-.46-.23-.84-.23H6l.02 2.44.04 2.45.56-.02c.41 0 .63-.07.83-.26.24-.24.26-.36.26-2.2 0-1.91-.02-1.96-.29-2.18zM0 4.94v14.12h24V4.94H0zM8.56 15.3c-.44.58-1.06.77-2.53.77H4.71V8.53h1.4c1.67 0 2.16.18 2.6.9.27.43.29.6.32 2.57.05 2.23-.02 2.73-.47 3.3zm5.09-5.47h-2.47v1.77h1.52v1.28l-.72.04-.75.03v1.77l1.22.03 1.2.04v1.28h-1.6c-1.53 0-1.6-.01-1.87-.3l-.3-.28v-3.16c0-3.02.01-3.18.25-3.48.23-.31.25-.31 1.88-.31h1.64v1.3zm4.68 5.45c-.17.43-.64.79-1 .79-.18 0-.45-.15-.67-.39-.32-.32-.45-.63-.82-2.08l-.9-3.39-.45-1.67h.76c.4 0 .75.02.75.05 0 .06 1.16 4.54 1.26 4.83.04.15.32-.7.73-2.3l.66-2.52.74-.04c.4-.02.73 0 .73.04 0 .14-1.67 6.38-1.8 6.68z',
  hashnode: 'M22.351 8.019l-6.37-6.37a5.63 5.63 0 0 0-7.962 0l-6.37 6.37a5.63 5.63 0 0 0 0 7.962l6.37 6.37a5.63 5.63 0 0 0 7.962 0l6.37-6.37a5.63 5.63 0 0 0 0-7.962zM12 15.953a3.953 3.953 0 1 1 0-7.906 3.953 3.953 0 0 1 0 7.906z',
};

export const LINK_PLATFORMS: LinkPlatform[] = [
  { id: 'instagram', name: 'Instagram', color: '#E4405F', d: GLYPH.instagram, hosts: /(^|\.)instagram\.com$/, kind: 'user', base: 'https://instagram.com/', prefix: 'instagram.com/', placeholder: 'username', pattern: /^[A-Za-z0-9._]{1,30}$/ },
  { id: 'tiktok', name: 'TikTok', color: '#25F4EE', d: GLYPH.tiktok, hosts: /(^|\.)tiktok\.com$/, kind: 'user', base: 'https://www.tiktok.com/@', prefix: 'tiktok.com/@', placeholder: 'username', pattern: /^[A-Za-z0-9._]{1,24}$/ },
  { id: 'x', name: 'X', color: '#E7E9EA', d: GLYPH.x, hosts: /(^|\.)(x|twitter)\.com$/, kind: 'user', base: 'https://x.com/', prefix: 'x.com/', placeholder: 'username', pattern: /^[A-Za-z0-9_]{1,15}$/ },
  { id: 'youtube', name: 'YouTube', color: '#FF3B30', d: GLYPH.youtube, hosts: /(^|\.)(youtube\.com|youtu\.be)$/, kind: 'user', base: 'https://www.youtube.com/@', prefix: 'youtube.com/@', placeholder: 'channel', pattern: /^[A-Za-z0-9._-]{3,30}$/ },
  { id: 'telegram', name: 'Telegram', color: '#26A5E4', d: GLYPH.telegram, hosts: /(^|\.)(t\.me|telegram\.(me|org))$/, kind: 'user', base: 'https://t.me/', prefix: 't.me/', placeholder: 'username', pattern: /^[A-Za-z][A-Za-z0-9_]{3,31}$/ },
  { id: 'threads', name: 'Threads', color: '#E7E9EA', d: GLYPH.threads, hosts: /(^|\.)threads\.(net|com)$/, kind: 'user', base: 'https://www.threads.com/@', prefix: 'threads.com/@', placeholder: 'username', pattern: /^[A-Za-z0-9._]{1,30}$/ },
  { id: 'bluesky', name: 'Bluesky', color: '#1185FE', d: GLYPH.bluesky, hosts: /(^|\.)bsky\.app$/, kind: 'user', base: 'https://bsky.app/profile/', prefix: 'bsky.app/profile/', placeholder: 'name.bsky.social', pattern: /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/ },
  { id: 'linkedin', name: 'LinkedIn', color: '#3B8BE0', d: GLYPH.linkedin, hosts: /(^|\.)linkedin\.com$/, kind: 'user', base: 'https://www.linkedin.com/in/', prefix: 'linkedin.com/in/', placeholder: 'your-name', pattern: /^[A-Za-z0-9%_-]{3,100}$/ },
  { id: 'facebook', name: 'Facebook', color: '#1877F2', d: GLYPH.facebook, hosts: /(^|\.)(facebook\.com|fb\.com|fb\.me)$/, kind: 'user', base: 'https://www.facebook.com/', prefix: 'facebook.com/', placeholder: 'page-name', pattern: /^[A-Za-z0-9.-]{5,80}$/ },
  { id: 'pinterest', name: 'Pinterest', color: '#E60023', d: GLYPH.pinterest, hosts: /(^|\.)pinterest\.[a-z.]+$/, kind: 'user', base: 'https://www.pinterest.com/', prefix: 'pinterest.com/', placeholder: 'username', pattern: /^[A-Za-z0-9_]{3,30}$/ },
  { id: 'github', name: 'GitHub', color: '#E7E9EA', d: GLYPH.github, hosts: /(^|\.)github\.com$/, kind: 'user', base: 'https://github.com/', prefix: 'github.com/', placeholder: 'username', pattern: /^[A-Za-z0-9-]{1,39}$/ },
  { id: 'mastodon', name: 'Mastodon', color: '#8C8DFF', d: GLYPH.mastodon, hosts: /mastodon|mstdn|fosstodon|hachyderm|\.social$/, kind: 'url', placeholder: 'https://mastodon.social/@name' },
  { id: 'reddit', name: 'Reddit', color: '#FF4500', d: GLYPH.reddit, hosts: /(^|\.)reddit\.com$/, kind: 'user', base: 'https://www.reddit.com/user/', prefix: 'reddit.com/user/', placeholder: 'username', pattern: /^[A-Za-z0-9_-]{3,20}$/ },
  { id: 'discord', name: 'Discord', color: '#7983F5', d: GLYPH.discord, hosts: /(^|\.)(discord\.(com|gg)|discordapp\.com)$/, kind: 'url', placeholder: 'https://discord.gg/invite' },
  { id: 'devto', name: 'Dev.to', color: '#E7E9EA', d: GLYPH.devto, hosts: /(^|\.)dev\.to$/, kind: 'user', base: 'https://dev.to/', prefix: 'dev.to/', placeholder: 'username', pattern: /^[A-Za-z0-9_]{2,30}$/ },
  { id: 'hashnode', name: 'Hashnode', color: '#4F7CFF', d: GLYPH.hashnode, hosts: /(^|\.)hashnode\.(com|dev)$/, kind: 'user', base: 'https://hashnode.com/@', prefix: 'hashnode.com/@', placeholder: 'username', pattern: /^[A-Za-z0-9_.-]{2,40}$/ },
];

export const WEBSITE: LinkPlatform = { id: 'website', name: 'Website', color: '#9CA3AF', d: WEBSITE_GLYPH, hosts: /./, kind: 'url', placeholder: 'https://your-site.com' };

const byId = new Map<string, LinkPlatform>([...LINK_PLATFORMS, WEBSITE].map((p) => [p.id, p]));
export const platformById = (id: string): LinkPlatform | undefined => byId.get(id);

/** The network an https address belongs to, or the generic Website entry. */
export function platformOf(url: string): LinkPlatform {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return WEBSITE; }
  return LINK_PLATFORMS.find((p) => p.hosts.test(host)) ?? WEBSITE;
}

/**
 * What people paste: `instagram.com/name` (no scheme) becomes `https://instagram.com/name`, `//host/path` too. Anything with a scheme of
 * its own is left alone so the https-only check can refuse it; http:// is NOT upgraded here.
 */
export function normalizeLinkInput(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  const s = raw.trim();
  if (!s || /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(javascript|data|mailto|tel|file|blob):/i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9-]+)+(:\d+)?([/?#].*)?$/i.test(s) ? `https://${s}` : s;
}

/** The list the editor needs, as plain JSON (regular expressions travel as their source). */
export function platformCatalog() {
  return [...LINK_PLATFORMS, WEBSITE].map((p) => ({
    id: p.id, name: p.name, color: p.color, d: p.d, kind: p.kind, base: p.base ?? null, prefix: p.prefix ?? null,
    placeholder: p.placeholder, pattern: p.pattern?.source ?? null, hosts: p.hosts.source,
  }));
}

export interface LinkSuggestion { network: string; name: string; url: string }

/**
 * Addresses worth offering from the channels a person has connected. A channel's `name` is only a display label (the credentials stay
 * encrypted and are never read here), so a suggestion is made only when the label is unmistakably a public username for that network.
 * One suggestion per network; the person can still change it in the editor.
 */
export function suggestLinks(channels: { type: string; name: string }[]): LinkSuggestion[] {
  const out: LinkSuggestion[] = [];
  const seen = new Set<string>();
  for (const c of channels) {
    if (seen.has(c.type)) continue;
    const name = (c.name || '').trim();
    let url: string | null = null;
    let m: RegExpMatchArray | null;
    switch (c.type) {
      case 'telegram': if ((m = name.match(/^@([A-Za-z][A-Za-z0-9_]{3,31})$/))) url = `https://t.me/${m[1]}`; break;
      case 'bluesky': if ((m = name.match(/^@?([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)$/))) url = `https://bsky.app/profile/${m[1].toLowerCase()}`; break;
      case 'mastodon': if ((m = name.match(/^@?([A-Za-z0-9_.-]{1,60})@([A-Za-z0-9.-]+\.[A-Za-z]{2,})$/))) url = `https://${m[2].toLowerCase()}/@${m[1]}`; break;
      case 'threads': if ((m = name.match(/^@([A-Za-z0-9._]{1,30})$/))) url = `https://www.threads.com/@${m[1]}`; break;
      case 'x': if ((m = name.match(/^@([A-Za-z0-9_]{1,15})$/))) url = `https://x.com/${m[1]}`; break;
    }
    const safe = url ? publicHttpsUrl(url) : null;
    if (!safe) continue;
    seen.add(c.type);
    out.push({ network: c.type, name: platformById(c.type)?.name ?? c.type, url: safe });
  }
  return out;
}
