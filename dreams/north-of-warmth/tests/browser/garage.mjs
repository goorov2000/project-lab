import assert from 'node:assert/strict';
import { withGame } from './game.mjs';

await withGame(async (browser, address) => {
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  const button = name => page.getByRole('button', { name, exact: true });
  const garage = page.getByRole('heading', { name: 'Гараж', exact: true });
  const click = name => button(name).click({ force: true });
  const number = async id => Number(await page.locator(id).innerText());
  const drive = async ms => {
    await page.keyboard.down('w');
    await page.clock.runFor(ms);
    await page.keyboard.up('w');
  };
  await page.clock.install({ time: new Date('2026-01-03T08:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-03T08:00:01Z'));
  await page.goto(address);
  assert.equal(await button('Начать заезд').isVisible(), true);
  await click('Гараж');
  assert.equal(await number('#balance'), 0);
  assert.equal(await page.getByRole('button', { name: /Купить/, disabled: true }).count(), 3);
  await page.reload();
  await garage.waitFor({ timeout: 4000 });

  await click('К экспедиции');
  await click('Начать заезд');
  await drive(35000);
  await click('Следующая доставка');
  await click('Начать заезд');
  await drive(8000);
  const stockFuel = await number('#fuel');
  assert.ok(stockFuel > 0 && stockFuel < 100);
  await page.keyboard.press('Escape');
  await click('В гараж');

  const tank = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Топливный бак' }) });
  const buy = tank.getByRole('button', { name: /Купить/ });
  const price = Number((await buy.innerText()).match(/(\d+) кр\./)[1]);
  const balance = await number('#balance');
  assert.ok(balance >= price && price > 0);
  await buy.click({ force: true });
  await tank.getByText('Ступень 1 / 2').waitFor();
  assert.equal(await number('#balance'), balance - price);
  await page.reload();
  await garage.waitFor({ timeout: 4000 });
  assert.equal(await number('#balance'), balance - price);
  assert.equal(await tank.getByText('Ступень 1 / 2').isVisible(), true);

  await click('К экспедиции');
  await click('Карта маршрута');
  await page.getByRole('button', { name: /Посёлок у реки/ }).click({ force: true });
  await click('Начать заезд');
  await drive(8000);
  const upgradedFuel = await number('#fuel');
  assert.ok(upgradedFuel > stockFuel && upgradedFuel < 100, 'На том же маршруте за те же 8 секунд уходит меньшая доля увеличенного бака');
  console.log('Баланс в гараже после перезагрузки', balance - price, 'кр., бак 1 / 2. Через 8 с на втором маршруте запас составил', stockFuel, '% и', upgradedFuel, '%.');

  await page.keyboard.press('Escape');
  await click('В гараж');
  await garage.waitFor();
  const popup = page.waitForEvent('popup');
  await page.evaluate(() => { window.open(location.href); });
  const secondTab = await popup;
  const shocksButton = tab => tab.getByRole('button', { name: /Амортизаторы.*Купить/ });
  const offer = await shocksButton(page).innerText();
  assert.equal(await shocksButton(secondTab).innerText(), offer);
  const shocksPrice = Number(offer.match(/(\d+) кр\./)[1]);
  const before = await number('#balance');
  // Both drivers accept the displayed offer in one task, before either tab can refresh.
  await shocksButton(secondTab).evaluate(button => {
    const buttons = window.opener.document.querySelectorAll('button');
    const first = Array.from(buttons).find(other => other.ariaLabel === button.ariaLabel);
    first.click();
    button.click();
  });
  for (const tab of [page, secondTab]) {
    await tab.locator('#notice').filter({ hasText: /установлена ступень|изменились/ }).waitFor();
  }
  await page.reload();
  await garage.waitFor();
  assert.equal(await number('#balance'), before - shocksPrice, 'Два заказа по цене первой ступени оплачивают одну покупку');
  const shocks = page.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Амортизаторы' }) });
  assert.equal(await shocks.getByText('Ступень 1 / 2').isVisible(), true);
  console.log('Одновременная покупка амортизаторов в двух вкладках списала', shocksPrice, 'кр.');
});
