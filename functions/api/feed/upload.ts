/**
 * A picture for a post written in the feed: the very same upload as the dashboard's (routes media/upload.ts: file type from the bytes, location data
 * removed, 18+ check, storage quota, Library row), reachable on the feed host because the feed app has no other route to it.
 *   POST /api/feed/upload   multipart/form-data, field "file" → 201 { ok, url, ... }
 */
export { onRequestPost } from '../media/upload';
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { methodNotAllowed } from '../lib/http';

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
