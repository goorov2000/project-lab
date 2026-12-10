import { routes, newRun, step, readProfile, settle, purchase, cost } from './engine.mjs';
import { drawScene, sceneReady } from './scene.mjs';
import { icon, paintIcons, paintMap } from './art.mjs';

const $ = id => document.getElementById(id);
const saveKey = 'north-of-warmth.progress.v1';
const destinations = ['к лесопилке', 'в посёлок у реки', 'на метеостанцию'];
const weatherIcons = ['sun', 'snow', 'wind'];
const parts = [
  { key: 'tank', name: 'Топливный бак', icon: 'fuel', detail: 'Больше топлива на старте. Дальше путь между заправкой и финишем.' },
  { key: 'tires', name: 'Шипованные шины', icon: 'tire', detail: 'Увереннее разгон и короче тормозной путь на обледенелой трассе.' },
  { key: 'shocks', name: 'Амортизаторы', icon: 'spring', detail: 'Фургон теряет меньше скорости после жёсткой посадки на колёса.' }
];
const keyActions = new Map([
  ['KeyW', 'gas'], ['KeyS', 'brake'], ['Space', 'jump'], ['ArrowLeft', 'up'], ['ArrowRight', 'down']
]);
const keyboard = new Set();
const pointers = new Map();
let jumpQueued = false;
let storageAvailable = true;
const initialSave = readSave();
let profile = readProfile(initialSave);
let index = profile.unlocked;
let run = newRun(index, profile);
let artState = 'loading';
let selectedPart = 'tank';
let mode = 'ready';
let tab = initialSave === null ? 'expedition' : 'garage';
let frameId = 0;
let lastFrame = 0;
let paintTime = 0;
let debt = 0;
const fixedStep = 1 / 60;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let committing = false;

// Record the first visit even if the driver leaves before earning a reward.
if (initialSave === null && storageAvailable) await updateProgress(() => {});

function readSave() {
  try {
    return localStorage.getItem(saveKey);
  } catch {
    storageAvailable = false;
    return null;
  }
}

// Re-read inside the lock so purchases and payouts from two tabs compose.
async function updateProgress(change) {
  const write = () => {
    if (storageAvailable) {
      try { profile = readProfile(localStorage.getItem(saveKey)); }
      catch { storageAvailable = false; }
    }
    const result = change(profile);
    if (storageAvailable) {
      try { localStorage.setItem(saveKey, JSON.stringify(profile)); }
      catch { storageAvailable = false; }
    }
    if (!storageAvailable) $('notice').textContent = 'Прогресс доступен до закрытия этой вкладки. Хранилище браузера недоступно.';
    return result;
  };
  return navigator.locks ? navigator.locks.request(saveKey, write) : write();
}

function clearControls() {
  pointers.clear();
  keyboard.clear();
  jumpQueued = false;
  document.querySelectorAll('.held').forEach(button => button.classList.remove('held'));
}

function selectRoute(i) {
  if (committing || i > profile.unlocked || mode === 'playing' || mode === 'paused') return;
  index = i;
  run = newRun(i, profile);
  mode = 'ready';
  refresh();
}

function begin() {
  if (artState === 'error') { location.reload(); return; }
  if (committing || artState !== 'ready') return;
  run = newRun(index, profile);
  mode = 'playing';
  tab = 'expedition';
  clearControls();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  refresh();

}

function pause() {
  if (mode !== 'playing') return;
  mode = 'paused';
  clearControls();
  refresh();
}

function resume() {
  if (mode !== 'paused' || committing) return;
  mode = 'playing';
  clearControls();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  refresh();
}

function setTab(name) {
  if (committing) return;
  if (name === 'expedition' && storageAvailable) $('notice').textContent = '';
  if (name === 'garage' && mode === 'playing') pause();
  clearControls();
  tab = name;
  refresh();
}

async function endRun() {
  mode = 'result';
  committing = true;
  clearControls();
  await updateProgress(p => settle(p, run));
  committing = false;
  refresh();
}

function setReading(id, value) {
  const item = $(id);
  const text = String(value);
  if (item.textContent !== text) item.textContent = text;
}

