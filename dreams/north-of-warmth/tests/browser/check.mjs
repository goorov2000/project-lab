import assert from 'node:assert/strict';
import { withGame } from './game.mjs';
import { checkStormSnow } from './weather.mjs';
import { routes } from '../../public/engine.mjs';

const errors = [];

async function openPage(browser, address, options) {
  const page = await browser.newPage(options);
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname); });
  await page.goto(address);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function startClock(page) {
  const start = new Date('2026-01-03T08:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
}

async function click(page, name) {
  await page.getByRole('button', { name, exact: true }).click({ force: true });
}

async function litWindowsVisible(page) {
  return page.locator('#scene').evaluate(canvas => {
    const { width, height } = canvas;
    const rect = canvas.getBoundingClientRect();
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    // Search ahead of the finished van, below the skyline, for warm window panes.
    let warmPixels = 0;
    for (let y = Math.floor(height * .34); y < height * .9; y++) {
      for (let x = Math.ceil(width * .35); x < width * .75; x++) {
        const offset = 4 * (y * width + x);
        if (pixels[offset] < 249 || Math.abs(pixels[offset+1]-220) > 5 || Math.abs(pixels[offset+2]-133) > 5) continue;
        const visible = document.elementFromPoint(rect.left + (x + .5) * rect.width / width,
          rect.top + (y + .5) * rect.height / height);
        if (visible === canvas) warmPixels++;
        if (warmPixels >= 6) return true;
      }
    }
    return false;
  });
}

async function retryGraphics(browser,address) {
  const page = await openPage(browser,address,{viewport:{width:320,height:480},isMobile:true,hasTouch:true});
  await page.addInitScript(() => Object.defineProperty(window,'localStorage',{get:() => { throw Error('Test storage unavailable'); }}));
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  await page.route('**/assets/expedition-van.webp',async request => { await delayed; await request.abort(); });
  await page.reload({waitUntil:'domcontentloaded'});
  assert.equal(await page.locator('#start').isDisabled(),true);
  release();
  await page.getByRole('button',{name:'Повторить загрузку'}).waitFor();
  assert.equal(await page.locator('#fuel').textContent(),'100');
  await page.unroute('**/assets/expedition-van.webp');
  await click(page,'Повторить загрузку');
  await click(page,'Начать заезд');
  assert.equal(await page.locator('#notice').isVisible(),false);
  assert.equal(await page.locator('#stage').getAttribute('data-mode'),'playing');
  await page.close();
}

async function desktop(browser, address) {
  const page = await openPage(browser, address, { viewport: { width: 1440, height: 980 } });
  await click(page, 'Карта маршрута');
  const cards = page.locator('.route-card');
  assert.equal(await cards.nth(0).isEnabled(), true);
  assert.equal(await cards.nth(1).isDisabled(), true);
  assert.equal(await cards.nth(2).isDisabled(), true);
  await click(page, 'Закрыть карту');
  await click(page, 'Управление');
  assert.equal(await page.getByRole('dialog').isVisible(), true);
  await click(page, 'Закрыть');
  await startClock(page);
  await click(page, 'Начать заезд');
  await page.keyboard.down('w');
  await page.clock.runFor(2800);
  assert.ok(Number(await page.locator('#distance').textContent()) >= 10);
  await page.keyboard.press('Escape');
  const stopped = await page.locator('#distance').textContent();
  await page.clock.runFor(500);
  assert.equal(await page.locator('#distance').textContent(), stopped);
  await page.keyboard.up('w');
  await click(page, 'Продолжить');

  const strongestWind = [];
  for (const [index, route] of routes.entries()) {
    if (index > 0) await click(page, 'Начать заезд');
    assert.equal(await page.locator('#weather-name').textContent(), route.weather);
    if (index === 2) await checkStormSnow(page);
    const previousBalance = Number(await page.locator('#balance').textContent());
    await page.keyboard.down('w');
    const directions = new Set();
    let peak = 0;
    let nextLog = 0;
    let sawApproach = false;
    let arrow;
    for (let t = 0; t < 48000; t += 250) {
      const mode = await page.locator('#stage').getAttribute('data-mode');
      if (mode === 'result') break;
      const direction = await page.locator('#wind-arrow').textContent();
      const wind = Number(await page.locator('#wind').textContent());
      directions.add(direction);
      peak = Math.max(peak, wind);
      const correction = wind >= 5 ? (direction === '←' ? 'ArrowLeft' : 'ArrowRight') : undefined;
      if (correction !== arrow) {
        if (arrow) await page.keyboard.up(arrow);
        if (correction) await page.keyboard.down(correction);
        arrow = correction;
      }
      const distance = Number(await page.locator('#distance').textContent());
      if (!sawApproach && route.length - distance < 12) {
        assert.equal(await litWindowsVisible(page), false, 'До финиша окна остаются тёмными');
        sawApproach = true;
      }
      const speed = Number(await page.locator('#speed').textContent()) / 3.6;
      if (nextLog < route.logs.length && route.logs[nextLog] - distance <= Math.max(4, speed * .74)) {
        await page.keyboard.press('Space');
        nextLog++;
      }
      await page.clock.runFor(250);
    }
    await page.keyboard.up('w');
    if (arrow) await page.keyboard.up(arrow);
    await page.waitForFunction(() => document.querySelector('#stage').dataset.mode === 'result', { }, { polling: 50, timeout: 5000 });
    assert.equal(Number(await page.locator('#distance').textContent()), route.length);
    assert.equal(Number(await page.locator('#completed').textContent()), index + 1);
    strongestWind.push(peak);
    if (index === 0) assert.deepEqual([...directions], ['']);
    else assert.ok(directions.has('←') && directions.has('→'));
    assert.ok(sawApproach);
    assert.ok(await litWindowsVisible(page), 'На финише виден тёплый свет в окнах ' + route.name);
    const fuel = Number(await page.locator('#fuel').textContent());
    assert.ok(fuel > 0 && fuel < 100);
    const balance = Number(await page.locator('#balance').textContent());
    const details = await page.locator('#overlay-details').innerText();
    assert.match(details, new RegExp('Награда \\+' + (balance - previousBalance) + ' кр'));
    assert.match(details, /премия за доставку \+[1-9]\d* кр/i);
    assert.equal(await page.locator('#overlay-title').textContent(),
      index === 2 ? 'Север снова в тепле' : 'Доставка выполнена');
    if (index === 2) assert.match(await page.locator('#overlay-route').innerText(), /экспедиция завершена/i);
    assert.equal(await page.locator('.speedometer').isVisible(), false);
    await click(page, 'В гараж');
    await click(page, 'К экспедиции');
    assert.equal(Number(await page.locator('#balance').textContent()), balance);
    for (let i = 0; i < routes.length; i++) {
      assert.equal(await cards.nth(i).isEnabled(), i <= index + 1);
    }
    console.log('Доставка', index + 1, '—', details, 'Остаток топлива', fuel + '%.');
    if (index + 1 < routes.length) await click(page, 'Следующая доставка');
  }

  assert.equal(strongestWind[0], 0);
  assert.ok(strongestWind[1] > 0 && strongestWind[2] > strongestWind[1]);
  await click(page, 'В гараж');
  const balance = Number(await page.locator('#balance').textContent());
  await page.getByRole('button', { name: /Топливный бак.*Купить/ }).click({ force: true });
  await page.locator('.part').first().getByText('Ступень 1 / 2', { exact: true }).waitFor();
  assert.equal(Number(await page.locator('#balance').textContent()), balance - 28);
  assert.match(await page.locator('.part').first().textContent(), /Ступень 1 \/ 2/);
  await page.reload();
  await page.waitForSelector('#garage:not([hidden])', { timeout: 4000 });
  assert.equal(Number(await page.locator('#balance').textContent()), balance - 28);
  assert.match(await page.locator('.part').first().textContent(), /Ступень 1 \/ 2/);
  await click(page, 'К экспедиции');
  assert.equal(Number(await page.locator('#completed').textContent()), 3);
  await click(page, 'Карта маршрута');
  assert.equal(await page.getByRole('button', {name: /Метеостанция/}).isEnabled(), true);
  await page.close();
  console.log('ПК — клавиатура, пауза, все три маршрута, гараж и сохранение после перезагрузки');
}

async function touchPoint(page, action, id) {
  const box = await page.locator('[data-control="' + action + '"]').boundingBox();
  assert.ok(box, action + ' видна');
  return { id, x: box.x + box.width / 2, y: box.y + box.height / 2, radiusX: 3, radiusY: 3 };
}

async function mobile(browser, address, viewport, landscape) {
  const page = await openPage(browser, address, { viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
  const originalScene = await page.locator('#scene').boundingBox();
  await startClock(page);
  await click(page, 'Начать заезд');
  const session = await page.context().newCDPSession(page);
  const input = (type, touchPoints) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const gas = await touchPoint(page, 'gas', 0);
  const jump = await touchPoint(page, 'jump', 1);
  const up = await touchPoint(page, 'up', 1);
  const brake = await touchPoint(page, 'brake', 0);
  for (const point of [gas, jump, up, brake, await touchPoint(page, 'down', 1)]) {
    assert.ok(point.y > 0 && point.y < viewport.height && point.x < viewport.width, 'Кнопка помещается на экране');
  }

  await input('touchStart', [gas]);
  await page.clock.runFor(3800);
  const speed = Number(await page.locator('#speed').textContent());
  assert.ok(speed > 18);
  await input('touchEnd', []);
  await input('touchStart', [brake]);
  await page.clock.runFor(450);
  assert.ok(Number(await page.locator('#speed').textContent()) < speed);
  await input('touchEnd', []);
  await input('touchStart', [gas]);
  await page.clock.runFor(700);
  await input('touchStart', [gas, jump]);
  await page.clock.runFor(100);
  await input('touchEnd', [jump]);
  await input('touchStart', [gas, up]);
  assert.equal(await page.locator('.held').count(), 2);
  await page.clock.runFor(2300);
  await input('touchEnd', []);
  assert.equal(await page.locator('#overlay-title').textContent(), 'Фургон перевернулся');
  assert.ok(Number(await page.locator('#balance').textContent()) > 0);
  assert.deepEqual(await page.locator('#scene').boundingBox(), originalScene);
  await click(page,'Карта маршрута');
  assert.ok(await page.getByRole('dialog',{name:'Карта маршрута'}).isVisible());
  await click(page,'Закрыть карту');
  await click(page, 'Ещё заезд');
  assert.equal(Number(await page.locator('#fuel').textContent()), 100);
  if (landscape || viewport.width <= 360) {
    await input('touchStart', [await touchPoint(page, 'gas', 0)]);
    await page.clock.runFor(35000);
    await input('touchEnd', []);
    const title = page.getByRole('heading', { name: 'Доставка выполнена' });
    const details = page.locator('#overlay-details');
    const next = page.getByRole('button', { name: 'Следующая доставка' });
    const garage = page.getByRole('button', { name: 'В гараж' });
    assert.match(await details.innerText(), /395 \/ 395 м · Награда \+125 кр/);
    for (const element of [title, details, next, garage]) {
      const box = await element.boundingBox();
      assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width
        && box.y + box.height <= viewport.height, (await element.innerText()) + ' видно на финише без прокрутки');
    }
    assert.ok(await litWindowsVisible(page), 'Свет в окнах виден одновременно с наградой и кнопками');
    await next.tap();
    await click(page, 'Карта маршрута');
    assert.equal(await page.getByRole('button', { name: /Посёлок у реки/ }).getAttribute('aria-pressed'), 'true');
    console.log(viewport.width+' × '+viewport.height+' — после финиша видны свет, дистанция, награда и обе кнопки. Открыта следующая доставка.');
  }
  console.log(landscape ? 'Телефон горизонтально' : 'Телефон вертикально', '— газ, тормоз, прыжок с наклоном, авария, награда и повтор');
  await page.close();
}

await withGame(async (browser, address) => {
  await retryGraphics(browser,address);
  await desktop(browser, address);
  await mobile(browser, address, { width: 320, height: 480 }, false);
  await mobile(browser, address, { width: 390, height: 844 }, false);
  await mobile(browser, address, { width: 844, height: 390 }, true);
  assert.deepEqual(errors, []);
  console.log('Ошибки JavaScript и HTTP — 0');
});
