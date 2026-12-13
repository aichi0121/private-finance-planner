import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Signs a Google-shaped ID token with the throwaway key from start-worker.mjs,
// so the Worker's real RS256/JWKS verification is exercised locally.
async function signToken(mode, email) {
  const {kid, privateJwk} = JSON.parse(
    await readFile(join(tmpdir(), 'finance-planner-test-' + mode + '-key.json'), 'utf8'));
  const key = await crypto.subtle.importKey('jwk', privateJwk,
    {name:'RSASSA-PKCS1-v1_5', hash:'SHA-256'}, false, ['sign']);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = encode({alg:'RS256', kid, typ:'JWT'}) + '.' + encode({
    iss:'https://accounts.google.com', aud:'test-client-id', sub:'test-subject',
    email, email_verified:true, iat:now, exp:now + 3600,
  });
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  return unsigned + '.' + Buffer.from(signature).toString('base64url');
}

const sync = async page => {
  await page.getByRole('button',{name:'設定／備份'}).click();
  await page.getByRole('button',{name:'跨裝置同步'}).click();
};
const balance = async (page, value) => {
  await page.getByRole('button',{name:'總覽', exact:true}).click();
  await page.getByRole('button',{name:'更新實際餘額'}).click();
  await page.locator('#editor [name=balance]').fill(value);
  await page.locator('#editor button[type=submit]').click();
};
test('兩個瀏覽器工作階段同步，保留衝突資料並拒絕同時寫入', async ({browser, baseURL}) => {
  const token = await signToken('owner', 'owner@example.test');
  const [a,b] = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    await Promise.all([a,b].map(context => context.addInitScript(value => {
      sessionStorage.setItem('finance-planner-google-token', value);
    }, token)));
    const [one,two] = await Promise.all([a.newPage(),b.newPage()]);
    await Promise.all([one.goto(baseURL),two.goto(baseURL)]);
    await balance(one,'67');
    await sync(one);
    await expect(one.locator('#syncaccount')).toContainText('owner@example.test');
    one.once('dialog',d=>d.accept());
    await one.locator('#syncpush').click();
    await expect(one.locator('#syncstatus')).toHaveText('已上傳雲端版本 1');

    await sync(two);
    await expect(two.locator('#syncstatus')).toHaveText('雲端版本 1');
    two.once('dialog',d=>d.accept());
    await two.locator('#syncpull').click();
    await two.reload();
    await expect(two.locator('.metric').filter({hasText:'目前實際餘額'})).toContainText('NT$67');

    await one.locator('#editor [data-act=close]').click();
    await balance(one,'68');
    await sync(one);
    await one.locator('#syncpush').click();
    await expect(one.locator('#syncstatus')).toHaveText('已上傳雲端版本 2');

    await balance(two,'69');
    await sync(two);
    await two.locator('#syncpush').click();
    await expect(two.locator('#syncstatus')).toContainText('雲端已有新版本');
    await two.reload();
    await expect(two.locator('.metric').filter({hasText:'目前實際餘額'})).toContainText('NT$69');

    const endpoint = baseURL + '/api/sync';
    const auth = {Authorization:'Bearer ' + token};
    const {data} = await (await a.request.get(endpoint, {headers:auth})).json();
    const writes = await Promise.all([a,b].map(context => context.request.put(endpoint,{
      headers:{...auth, Origin:'https://aichi0121.github.io'}, data:{data,revision:2},
    })));
    expect(writes.map(response=>response.status()).sort()).toEqual([200,409]);
    expect(writes[0].headers()['access-control-allow-origin']).toBe('https://aichi0121.github.io');
    expect((await a.request.put(endpoint,{
      headers:{...auth, Origin:'https://outsider.example.test'}, data:{},
    })).status()).toBe(403);
    const preflight = await a.request.fetch(endpoint, {method:'OPTIONS',
      headers:{Origin:'https://aichi0121.github.io', 'Access-Control-Request-Method':'PUT'}});
    expect(preflight.status()).toBe(204);
    expect(preflight.headers()['access-control-allow-origin']).toBe('https://aichi0121.github.io');
  } finally { await Promise.all([a.close(),b.close()]); }
});
test('未登入與假 token 無法存取同步 API，首頁仍可開啟', async ({request}) => {
  for (const path of ['/','/index.html']) {
    expect((await request.get('http://127.0.0.1:8792' + path)).status()).toBe(200);
  }
  const anonymous = await request.get('http://127.0.0.1:8792/api/sync');
  expect(anonymous.status()).toBe(401);
  expect(await anonymous.json()).toEqual({error:'unauthorized'});
  const fake = await request.get('http://127.0.0.1:8792/api/sync',
    {headers:{Authorization:'Bearer not-a-real-token'}});
  expect(fake.status()).toBe(401);
});
test('非白名單 Google 帳號無法存取同步 API', async ({request}) => {
  const token = await signToken('outsider', 'outsider@example.test');
  const response = await request.get('http://127.0.0.1:8793/api/sync',
    {headers:{Authorization:'Bearer ' + token}});
  expect(response.status()).toBe(401);
  expect(await response.json()).toEqual({error:'unauthorized'});
});
