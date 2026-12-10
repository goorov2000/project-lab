import assert from 'node:assert/strict';
import { withGame } from './game.mjs';

async function checkRetries(page) {
  const pressButton = name => page.getByRole('button', { name, exact: true }).press('Enter');
  const reading = async id => Number(await page.locator('#' + id).innerText());
  const reason = page.locator('#overlay-title');
  const details = page.locator('#overlay-details');
  const nextRoute = page.getByRole('button', { name: /Посёлок у реки/, includeHidden: true });
  const sawmill = page.getByRole('button', { name: /Лесопилка/, includeHidden: true });
  async function checkResult(title, previousBalance) {
    await reason.waitFor({ state: 'visible' });
    assert.equal(await reason.innerText(), title);
    assert.equal(await reading('speed'), 0, 'У остановившегося фургона спидометр показывает ноль');
    const distance = await reading('distance');
    const result = await details.innerText();
    const values = /^(\d+) \/ (\d+) м · Награда \+(\d+) кр\.$/.exec(result);
    assert.ok(values, result);
    assert.equal(Number(values[1]), distance);
    assert.ok(distance > 0 && distance < Number(values[2]));
    const reward = Number(values[3]);
    assert.ok(reward > 0);
    const balance = previousBalance + reward;
    assert.equal(await reading('balance'), balance);
    assert.equal(await nextRoute.isDisabled(), true);
    assert.equal(await reading('completed'), 0);

    await pressButton('В гараж');
    assert.equal(await reading('balance'), balance);
    await pressButton('К экспедиции');
    assert.equal(await reason.innerText(), title);
    assert.equal(await details.innerText(), result);
    assert.equal(await reading('balance'), balance);
    console.log(title, '—', result, 'Баланс', balance, 'кр.');
    return { balance, distance, reward };
  }

  async function retry() {
    await pressButton('Ещё заезд');
    assert.equal(await page.getByRole('button', { name: 'Пауза', exact: true }).isVisible(), true);
    assert.equal(await sawmill.getAttribute('aria-pressed'), 'true');
    assert.equal(await reading('distance'), 0);
    assert.equal(await reading('speed'), 0);
    assert.equal(await reading('fuel'), 100);
  }

  const start = new Date('2026-01-03T08:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));

  await pressButton('Начать заезд');
  assert.equal(await reading('balance'), 0);
  await page.keyboard.down('w');
  await page.clock.runFor(4500);
  const stockFuel = await reading('fuel');
  await page.clock.runFor(18500);
  await page.keyboard.up('w');
  await page.keyboard.down('s');
  await page.clock.runFor(46000);
  await page.keyboard.up('s');
  await page.keyboard.down('w');
  await page.clock.runFor(3000);
  await page.keyboard.up('w');

  const empty = await checkResult('Топливо закончилось', 0);
  assert.equal(await reading('fuel'), 0);
  await pressButton('В гараж');
  const buyTank = page.getByRole('button', { name: /Топливный бак.*Купить/ });
  await buyTank.press('Enter');
  await page.getByText('Ступень 1 / 2', { exact: true }).waitFor();
  const afterPurchase = await reading('balance');
  await pressButton('К экспедиции');
  await retry();
  await page.keyboard.down('w');
  await page.clock.runFor(4500);
  const upgradedFuel = await reading('fuel');
  assert.ok(upgradedFuel > stockFuel && upgradedFuel < 100,
    'За тот же разгон улучшенный бак теряет меньшую долю своего запаса');
  await page.keyboard.down('ArrowLeft');
  await page.keyboard.press('Space');
  await page.clock.runFor(2500);
  await page.keyboard.up('ArrowLeft');
  await page.keyboard.up('w');
  const crash = await checkResult('Фургон перевернулся', afterPurchase);
  assert.ok(await reading('fuel') > 0);
  assert.ok(crash.distance < empty.distance && crash.reward < empty.reward);
  await retry();
  console.log('Повтор после каждого исхода — лесопилка, 0 м, полный бак. После 4,5 с газа —',
    stockFuel, '% со штатным баком и', upgradedFuel, '% с улучшенным.');
}

await withGame(async (browser, address) => {
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(address);
  await checkRetries(page);
  assert.deepEqual(errors, []);
});
