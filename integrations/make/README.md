# Vane for Make

A custom Make app for the Vane public API (`/api/v1`). It signs in with an API key and has seven modules:

| Module | Type | Calls |
|---|---|---|
| Create a post | Action | `POST /posts` |
| Get a post | Action | `GET /posts/:id` |
| Cancel a post | Action | `DELETE /posts/:id` |
| Search posts | Search | `GET /posts?view=` |
| List channels | Search | `GET /channels` |
| Make an API call | Universal | any path under `https://vaneapp.dev/api` |
| Watch posts | Instant trigger | webhook `post.published` / `post.failed` (`POST /webhooks`, removed with `DELETE /webhooks/:id`) |

The *Channels* field of Create a post is a dropdown filled from `GET /channels`, so users pick channels by name instead of pasting ids. Dates come back as real dates (the API sends unix seconds, the modules convert them). Logo: `logo-512.png`.

## Install

Building the app by hand in the Make web editor? Follow [documentation/MAKE_SETUP.md](../../documentation/MAKE_SETUP.md): every tab, with the exact JSON to paste, and the three things that break it (the connection field must be named `apiKey`, every call carries its own `Authorization` header, the `rpc://` name must match the RPC, and the fields live in *Mappable parameters*).

1. In Make: *Create a new app*, or use the **Make Apps Editor** extension for VS Code and open this folder.
2. Import the folder (`makecomapp.json` lists the parts). The connection test is `GET /me`.
3. In a scenario add the *Vane* app, create a connection and paste a `cpost_test_…` key first: requests are validated and answered like real ones, but nothing is posted or counted. Switch to a `cpost_live_…` key when it works.

Errors show as `[402] message (quota_exceeded)`, so a scenario can route on the code.

## Keep in sync

The modules mirror `public/vane-openapi.json`. After changing an endpoint run `npm run check:integrations`: it fails when a module calls a path or method the spec does not have.

Publishing in Make: see [documentation/ZAPIER_MAKE_PUBLISH.md](../../documentation/ZAPIER_MAKE_PUBLISH.md).
