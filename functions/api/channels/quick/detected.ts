/** GET /api/channels/quick/detected — route file; the logic lives in ../quicklink.ts */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../../types';
import { methodNotAllowed } from '../../lib/http';
import { handleQuickDetected } from '../quicklink';

export const onRequestGet = handleQuickDetected;
export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('GET');