function fillHud() {
  const fuel = Math.ceil(100 * run.fuel / run.maxFuel);
  setReading('fuel', fuel);
  $('fuel-fill').style.width = fuel + '%';
  $('fuel-alert').hidden = fuel > 20;
  setReading('distance', Math.floor(run.x));
  setReading('speed', Math.round(run.v * 3.6));
  setReading('wind', Math.abs(run.wind).toFixed(0));
  const direction = Math.abs(run.wind) < .5 ? '' : run.wind < 0 ? '←' : '→';
  setReading('wind-arrow', direction);
  $('wind-arrow').parentElement.hidden = !direction;
}

function openMap() {
  paintMap($('route-map'), index, profile.unlocked);
  if (!$('route-section').open) $('route-section').showModal();
}

function selectPart(key) {
  selectedPart = key;
  $('part-marker').dataset.part = key;
  for (const card of $('parts').children) {
    const active = card.dataset.part === key;
    card.classList.toggle('selected', active);
    card.querySelector('.part-select').setAttribute('aria-pressed', String(active));
  }
}

function renderRoutes() {
  const list = $('route-list');
  list.replaceChildren();
  for (const [i, route] of routes.entries()) {
    const locked = i > profile.unlocked;
    const button = document.createElement('button');
    button.className = 'route-card';
    button.setAttribute('aria-pressed', String(i === index));
    button.disabled = locked || mode === 'playing' || mode === 'paused' || committing;
    const state = locked ? 'lock' : profile.delivered[i] ? 'check' : 'compass';
    const label = locked ? 'Откроется после доставки ' + i : profile.delivered[i] ? 'Доставка выполнена' : 'Открытый маршрут';
    button.setAttribute('aria-label', route.name + '. ' + label);
    button.title = label;
    button.innerHTML = '<span class="map-stop" aria-hidden="true">0' + (i + 1) + '</span>' +
      '<span class="route-text">' +
      '<b class="route-name">' + route.name + '</b><span class="route-meta">' + route.length + ' м · ' + route.weather + '</span></span>' +
      '<span class="route-state">' + icon(state) + '</span>';
    button.addEventListener('click', () => {
      $('route-section').close();
      selectRoute(i);
    });
    list.append(button);
  }
  $('completed').textContent = profile.delivered.filter(Boolean).length;
}

function renderParts() {
  const list = $('parts');
  list.replaceChildren();
  for (const part of parts) {
    const level = profile.upgrades[part.key];
    const price = cost(profile, part.key);
    const card = document.createElement('article');
    card.className = 'part';
    card.dataset.part = part.key;
    card.innerHTML = '<div class="part-top">' + icon(part.icon) + '<span class="part-level">Ступень ' + level + ' / 2</span></div>' +
      '<h3><button class="part-select" type="button">' + part.name + '</button></h3><p>' + part.detail + '</p>';
    card.querySelector('.part-select').addEventListener('click', () => selectPart(part.key));
    const button = document.createElement('button');
    button.className = 'primary';
    button.disabled = price === null || profile.credits < price || committing;
    button.innerHTML = price === null ? icon('check') + 'Установлено' : icon('coin') + 'Купить · ' + price + ' кр.';
    button.setAttribute('aria-label', part.name + '. ' + button.textContent);
    button.addEventListener('click', async () => {
      if (committing) return;
      selectPart(part.key);
      committing = true;
      const bought = await updateProgress(p => cost(p, part.key) === price && purchase(p, part.key));
      committing = false;
      if (storageAvailable) $('notice').textContent = bought ? part.name + ' · установлена ступень ' + profile.upgrades[part.key] + ' из 2.' : 'Данные гаража изменились. Проверьте цену и баланс.';
      if (mode === 'ready') run = newRun(index, profile);
      refresh();
    });
    card.append(button);
    list.append(card);
  }
}

function addAction(text, action, primary = false, symbol) {
  const button = document.createElement('button');
  button.className = primary ? 'primary' : 'secondary';
  button.innerHTML = (symbol ? icon(symbol) : '') + text;
  button.addEventListener('click', action);
  $('overlay-actions').append(button);
}

