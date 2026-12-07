/** POST /api/channels/quick/link — route file; the logic lives in ../quicklink.ts */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { methodNotAllowed } from '../../lib/http';
import { handleQuickLink } from '../quicklink';

export const onRequestPost = handleQuickLink;
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
