/**
 * Tiger Dragon LINE Bot — Cloudflare Workers entry
 * Webhook: POST /
 */
import { verifyLineSignature } from './line/signature.js';
import { createDb } from './db/supabase.js';
import { handleTextEvent } from './router.js';

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'GET') {
      return new Response('Tiger Dragon Bot OK', { status: 200 });
    }

    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }

    const bodyText = await request.text();
    const signature = request.headers.get('x-line-signature') || '';

    const ok = await verifyLineSignature(
      bodyText,
      signature,
      env.LINE_CHANNEL_SECRET || ''
    );
    if (!ok) {
      return new Response('Invalid signature', { status: 401 });
    }

    let payload;
    try {
      payload = JSON.parse(bodyText);
    } catch {
      return new Response('Bad JSON', { status: 400 });
    }

    const events = Array.isArray(payload.events) ? payload.events : [];
    let db;
    try {
      db = createDb(env);
    } catch (e) {
      console.error('DB init failed', e);
      return new Response('DB config error', { status: 500 });
    }

    // ตอบ 200 เร็ว — ประมวลผล event (LINE ต้องการตอบเร็ว)
    const tasks = events.map(async (event) => {
      try {
        if (event.type !== 'message' || !event.message || event.message.type !== 'text') {
          return;
        }
        await handleTextEvent(env, db, event);
      } catch (err) {
        console.error('event error', err);
      }
    });

    // รอให้ logic + reply เสร็จใน request (Workers จำกัด CPU แต่ตอบ LINE ในนี้)
    ctx.waitUntil(Promise.all(tasks));
    await Promise.all(tasks);

    return new Response('OK', { status: 200 });
  },
};
