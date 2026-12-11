import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../types';
import { followLink } from '../api/lib/linkclicks';

export const onRequest: PagesFunction<Env> = ({ env, request, params }) => followLink(env, request, String(params.code ?? ''));
