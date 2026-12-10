import assert from 'node:assert/strict';
import { withGame } from './game.mjs';

async function startRun(browser, address, viewport, touch) {
  const page = await browser.newPage({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
  await page.goto(address);
  await page.evaluate(() => document.fonts.ready);
  const start = new Date('2026-01-03T08:00:00Z');
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 1000));
  const startButton = page.getByRole('button', { name: 'Начать заезд' });
  if (touch) await startButton.tap({ force: true });
  else await startButton.click({ force: true });
  return page;
}

async function touchControls(page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const actions = { gas: 'Газ', brake: 'Тормоз', jump: 'Прыжок', up: 'Поднять нос', down: 'Опустить нос' };
  const points = {};
  const viewport = page.viewportSize();
  for (const [action, name] of Object.entries(actions)) {
    const box = await page.getByRole('button', { name, exact: true }).boundingBox();
    assert.ok(box && box.width >= 48 && box.height >= 48 && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width
      && box.y + box.height <= viewport.height, name + ' должна помещаться на экране');
    points[action] = { id: ['gas', 'brake'].includes(action) ? 1 : 2,
      x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  // Chromium releases the listed contact IDs on touchEnd, keeping the other contacts active.
  return (type, action) => session.send('Input.dispatchTouchEvent', { type, touchPoints: [points[action]] });
}

async function held(page) {
  return page.locator('#touch-pad button.held').evaluateAll(buttons =>
    buttons.map(button => button.getAttribute('aria-label')).sort());
}

const firstLog = 59;
const key = { gas: 'w', brake: 's', jump: 'Space', up: 'ArrowLeft', down: 'ArrowRight' };

async function readGauge(page, id) {
  return Number(await page.locator('#' + id).textContent());
}

async function reach(page, metres) {
  for (let elapsed = 0; elapsed < 10000; elapsed += 64) {
    if (await readGauge(page, 'distance') >= metres) return;
    await page.clock.runFor(64);
  }
  assert.fail('Фургон не доехал до ' + metres + ' м');
}

async function capture(page, profile, phase) {
  if (!process.env.CONTROL_SHOTS) return;
  await page.screenshot({ path: process.env.CONTROL_SHOTS + '/' + profile + '-' + phase + '.png', scale: 'css' });
}

async function groundCrossing(browser, address) {
  const page = await startRun(browser, address, { width: 1440, height: 900 }, false);
  await page.keyboard.down('w');
  await reach(page, firstLog - 2);
  const approach = await readGauge(page, 'speed');
  await reach(page, firstLog);
  const impact = await readGauge(page, 'speed');
  assert.ok(impact < approach / 2, 'После удара о бревно скорость заметно упала');
  await reach(page, firstLog + 10);
  const recovery = await readGauge(page, 'speed');
  assert.ok(recovery > impact, 'После удара фургон снова разгоняется');
  console.log('Клавиатура, бревно на 59 м, км/ч до удара / после / через 10 м:', approach, impact, recovery);
  await page.close();
  return approach;
}

async function jumpCrossing(browser, address, profile, viewport, touch, approach) {
  const page = await startRun(browser, address, viewport, touch);
  const send = touch ? await touchControls(page) : null;
  const press = action => touch ? send('touchStart', action) : page.keyboard.down(key[action]);
  const release = action => touch ? send('touchEnd', action) : page.keyboard.up(key[action]);
  const steer = async (previous, next, milliseconds) => {
    if (touch) {
      await send('touchMove', next);
    } else {
      await release(previous);
      await press(next);
    }
    await page.clock.runFor(milliseconds);
    if (touch) {
      const expected = next === 'up' ? 'Поднять нос' : 'Опустить нос';
      assert.deepEqual(await held(page), ['Газ', expected].sort());
    }
  };

  await press('gas');
  await reach(page, firstLog - 11);
  const initialSpeed = await readGauge(page, 'speed');
  assert.ok(initialSpeed > 35, 'Газ разогнал фургон перед прыжком');
  await capture(page, profile, 'approach');
  await press('jump');
  if (touch) assert.deepEqual(await held(page), ['Газ', 'Прыжок']);
  await page.clock.runFor(64);
  await steer('jump', 'up', 288);
  await capture(page, profile, 'up');
  await steer('up', 'down', 480);
  await capture(page, profile, 'down');
  await release('down');
  if (touch) assert.deepEqual(await held(page), ['Газ']);

  const airspeed = await readGauge(page, 'speed');
  assert.ok(await readGauge(page, 'distance') >= firstLog);
  assert.ok(airspeed > approach * .8, 'Фургон пролетел то же бревно без потери скорости от удара');
  await reach(page, firstLog + 20);
  assert.equal(await page.getByRole('button', { name: 'Пауза', exact: true }).isVisible(), true);
  await capture(page, profile, 'landing');

  // Release just the pedal while the other thumb stays down.
  await press('up');
  await release('gas');
  if (touch) assert.deepEqual(await held(page), ['Поднять нос']);
  await release('up');
  const beforeBrake = await readGauge(page, 'speed');
  await press('brake');
  await page.clock.runFor(480);
  const afterBrake = await readGauge(page, 'speed');
  assert.ok(beforeBrake - afterBrake > 10, 'Тормоз резко снижает скорость после посадки');
  await release('brake');
  if (touch) assert.deepEqual(await held(page), []);
  console.log(profile, viewport.width + '×' + viewport.height,
    'км/ч на подходе / за бревном / перед торможением / после:', initialSpeed, airspeed, beforeBrake, afterBrake);
  await page.close();
}

await withGame(async (browser, address) => {
  console.log('Chromium', browser.version());
  const approach = await groundCrossing(browser, address);
  for (const [width, height] of [[320,480], [360,520]]) {
    await jumpCrossing(browser, address, 'short-' + width, {width, height}, true, approach);
  }
  await jumpCrossing(browser, address, 'desktop', { width: 1440, height: 900 }, false, approach);
  await jumpCrossing(browser, address, 'portrait', { width: 390, height: 844 }, true, approach);
  await jumpCrossing(browser, address, 'landscape', { width: 844, height: 390 }, true, approach);
});
