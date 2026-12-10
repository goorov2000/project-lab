import assert from 'node:assert/strict';

async function skyHighlights(page) {
  return page.locator('#scene').evaluate(canvas => {
    const width = canvas.width;
    const height = Math.floor(canvas.height * .24);
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    const points = [];
    // Falling flakes and stars are brighter than the sky on either side.
    for (let y = 0; y < height; y++) {
      for (let x = 6; x < width - 6; x++) {
        const red = 4 * (y * width + x);
        if (pixels[red] - Math.max(pixels[red - 24], pixels[red + 24]) > 40) points.push([x, y]);
      }
    }
    return points;
  });
}

function medianFlakeShift(first, second) {
  const starts = new Set(first.map(String));
  const ends = new Set(second.map(String));
  const falling = second.filter(point => !starts.has(String(point)));
  const shifts = [];
  for (const [x, y] of first) {
    if (ends.has(String([x, y]))) continue; // Static stars and cloud edges.
    const candidates = falling.map(([nextX, nextY]) => ({ dx: nextX - x, dy: nextY - y }))
      .filter(({ dx, dy }) => Math.abs(dx) < 35 && dy >= 2 && dy <= 13)
      .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
    if (candidates.length) shifts.push(candidates[0].dx);
  }
  assert.ok(shifts.length >= 5, 'В небе видно несколько падающих снежинок');
  return shifts.sort((a, b) => a - b)[Math.floor(shifts.length / 2)];
}

export async function checkStormSnow(page) {
  const arrow = page.locator('#wind-arrow');
  // Watch from a stationary van before departure. The first tailwind is weakening.
  for (const [wait, direction] of [[2250, '→'], [3750, '←']]) {
    await page.clock.runFor(wait);
    assert.equal(await arrow.innerText(), direction);
    const first = await skyHighlights(page);
    await page.clock.runFor(250);
    assert.equal(await arrow.innerText(), direction);
    const dx = medianFlakeShift(first, await skyHighlights(page));
    assert.ok(direction === '→' ? dx > 0 : dx < 0, 'Снег за 250 мс сместился на ' + dx + ' пикс. при ветре ' + direction);
    console.log('Снег за 250 мс при ветре', direction, '— смещение', dx, 'пикс.');
  }
}