function showOverlay() {
  const active = mode === 'paused' || mode === 'result';
  $('overlay').hidden = !active;
  $('overlay').classList.toggle('delivered', mode === 'result' && run.status === 'finished');
  if (!active) return;
  const route = routes[index];
  $('result-map').disabled = mode === 'paused';
  $('overlay-route').textContent = 'ДОСТАВКА 0' + (index + 1) + ' / 03 · ' + route.name.toLocaleUpperCase('ru');
  $('overlay-actions').replaceChildren();
  if (mode === 'paused') {
    $('overlay-title').textContent = 'Заезд на паузе';
    $('overlay-details').textContent = 'Пройдено ' + Math.floor(run.x) + ' из ' + route.length + ' м.';
    addAction('Продолжить', resume, true, 'play');
    addAction('Управление', openGuide);
    addAction('В гараж', async () => {
      if (committing) return;
      committing = true;
      run.status = 'retired';
      const earned = await updateProgress(p => settle(p, run));
      if (storageAvailable) $('notice').textContent = 'Заезд завершён · Награда +' + earned + ' кр.';
      run = newRun(index, profile);
      mode = 'ready';
      committing = false;
      setTab('garage');
    }, false, 'tool');
    $('overlay-details').textContent += ' В гараж — завершить текущий заезд.';
    return;
  }
  const done = run.status === 'finished';
  const next = index + 1;
  $('overlay-title').textContent = done ? (next === routes.length ? 'Север снова в тепле' : 'Доставка выполнена') :
    run.status === 'fuel' ? 'Топливо закончилось' : 'Фургон перевернулся';
  $('overlay-details').textContent = Math.floor(run.x) + ' / ' + route.length + ' м · Награда +' + run.reward + ' кр.';
  if (done) {
    $('overlay-details').textContent += ' В том числе премия за доставку +' + run.bonus + ' кр.';
    if (next === routes.length) $('overlay-route').textContent += ' · ЭКСПЕДИЦИЯ ЗАВЕРШЕНА';
  }
  if (done && next < routes.length) {
    addAction('Следующая доставка', () => selectRoute(next), true, 'arrow');
  } else if (done) {
    addAction('К карте маршрута', () => { selectRoute(index); openMap(); }, true, 'compass');
  } else {
    addAction('Ещё заезд', begin, true, 'play');
  }
  addAction('В гараж', () => setTab('garage'), false, 'tool');
}

