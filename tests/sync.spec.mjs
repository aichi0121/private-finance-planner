import { test, expect } from '@playwright/test';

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
  const [a,b] = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [one,two] = await Promise.all([a.newPage(),b.newPage()]);
    await Promise.all([one.goto(baseURL),two.goto(baseURL)]);
    await balance(one,'67');
    await sync(one);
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
    const {data} = await (await a.request.get(endpoint)).json();
    const writes = await Promise.all([a,b].map(context => context.request.put(endpoint,{
      headers:{Origin:baseURL}, data:{data,revision:2},
    })));
    expect(writes.map(response=>response.status()).sort()).toEqual([200,409]);
    expect((await a.request.put(endpoint,{headers:{Origin:'https://outsider.example.test'},data:{}})).status()).toBe(403);
  } finally { await Promise.all([a.close(),b.close()]); }
});
for (const [name,port] of [['未登入',8792],['非白名單身分',8793]]) {
  test(name + '無法存取首頁、HTML 路徑或同步 API', async ({request}) => {
    for (const path of ['/','/index.html','/api/sync']) {
      const response = await request.get('http://127.0.0.1:' + port + path);
      expect(response.status()).toBe(403);
      expect(await response.json()).toEqual({error:'access'});
    }
  });
}
