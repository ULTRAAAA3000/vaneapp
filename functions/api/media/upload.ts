/**
 * POST /api/media/upload     multipart/form-data with the file in a field named "file"
 *   (a raw request body with the file bytes is accepted too, for scripts)
 *   → 201 { ok, kind: 'image'|'video', key, url, size, contentType, width?, height? }
 *
 * `url` is a public https link (Telegram's servers must be able to download it) and is what the
 * post form sends as `mediaUrl`; `key` is the R2 object key in the `vane-media` bucket.
 *
 * Limits:  images JPEG/PNG/WebP up to 5 MB · videos MP4/MOV up to 20 MB
 *          (Telegram's limits for media fetched by link).
 * A video also needs frames taken from it (form fields named "frame": 3 to 8 JPEGs, the longer the video the more, see lib/videoframes.ts);
 * it is judged by them. Every frame is judged on its own and ONE flagged frame refuses the video. If our checker cannot answer, the
 * file is refused with 503 media_unchecked (try again), it is never let through unchecked.
 * Photos are stored without their EXIF/XMP/IPTC data (GPS position, camera, time; the rotation stays): lib/stripmeta.ts.
 * Checks, in order: signed-in user → R2 bound → per-user rate limit → body size (read with a hard
 * cap, never fully buffered beyond it) → real file type from the BYTES → whole-file structure (nothing hidden after the end, no script/archive/executable inside) → image dimensions → the plan's library storage.
 * The plan's library storage limit (storageMb) is checked before the content check: it is free, the content check is not. It is checked once more after the file is recorded (settleStorageQuota), because two uploads at the same moment can both see the room.
 * A video sent with the form field `once` = "1" (the editor does this) is NOT put in the Library and does not use its storage: it waits until its posts
 * have gone out and is then removed (lib/tempmedia.ts). The answer then has `temporary: true`.
 * Every other stored file also gets a row in `media_assets`, which is what the Library tab lists.
 */
import type { PagesFunction } from '@cloudflare/workers-types';
import type { Env } from '../../../types';
import { requireUser } from '../lib/auth';
import { fail, failCode, json, methodNotAllowed, readBodyLimited } from '../lib/http';
import { imageSize, sniffImage, telegramPhotoProblem } from '../lib/image';
import { checkStorageQuota, cleanFileName, recordUpload, settleStorageQuota } from '../lib/library';
import { imageProblem, videoProblem } from '../lib/mediacheck';
import { stripMetadata } from '../lib/stripmeta';
import { sniffVideo } from '../lib/video';
import { mediaCode, mediaMessage, mediaStatus, moderateImages, modOff, type Picture } from '../lib/moderation';
import { framesNeeded, MAX_FRAMES, videoSeconds } from '../lib/videoframes';
import { recordTemp, tempRoom } from '../lib/tempmedia';
import { bump, retryAfter } from '../lib/throttle';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const MULTIPART_OVERHEAD = 3 * 1024 * 1024; // boundaries and part headers around the file, and up to 8 frames of a video
const MAX_FRAME_BYTES = 300 * 1024;
const UPLOADS_PER_HOUR = 40;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const auth = await requireUser(request, env);
  if (!auth.ok) return auth.response;
  return storeUpload(request, env, auth.userId);
};