function refresh() {
  $('expedition').hidden = tab !== 'expedition';
  $('garage').hidden = tab !== 'garage';
  for (const name of ['expedition', 'garage']) {
    const button = $('nav-' + name);
    if (name === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  document.body.classList.toggle('racing', tab === 'expedition' && mode !== 'ready');
  $('balance').textContent = profile.credits;
  $('stage').dataset.mode = mode;
  $('start').disabled = mode !== 'ready' || artState === 'loading';
  $('intro').hidden = mode !== 'ready';
  $('pause').hidden = mode !== 'playing';
  $('touch-pad').hidden = mode !== 'playing';
  const label = 'ДОСТАВКА 0' + (index + 1) + ' / 03';
  $('stage-label').textContent = label;
  $('destination').textContent = routes[index].name;
  $('sign-length').textContent = routes[index].length + ' м';
  $('mission').textContent = 'Доставьте свет и тепло ' + destinations[index] + '.';
  $('weather-name').textContent = routes[index].weather;
  $('weather-icon').dataset.icon = weatherIcons[index];
  $('route-length').textContent = '/ ' + routes[index].length + ' м';
  fillHud();
  renderRoutes();
  if (tab === 'garage') {
    renderParts();
    selectPart(selectedPart);
  }
  showOverlay();
  paintIcons();
  restartFrame();
}

function keyList() {
  const keys = [['W', 'Газ'], ['S', 'Тормоз'], ['Пробел', 'Прыжок'], ['← →', 'Наклон'], ['Esc', 'Пауза']];
  return keys.map(([key, name]) => '<span class="key-item"><kbd>' + key + '</kbd>' + name + '</span>').join('');
}
function openGuide() {
  if (mode === 'playing') pause();
  clearControls();
  if (!$('guide').open) $('guide').showModal();
}
$('guide-keys').innerHTML = keyList();
$('key-guide').innerHTML = keyList();
$('map-open').addEventListener('click', openMap);
$('result-map').addEventListener('click', openMap);
$('close-map').addEventListener('click', () => $('route-section').close());
$('start').addEventListener('click', begin);
$('pause').addEventListener('click', pause);
$('help').addEventListener('click', openGuide);
$('close-guide').addEventListener('click', () => $('guide').close());
$('guide').addEventListener('click', event => { if (event.target === $('guide')) $('guide').close(); });
$('nav-expedition').addEventListener('click', () => setTab('expedition'));
$('nav-garage').addEventListener('click', () => setTab('garage'));
$('return').addEventListener('click', () => setTab('expedition'));
document.querySelector('.brand').addEventListener('click', event => { event.preventDefault(); setTab('expedition'); });

document.addEventListener('keydown', event => {
  if ($('guide').open || $('route-section').open || tab !== 'expedition') return;
  if (event.code === 'Escape' && !event.repeat) {
    if (mode === 'playing') pause();
    else if (mode === 'paused') resume();
    return;
  }
  if (mode !== 'playing' || !keyActions.has(event.code) || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  const action = keyActions.get(event.code);
  if (!keyboard.has(action) && action === 'jump') jumpQueued = true;
  keyboard.add(action);
});
document.addEventListener('keyup', e => keyboard.delete(keyActions.get(e.code)));
const touchPad = $('touch-pad');
const touchButtons = [...touchPad.querySelectorAll('button')];
// The results replace the pedals under the driver's thumb. Suppress the synthetic
// click from that same contact when it ends over a newly revealed action.
touchPad.addEventListener('touchend', event => event.preventDefault(), {passive:false});

function setPointerAction(id, action) {
  if (pointers.get(id) === action) return;
  if (action === 'jump') jumpQueued = true;
  if (action === undefined) pointers.delete(id);
  else pointers.set(id, action);
  const held = new Set(pointers.values());
  for (const button of touchButtons) {
    button.classList.toggle('held', held.has(button.dataset.control));
  }
}

for (const button of touchButtons) {
  button.addEventListener('pointerdown', event => {
    if (mode !== 'playing') return;
    event.preventDefault();
    setPointerAction(event.pointerId, button.dataset.control);
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-control]');
    // Keep tracking the thumb in the gap between buttons until it is lifted.
    setPointerAction(event.pointerId, touchPad.contains(target) ? target.dataset.control : null);
  });
  const release = event => setPointerAction(event.pointerId, undefined);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(event, release);
  button.addEventListener('contextmenu', event => event.preventDefault());
}

function restartFrame() {
  cancelAnimationFrame(frameId);
  lastFrame = 0;
  debt = 0;
  paintTime = 0;
  if (tab === 'expedition' && !document.hidden) frameId = requestAnimationFrame(frame);
}

function frame(now) {
  if (tab !== 'expedition' || document.hidden) return;
  if (mode === 'playing') {
    debt += lastFrame ? Math.min((now - lastFrame) / 1000, .1) : 0;
    const held = new Set([...keyboard, ...pointers.values()]);
    const input = {
      gas: held.has('gas'), brake: held.has('brake'), jump: held.has('jump'),
      up: held.has('up'), down: held.has('down')
    };
    while (debt >= fixedStep && run.status === 'running') {
      step(run, { ...input, jump: input.jump || jumpQueued }, fixedStep);
      jumpQueued = false;
      debt -= fixedStep;
    }
  }
  lastFrame = now;
  const interval = mode === 'ready' ? (reduceMotion.matches ? Infinity : 1000 / 12) : 0;
  if (!paintTime || now - paintTime >= interval - 1 || run.status !== 'running') {
    drawScene($('scene'), run, routes[index], mode, mode === 'ready' ? now / 1000 : run.time);
    if (mode === 'playing') fillHud();
    paintTime = now;
  }
  if (mode === 'playing' && run.status !== 'running') {
    void endRun();
  } else if (mode === 'playing' || (mode === 'ready' && !reduceMotion.matches)) {
    frameId = requestAnimationFrame(frame);
  }
}

new ResizeObserver(() => {
  if (tab === 'expedition') drawScene($('scene'), run, routes[index], mode, mode === 'ready' ? performance.now() / 1000 : run.time);
}).observe($('stage'));
window.addEventListener('blur', () => { clearControls(); pause(); });
document.addEventListener('visibilitychange', () => { clearControls(); if (document.hidden) pause(); else restartFrame(); });
window.addEventListener('storage', e => {
  if ((e.key === saveKey || e.key === null) && !committing) {
    profile = readProfile(readSave());
    if (mode === 'ready') { index = Math.min(index, profile.unlocked); run = newRun(index, profile); }
    refresh();
  }
});
sceneReady.then(() => {
  artState = 'ready';
  $('start').innerHTML = icon('play') + 'Начать заезд';
  refresh();
}, () => {
  artState = 'error';
  $('start').textContent = 'Повторить загрузку';
  $('notice').textContent = 'Не удалось загрузить графику заезда.';
  refresh();
});
if (!storageAvailable) $('notice').textContent = 'Хранилище браузера недоступно. Прогресс останется в этой вкладке.';
refresh();
