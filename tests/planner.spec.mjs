import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const month = '2032-01';
const nav = (p, name) => p.locator('#nav').getByRole('button', { name, exact: true }).click();
const act = (p, key) => p.locator('button[data-act="' + key + '"]').click();
const field = (p, name) => p.locator('#editor [name="' + name + '"]');
const save = p => p.locator('#editor button[type=submit]').click();
async function balance(p, amount) {
  await nav(p, '總覽');
  await expect(p.locator('.metric').filter({ hasText: '目前實際餘額' })).toContainText('NT$' + amount);
}
test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  await page.clock.setFixedTime(new Date('2032-01-01T01:00:00Z'));
  await page.goto('/');
});
test('預約取消、登記收入、更正與重載', async ({ page: p }) => {
  await act(p, 'balance');
  await field(p, 'balance').fill('100');
  await save(p);
  await nav(p, '排班日曆');
  const day = p.locator('.cal [data-day="2"]');
  await day.click();
  await field(p, 'status').selectOption('booked');
  await field(p, 'expected').fill('30');
  await save(p);
  await act(p, 'copy');
  await expect(p.locator('#copytext')).toHaveValue(/12-20（結束）/);
  await act(p, 'close');
  await day.click();
  await field(p, 'status').selectOption('rest');
  await save(p);
  await expect(p.locator('.metric').filter({ hasText: '剩餘排班' })).toContainText('0 天');
  await day.click();
  await field(p, 'status').selectOption('done');
  await field(p, 'actual').fill('20');
  await save(p);
  await day.click();
  await field(p, 'actual').fill('25');
  await field(p, 'addcash').check();
  await save(p);
  await p.reload();
  await balance(p, '125');
});
test('帳單預留與付款、生活支出、債務與存款', async ({ page: p }) => {
  await act(p, 'balance');
  await field(p, 'balance').fill('100');
  await save(p);
  await nav(p, '帳單清單');
  await act(p, 'addbill');
  await field(p, 'name').fill('測試還款');
  await field(p, 'amount').fill('30');
  await save(p);
  await p.locator('[data-bill]').selectOption('reserved');
  await balance(p, '100');
  await nav(p, '帳單清單');
  await p.locator('[data-bill]').selectOption('paid');
  await act(p, 'close');
  await expect(p.locator('[data-bill]')).toHaveValue('reserved');
  await p.locator('[data-bill]').selectOption('paid');
  await save(p);
  await balance(p, '70');
  await nav(p, '生活預算');
  await act(p, 'addexp');
  await field(p, 'name').fill('測試支出');
  await field(p, 'amount').fill('10');
  await save(p);
  await p.locator('[data-exp]').click();
  await field(p, 'amount').fill('12');
  await save(p);
  await balance(p, '58');
  await nav(p, '設定／備份');
  for (const [name, value] of Object.entries({loanTarget: '200', loanSaved: '40', savings: '15'})) {
    await p.locator('#settingsform [name="' + name + '"]').fill(value);
  }
  await p.getByRole('button', { name: '儲存設定' }).click();
  await p.reload();
  await nav(p, '設定／備份');
  await expect(p.getByText('學貸準備進度 NT$40 / NT$200')).toBeVisible();
  await expect(p.getByText('個人存款 NT$15')).toBeVisible();
});
test('休紅跨月、JSON 下載與匯入、手機版重載', async ({ page: p }) => {
  await p.setViewportSize({width: 390, height: 844});
  await nav(p, '排班日曆');
  await act(p, 'period');
  await field(p, 'start').fill('31');
  await field(p, 'length').fill('2');
  await save(p);
  await expect(p.locator('.cal [data-day="31"]')).toContainText('休紅');
  await p.locator('#month').fill('2032-02');
  await expect(p.locator('.cal [data-day="1"]')).toContainText('休紅');
  await nav(p, '設定／備份');
  const pending = p.waitForEvent('download');
  await act(p, 'export');
  const backup = JSON.parse(await readFile(await (await pending).path(), 'utf8'));
  expect(backup.version).toBe(1);
  expect(backup.months[month].days[31].red).toBe(true);
  const context = await p.context().browser().newContext();
  try {
    const q = await context.newPage();
    await q.goto(p.url());
    q.once('dialog', d => d.accept());
    await q.locator('#importfile').setInputFiles({
      name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup))
    });
    await expect(q.locator('#month')).toHaveValue('2032-02');
    await q.reload();
    await nav(q, '排班日曆');
    await expect(q.locator('.cal [data-day="1"]')).toContainText('休紅');
  } finally { await context.close(); }
});
test('新月份拒絕空白並將固定帳單到期日限制在月底', async ({ page: p }) => {
  await nav(p, '帳單清單');
  await act(p, 'addbill');
  await field(p, 'name').fill('房租');
  await field(p, 'date').fill('2032-01-31');
  await save(p);
  await nav(p, '設定／備份');
  await act(p, 'newmonth');
  await field(p, 'month').fill('');
  await save(p);
  await expect(p.locator('#editor')).toBeVisible();
  await field(p, 'month').fill('2032-02');
  await save(p);
  await nav(p, '帳單清單');
  await expect(p.getByText('2032-02-29')).toBeVisible();
});
test('MOZE CSV 預覽、金額與重複匯入防護', async ({ page: p }) => {
  await nav(p, '設定／備份');
  const csv = '\uFEFF帳戶,幣種,記錄類型,金額,手續費,折扣,名稱,日期\r\n' +
    '測試,TWD,支出,-12.50,1,2,"標題, ""測試""",2031/12/31\r\n' +
    '測試,TWD,轉出,-9,,,轉出,2032/01/01\r\n' +
    '測試,TWD,支出,-15,,,未來,2032/02/01\r\n' +
    '測試,USD,收入,20,,,外幣,2032/01/01\r\n';
  const select = async () => {
    await act(p, 'moze');
    await p.locator('#mozefile').setInputFiles({ name: 'fixture.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  };
  await select();
  await expect(p.locator('#mozepreview')).toContainText('可匯入 3 筆 · 重複 0 筆 · 略過 1 筆');
  await expect(p.locator('#mozepreview')).toContainText('標題, "測試"');
  await expect(p.locator('#mozepreview')).toContainText('NT$11.5');
  await expect(p.locator('#mozepreview')).toContainText('待付／未來支出');
  await save(p);
  await balance(p, '0');
  await p.reload();
  await nav(p, '設定／備份');
  await select();
  await expect(p.locator('#mozepreview')).toContainText('可匯入 0 筆 · 重複 3 筆 · 略過 1 筆');
  await expect(p.getByRole('button', { name: '確認匯入' })).toBeDisabled();
});
test('跨月統計分開計算手動帳與 MOZE，並依月份篩選', async ({ page: p }) => {
  await nav(p, '設定／備份');
  await p.locator('[name=otherIncome]').fill('40');
  await p.getByRole('button', { name: '儲存設定' }).click();
  await act(p, 'moze');
  const csv = '日期,記錄類型,金額,名稱\n2031/12/30,收入,24,測試收入\n2031/12/31,支出,-12,測試支出\n2031/12/31,退款,2,測試退款\n2031/12/31,轉入,9,測試轉帳\n2032/01/31,支出,-5,測試未來支出\n';
  await p.locator('#mozefile').setInputFiles({ name: 'fixture.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(p.locator('#mozepreview')).toContainText('可匯入 5 筆');
  await save(p);
  await nav(p, '跨月統計');
  const numbers = row => row.locator('td').allTextContents();
  expect(await numbers(p.locator('tfoot tr'))).toEqual(['NT$0','NT$40','NT$0','NT$0','NT$0','NT$0','NT$0']);
  await p.locator('#statsSpending').selectOption('moze');
  expect(await numbers(p.getByRole('row').filter({hasText:'2031-12'}))).toEqual(
    ['NT$0','NT$0','NT$0','NT$0','NT$0','NT$0','NT$10']);
  expect(await numbers(p.locator('tfoot tr'))).toEqual(
    ['NT$0','NT$40','NT$0','NT$0','NT$0','NT$0','NT$10']);
  await p.locator('#statsFrom').selectOption('2032-01');
  await expect(p.getByRole('row').filter({hasText:'2031-12'})).toHaveCount(0);
  await expect(p.locator('tfoot')).toContainText('NT$40');
  await expect(p.locator('tfoot')).not.toContainText('NT$24');
});

test('自動備份、另一裝置載入及保留衝突', async ({page, browser, baseURL}) => {
  let remote = {revision:0,data:null};
  let writes = 0;
  const owner = 'owner@example.test';
  const token = 'fixture.' + Buffer.from(JSON.stringify({email:owner})).toString('base64url') + '.fixture';
  async function connect(context) {
    await context.addInitScript(({token,owner}) => {
      sessionStorage.setItem('finance-planner-google-token', token);
    }, {token,owner});
    await context.route('**/api/sync', async route => {
      const request = route.request();
      if (request.method() === 'GET') return route.fulfill({json:remote});
      const payload = request.postDataJSON();
      if (payload.revision !== remote.revision) return route.fulfill({status:409,json:{}});
      remote = {revision:remote.revision+1,data:payload.data};
      writes++;
      return route.fulfill({json:{revision:remote.revision}});
    });
  }
  async function change(p,value) {
    await act(p,'balance');
    await field(p,'balance').fill(value);
    await save(p);
  }
  await connect(page.context());
  await page.reload();
  await change(page,'64');
  await expect.poll(() => writes).toBe(1);
  const device = await browser.newContext();
  try {
    await connect(device);
    const other = await device.newPage();
    await other.goto(baseURL);
    await balance(other,'64');
    await change(page,'65');
    await expect.poll(() => writes).toBe(2);
    await change(other,'66');
    await nav(other,'設定／備份');
    await act(other,'sync');
    await expect(other.locator('#autostatus')).toContainText('已顯示雲端帳簿');
    const pending = other.waitForEvent('download');
    await other.locator('#recovery').click();
    const copy = JSON.parse(await readFile(await (await pending).path(),'utf8'));
    expect(copy.months[copy.selected].balance).toBe(66);
    await act(other,'close');
    await balance(other,'65');
    expect(writes).toBe(2);
  } finally { await device.close(); }
});

test('帳單總計包含已付與未付，分期複製至次月後遞增', async ({page:p}) => {
  await nav(p,'帳單清單');
  await act(p,'addbill');
  await field(p,'name').fill('測試分期');
  await field(p,'amount').fill('25');
  await field(p,'installment').fill('2');
  await field(p,'installments').fill('3');
  await save(p);
  await act(p,'addbill');
  await field(p,'name').fill('測試已付');
  await field(p,'amount').fill('15');
  await field(p,'status').selectOption('paid');
  await save(p);
  await expect(p.locator('.metric').filter({hasText:'本月帳單總計'})).toContainText('NT$40');
  await p.reload();
  await nav(p,'帳單清單');
  await expect(p.getByText(/第 2／3 期/)).toBeVisible();
  await nav(p,'設定／備份');
  await act(p,'newmonth');
  await field(p,'month').fill('2032-02');
  await save(p);
  await nav(p,'帳單清單');
  await expect(p.getByText(/第 3／3 期/)).toBeVisible();
  await nav(p,'設定／備份');
  await act(p,'newmonth');
  await field(p,'month').fill('2032-03');
  await save(p);
  await nav(p,'帳單清單');
  await expect(p.getByText('測試分期')).toHaveCount(0);
});

test('MOZE 主類別可加總，手填拆分取代同名類別且重載保留', async ({page:p}) => {
  await nav(p,'設定／備份');
  await act(p,'moze');
  const csv = '日期,記錄類型,金額,主類別,子類別\n2032/01/01,支出,-30,購物,用品\n2032/01/01,支出,-10,購物,配件\n';
  await p.locator('#mozefile').setInputFiles({name:'fixture.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
  await expect(p.locator('#mozepreview')).toContainText('可匯入 2 筆');
  await save(p);
  await nav(p,'跨月統計');
  await p.locator('details summary').filter({hasText:'其他開銷'}).click();
  await expect(p.locator('details .item').filter({hasText:'購物'})).toContainText('NT$40');
  await p.getByRole('button',{name:'編輯支出分類',exact:true}).click();
  let lines = p.locator('#breakdownrows > div');
  await lines.nth(0).locator('input[type=text]').fill('購物');
  await lines.nth(0).locator('select').selectOption('固定開銷（含分期）');
  await lines.nth(0).locator('input[type=number]').fill('15');
  await p.locator('#addbreakdown').click();
  await lines.nth(1).locator('input[type=text]').fill('購物');
  await lines.nth(1).locator('input[type=number]').fill('25');
  await p.locator('#addbreakdown').click();
  await lines.nth(2).locator('input[type=text]').fill('測試債務');
  await lines.nth(2).locator('select').selectOption('借還款待還');
  await lines.nth(2).locator('input[type=number]').fill('60');
  await save(p);
  await p.reload();
  await nav(p,'跨月統計');
  await p.locator('details summary').filter({hasText:'其他開銷'}).click();
  await expect(p.locator('details summary').filter({hasText:'固定開銷已付'})).toContainText('NT$15');
  await expect(p.locator('details summary').filter({hasText:'其他開銷'})).toContainText('NT$25');
  await expect(p.locator('details summary').filter({hasText:'借還款待還'})).toContainText('NT$60');
});

test('無 MOZE 支出時自動帶入固定已付款，分類可直接調整', async ({page:p}) => {
  await nav(p,'帳單清單');
  await act(p,'addbill');
  await field(p,'name').fill('測試房租');
  await field(p,'amount').fill('50');
  await field(p,'status').selectOption('paid');
  await save(p);
  await nav(p,'跨月統計');
  await expect(p.getByRole('button',{name:'編輯支出分類',exact:true})).toBeVisible();
  await p.locator('details summary').filter({hasText:'固定開銷已付'}).click();
  await expect(p.locator('details summary').filter({hasText:'固定開銷已付'})).toContainText('NT$50');
  await p.getByRole('button',{name:'調整',exact:true}).click();
  await expect(p.locator('#breakdownrows input[type=number]')).toHaveValue('50');
  await p.locator('#breakdownrows select').selectOption('其他開銷');
  await save(p);
  await p.locator('details summary').filter({hasText:'其他開銷'}).click();
  await expect(p.locator('details summary').filter({hasText:'其他開銷'})).toContainText('NT$50');
});

test('待付分期與待還債務各自計入月統計', async ({page:p}) => {
  await nav(p,'帳單清單');
  for (const [name, amount, debt] of [['測試分期','25',false],['測試債務','50',true]]) {
    await act(p,'addbill');
    await field(p,'name').fill(name);
    await field(p,'amount').fill(amount);
    if (debt) await field(p,'isDebt').selectOption('yes');
    await save(p);
  }
  await nav(p,'跨月統計');
  await expect(p.locator('summary').filter({hasText:'固定開銷待付'})).toContainText('NT$25');
  await expect(p.locator('summary').filter({hasText:'借還款待還'})).toContainText('NT$50');
});

test('收入情境只計每日假設乘以剩餘排班天數', async ({page:p}) => {
  await nav(p,'設定／備份');
  await p.locator('[name=daily]').fill('100');
  await p.getByRole('button',{name:'儲存設定'}).click();
  await nav(p,'排班日曆');
  await p.locator('[data-day="1"]').click();
  await field(p,'status').selectOption('done');
  await field(p,'actual').fill('300');
  await save(p);
  for (const day of [2,3]) {
    await p.locator(`[data-day="${day}"]`).click();
    await field(p,'status').selectOption('work');
    await save(p);
  }
  const scenario = p.locator('section').filter({has:p.getByRole('heading',{name:'收入情境試算'})});
  await expect(scenario.getByText('後續每日 NT$100 × 2 天')).toBeVisible();
  await expect(scenario.getByText('NT$200',{exact:true})).toBeVisible();
  await expect(p.locator('.metric').filter({hasText:'預計總收入'})).toContainText('NT$500');
});
