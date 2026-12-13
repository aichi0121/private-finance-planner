import html from './public/index.html';

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const reply = (body, status = 200) => Response.json(body, {status, headers});
const sizeLimit = 1_000_000;

async function readPayload(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let size = 0;
  let text = '';
  for (;;) {
    const {done, value} = await reader.read();
    if (done) return JSON.parse(text + decoder.decode());
    size += value.byteLength;
    if (size > sizeLimit) {
      await reader.cancel();
      throw new RangeError();
    }
    text += decoder.decode(value, {stream:true});
  }
}

async function sync(request, env, owner, url) {
  if (request.method === 'GET') {
    const record = await env.DB.prepare('SELECT revision, snapshot FROM snapshots WHERE owner = ?').bind(owner).first();
    return reply(record ? {revision:record.revision, data:JSON.parse(record.snapshot)} : {revision:0, data:null});
  }
  if (request.method !== 'PUT') return reply({error:'method'},405);
  if (request.headers.get('Origin') !== url.origin) return reply({error:'origin'},403);
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply({error:'format'},415);

  let payload;
  try { payload = await readPayload(request); }
  catch (error) { return reply({error:'payload'},error instanceof RangeError ? 413 : 400); }
  const {revision, data} = payload || {};
  if (!Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER ||
      data?.version !== 1 || typeof data.selected !== 'string' || !data.months ||
      !Object.hasOwn(data.months,data.selected)) return reply({error:'data'},400);

  const state = JSON.stringify(data);
  const result = revision === 0 ? await env.DB.prepare(
    'INSERT INTO snapshots (owner, revision, snapshot) VALUES (?, 1, ?) ON CONFLICT(owner) DO NOTHING'
  ).bind(owner,state).run() : await env.DB.prepare(
    'UPDATE snapshots SET revision = revision + 1, snapshot = ? WHERE owner = ? AND revision = ?'
  ).bind(state,owner,revision).run();
  return result.meta.changes === 1 ? reply({revision:revision+1}) : reply({error:'conflict'},409);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!env.ACCESS_AUD || !env.ACCESS_EMAIL || ctx.access?.aud !== env.ACCESS_AUD) return reply({error:'access'},403);
    const identity = await ctx.access.getIdentity();
    const owner = identity?.email?.trim().toLowerCase();
    if (!owner || owner !== env.ACCESS_EMAIL.trim().toLowerCase()) return reply({error:'access'},403);

    if (url.pathname === '/api/sync') return sync(request, env, owner, url);
    if (['/','/index.html'].includes(url.pathname) && ['GET','HEAD'].includes(request.method)) {
      return new Response(request.method === 'HEAD' ? null : html, {
        headers: {...headers, 'Content-Type':'text/html; charset=utf-8'},
      });
    }
    return new Response(null, {status:404, headers});
  },
};