/** The upload itself, for a signed-in person or (media/once.ts) the owner of a one-time link: `once` = keep a video only until it is sent, `fileId` = the name the file must get. */
export async function storeUpload(request: Request, env: Env, userId: string, o: { once?: boolean; fileId?: string } = {}): Promise<Response> {
  if (!env.MEDIA) return fail(503, 'Media uploads are not enabled on this server yet.');

  const key = `upload:${userId}`;
  const wait = await retryAfter(env, key, UPLOADS_PER_HOUR);
  if (wait) return fail(429, 'Too many uploads. Try again later.', { 'Retry-After': String(wait) });

  const contentType = request.headers.get('content-type') ?? '';
  const multipart = /^multipart\/form-data/i.test(contentType);
  const cap = MAX_VIDEO_BYTES + (multipart ? MULTIPART_OVERHEAD : 0);

  if (Number(request.headers.get('content-length') ?? 0) > cap) return fail(413, 'File is too large (images up to 5 MB, videos up to 20 MB).');
  const body = await readBodyLimited(request, cap);
  if (!body) return fail(413, 'File is too large (images up to 5 MB, videos up to 20 MB).');

  // ── get the file bytes
  let bytes: Uint8Array;
  let fileName: unknown = null;
  let once = o.once === true;
  const frames: Picture[] = [];   // pictures taken from a video by the browser: a video is judged by them
  if (multipart) {
    let part: unknown;
    let form: FormData;
    try {
      form = await new Response(body, { headers: { 'content-type': contentType } }).formData();
      part = form.get('file');
    } catch {
      return fail(400, 'Could not read the upload form.');
    }
    if (!part || typeof part === 'string' || typeof (part as File).arrayBuffer !== 'function') {
      return fail(400, 'Attach the file in a form field named "file".');
    }
    bytes = new Uint8Array(await (part as File).arrayBuffer());
    fileName = (part as File).name;
    once = once || form.get('once') === '1';
    for (const f of form.getAll('frame').slice(0, MAX_FRAMES)) {
      if (typeof f === 'string' || typeof (f as File).arrayBuffer !== 'function' || (f as File).size > MAX_FRAME_BYTES) continue;
      const fb = new Uint8Array(await (f as File).arrayBuffer());
      const fk = sniffImage(fb);
      if (fk) frames.push({ bytes: fb, mime: fk.mime });
    }
  } else {
    bytes = body;
  }
  if (bytes.length === 0) return fail(400, 'The file is empty.');

  // ── what is it really? (the Content-Type header and file name are never trusted)
  const image = sniffImage(bytes);
  const video = image ? null : sniffVideo(bytes);
  if (!image && !video) return fail(415, 'Only JPEG, PNG and WebP images and MP4 or MOV videos are supported.');

  const dirty = image ? imageProblem(bytes, image) : videoProblem(bytes, video!);
  if (dirty) return fail(422, dirty);
  if (image) {   // the place, the camera and the time a photo was taken are not for the feed (lib/stripmeta.ts)
    const clean = stripMetadata(bytes, image);
    if (!clean || imageProblem(clean, image)) return fail(422, 'This picture could not be cleaned of its location and camera data. Export it again and upload the new file.');
    bytes = clean;
  }

  let size: { width: number; height: number } | null = null;
  if (image) {
    if (bytes.length > MAX_IMAGE_BYTES) return fail(413, 'Images can be up to 5 MB.');
    size = imageSize(bytes, image);
    if (!size) return fail(422, 'This image file looks damaged and could not be read.');
    const problem = telegramPhotoProblem(size.width, size.height);
    if (problem) return fail(422, problem);
  } else if (bytes.length > MAX_VIDEO_BYTES) {
    return fail(413, 'Videos can be up to 20 MB (Telegram\'s limit for media sent by link).');
  }

  const kind = image ?? video!;
  const room = once && video ? await tempRoom(env, userId, bytes.length) : 'missing';
  if (room === 'full') return failCode(409, 'videos_waiting', 'You already have 300 MB of videos waiting to be sent. Try again after some of those posts have gone out.');
  const temporary = room === 'ok';
  const overQuota = temporary ? null : await checkStorageQuota(env, userId, bytes.length);   // cheaper than the content check, so it goes first
  if (overQuota) return overQuota;

  if (!modOff(env)) {
    let pics: Picture[] = [];
    if (image) pics = [{ bytes, mime: image.mime }];
    else {
      const need = framesNeeded(videoSeconds(bytes));
      if (frames.length < need) {
        return failCode(422, 'frames_required', `A video needs ${need} frames from it so we can check it for 18+ or violent content (it sent ${frames.length}). The Vane app adds them by itself; for the API, send ${need} to ${MAX_FRAMES} JPEG frames spread over the whole video in form fields named "frame" (multipart).`);
      }
      pics = frames;
    }
    const verdict = await moderateImages(env, pics);
    if (!verdict.ok) return failCode(mediaStatus(verdict.reason), mediaCode(verdict.reason), mediaMessage(verdict.reason, !image));
  }

  await bump(env, key, 3600);
  const objectKey = `${o.fileId ?? crypto.randomUUID()}.${kind.ext}`; // unguessable: the link itself is the capability
  if (temporary) await recordTemp(env, userId, objectKey, bytes.length);
  await env.MEDIA.put(objectKey, bytes, {
    httpMetadata: { contentType: kind.mime },
    customMetadata: { userId: userId },
  });
  const name = cleanFileName(fileName, `${image ? 'image' : 'video'}.${kind.ext}`);
  if (!temporary) await recordUpload(env, { userId: userId, key: objectKey, kind: image ? 'image' : 'video', contentType: kind.mime, size: bytes.length, width: size?.width, height: size?.height, name });
  const crowded = temporary ? null : await settleStorageQuota(env, userId, objectKey);   // two uploads at the same moment can both have seen the room
  if (crowded) return crowded;

  return json(
    {
      ok: true,
      kind: image ? 'image' : 'video',
      key: objectKey,
      name,
      url: `${new URL(request.url).origin}/api/media/${objectKey}`,
      size: bytes.length,
      contentType: kind.mime,
      ...(temporary ? { temporary: true } : {}),
      ...(size ?? {}),
    },
    201,
  );
}

export const onRequest: PagesFunction<Env> = async () => methodNotAllowed('POST');
