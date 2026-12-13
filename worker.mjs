import html from './public/index.html';

const CSP = "default-src 'none'; script-src 'unsafe-inline' https://accounts.google.com; style-src 'unsafe-inline' https://accounts.google.com; img-src 'self' data: https://lh3.googleusercontent.com; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com https://private-finance-planner.aichi0121-courses.workers.dev; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Content-Security-Policy': CSP,
};
const DEFAULT_ALLOWED_ORIGINS = [
  'https://aichi0121.github.io',
  'https://private-finance-planner.aichi0121-courses.workers.dev',
];
// ALLOWED_ORIGINS env (comma-separated) exists for local tests only;
// production bindings do not set it, so the defaults above apply.
const allowedOrigins = env => new Set(
  env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(',').map(value => value.trim()).filter(Boolean)
                      : DEFAULT_ALLOWED_ORIGINS);
const sizeLimit = 1_000_000;

function corsHeaders(origin, origins) {
  if (!origin || !origins.has(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}
const reply = (body, status = 200, origin = null, origins = new Set()) =>
  Response.json(body, {status, headers: {...headers, ...corsHeaders(origin, origins)}});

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

// --- Google ID token verification ---
let jwksCache = {keys: null, expires: 0};

async function fetchJwks(env) {
  const url = env.GOOGLE_JWKS_URL || 'https://www.googleapis.com/oauth2/v3/certs';
  const response = await fetch(url);
  if (!response.ok) throw Error('jwks');
  const data = await response.json();
  const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('Cache-Control') || '')?.[1]) || 3600;
  jwksCache = {keys: data.keys || [], expires: Date.now() + maxAge * 1000};
  return jwksCache.keys;
}

async function signingKey(env, kid) {
  let keys = (jwksCache.keys && Date.now() < jwksCache.expires) ? jwksCache.keys : await fetchJwks(env);
  let jwk = keys.find(key => key.kid === kid);
  if (!jwk) {
    keys = await fetchJwks(env);
    jwk = keys.find(key => key.kid === kid);
  }
  if (!jwk) return null;
  return crypto.subtle.importKey('jwk', jwk, {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}, false, ['verify']);
}

const b64urlToBytes = value => {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
};
const b64urlToJson = value => JSON.parse(new TextDecoder().decode(b64urlToBytes(value)));

// Returns the verified owner email, or null when the token is not acceptable.
async function verifyGoogleToken(request, env) {
  try {
    const clientId = env.GOOGLE_CLIENT_ID;
    const allowedEmail = (env.ALLOWED_EMAIL || env.ACCESS_EMAIL || '').trim().toLowerCase();
    if (!clientId || !allowedEmail) return null;
    const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') || '');
    if (!match) return null;
    const [headerPart, payloadPart, signaturePart, ...rest] = match[1].trim().split('.');
    if (!headerPart || !payloadPart || !signaturePart || rest.length) return null;
    const header = b64urlToJson(headerPart);
    if (header.alg !== 'RS256' || !header.kid) return null;
    const key = await signingKey(env, header.kid);
    if (!key) return null;
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5', key, b64urlToBytes(signaturePart),
      new TextEncoder().encode(headerPart + '.' + payloadPart));
    if (!valid) return null;
    const claims = b64urlToJson(payloadPart);
    const now = Math.floor(Date.now() / 1000);
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(claims.iss)) return null;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(clientId)) return null;
    if (!Number.isFinite(claims.exp) || claims.exp <= now) return null;
    if (claims.email_verified !== true && claims.email_verified !== 'true') return null;
    const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : '';
    if (!email || email !== allowedEmail) return null;
    return email;
  } catch {
    return null;
  }
}

async function sync(request, env, owner, origin, origins) {
  if (request.method === 'GET') {
    const record = await env.DB.prepare('SELECT revision, snapshot FROM snapshots WHERE owner = ?').bind(owner).first();
    return reply(record ? {revision:record.revision, data:JSON.parse(record.snapshot)} : {revision:0, data:null}, 200, origin, origins);
  }
  if (request.method !== 'PUT') return reply({error:'method'}, 405, origin, origins);
  if (origin && !origins.has(origin)) return reply({error:'origin'}, 403, origin, origins);
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return reply({error:'format'}, 415, origin, origins);

  let payload;
  try { payload = await readPayload(request); }
  catch (error) { return reply({error:'payload'}, error instanceof RangeError ? 413 : 400, origin, origins); }
  const {revision, data} = payload || {};
  if (!Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER ||
      data?.version !== 1 || typeof data.selected !== 'string' || !data.months ||
      !Object.hasOwn(data.months,data.selected)) return reply({error:'data'}, 400, origin, origins);

  const state = JSON.stringify(data);
  const result = revision === 0 ? await env.DB.prepare(
    'INSERT INTO snapshots (owner, revision, snapshot) VALUES (?, 1, ?) ON CONFLICT(owner) DO NOTHING'
  ).bind(owner,state).run() : await env.DB.prepare(
    'UPDATE snapshots SET revision = revision + 1, snapshot = ? WHERE owner = ? AND revision = ?'
  ).bind(state,owner,revision).run();
  return result.meta.changes === 1 ? reply({revision:revision+1}, 200, origin, origins) : reply({error:'conflict'}, 409, origin, origins);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');

    if (url.pathname === '/api/sync') {
      const origins = allowedOrigins(env);
      if (request.method === 'OPTIONS') {
        if (!origin || !origins.has(origin)) return reply({error:'origin'}, 403, origin, origins);
        return new Response(null, {status: 204, headers: {...headers, ...corsHeaders(origin, origins)}});
      }
      const owner = await verifyGoogleToken(request, env);
      if (!owner) return reply({error:'unauthorized'}, 401, origin, origins);
      return sync(request, env, owner, origin, origins);
    }
    if (['/','/index.html'].includes(url.pathname) && ['GET','HEAD'].includes(request.method)) {
      return new Response(request.method === 'HEAD' ? null : html, {
        headers: {...headers, 'Content-Type':'text/html; charset=utf-8'},
      });
    }
    return new Response(null, {status:404, headers});
  },
};
