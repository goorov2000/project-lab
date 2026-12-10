import assert from 'node:assert/strict';
import { withGame } from './game.mjs';
import { routes } from '../../public/engine.mjs';

// Compare two drivers reaching the pass with the same tank and the same weather.
async function drive(browser, address, controlled) {
  const page = await browser.newPage({viewport:{width:844,height:390},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  await page.addInitScript(() => {
    localStorage.setItem('north-of-warmth.progress.v1', JSON.stringify({
      credits:0,unlocked:2,upgrades:{tank:1},delivered:[true,true,false]
    }));
  });
  await page.goto(address);
  await page.getByRole('button',{name:'К экспедиции'}).tap();
  const clockStart = new Date('2026-03-01T10:00:00Z');
  await page.clock.install({time:clockStart});
  await page.clock.pauseAt(new Date(+clockStart+1000));
  await page.getByRole('button',{name:'Начать заезд'}).tap({force:true});
  const cdp = await page.context().newCDPSession(page);
  const buttons = {};
  for (const action of ['gas','jump','up','down']) {
    const box = await page.locator('[data-control="'+action+'"]').boundingBox();
    buttons[action] = {id:action === 'gas' ? 1 : 2,x:box.x+box.width/2,y:box.y+box.height/2};
  }
  const touch = (type,action) => cdp.send('Input.dispatchTouchEvent',{type,touchPoints:[buttons[action]]});
  let right = null;
  async function thumb(action) {
    if (action === right) return;
    if (action) await touch(right ? 'touchMove' : 'touchStart',action);
    else await touch('touchEnd',right);
    right = action;
  }
  await touch('touchStart','gas');
  let next = 0;
  let lowFuel = false;
  for (let t=0;t<50000;t+=160) {
    const info = await page.evaluate(() => {
      const reading = id => Number(document.getElementById(id).textContent);
      return {
        done:document.getElementById('stage').dataset.mode === 'result',
        x:reading('distance'),v:reading('speed')/3.6,
        wind:reading('wind')*(document.getElementById('wind-arrow').textContent === '←' ? -1 : 1),
        low:document.getElementById('fuel-alert').getClientRects().length > 0
      };
    });
    lowFuel ||= info.low;
    if (info.done) break;
    if (controlled) {
      const distance = routes[2].logs[next] - info.x;
      if (distance > 0 && distance < info.v*.72) {
        await thumb('jump');
        next++;
      } else {
        await thumb(info.wind <= -5 ? 'up' : info.wind >= 5 ? 'down' : null);
      }
    }
    await page.clock.runFor(160);
  }
  await page.locator('#overlay:not([hidden])').waitFor();
  const metres = Number(await page.locator('#distance').textContent());
  const fuel = Number(await page.locator('#fuel').textContent());
  if (controlled) {
    assert.equal(metres,520);
    assert.ok(fuel>0);
    await page.getByRole('button',{name:'К карте маршрута'}).tap({force:true});
    assert.ok(await page.getByRole('dialog',{name:'Карта маршрута'}).isVisible());
    assert.equal(await page.locator('#completed').innerText(),'3');
  } else {
    assert.ok(metres<520 && metres>0);
    assert.equal(fuel,0);
    assert.ok(lowFuel, 'Предупреждение видно до остановки');
  }
  console.log(controlled ? 'Прыжки и наклон' : 'Только газ', '—', metres,'м, топливо', fuel+'%.');
  await page.close();
}

await withGame(async(browser,address) => {
  await drive(browser,address,false);
  await drive(browser,address,true);
});
