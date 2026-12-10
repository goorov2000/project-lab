import test from 'node:test';
import assert from 'node:assert/strict';
import * as engine from '../public/engine.mjs';

const tick = 1 / 60;

function drive(run, seconds, input = {}) {
  for (let frame = 0; frame < Math.round(seconds / tick); frame++) {
    engine.step(run, input, tick);
  }
}

function deliver(profile, index) {
  const run = engine.newRun(index, profile);
  const route = engine.routes[index];
  for (let frame = 0; frame < 3600 && run.status === 'running'; frame++) {
    const jump = route.logs.some(x => x > run.x && x - run.x < run.v * 0.58);
    engine.step(run, {gas: true, jump, up: run.wind < -4.5, down: run.wind > 4.5}, tick);
  }
  return run;
}

test('a new driver receives an independent stock van and the first delivery', () => {
  const profile = engine.newProfile();
  assert.deepEqual(profile, {
    credits: 0, unlocked: 0, upgrades: {tank: 0, tires: 0, shocks: 0},
    best: [0, 0, 0], delivered: [false, false, false]
  });
  profile.upgrades.tank = 2;
  assert.equal(engine.newProfile().upgrades.tank, 0);
  assert.equal(engine.newRun(2, profile).index, 0);
});

test('a stock van can jump every log and complete all deliveries in sequence', () => {
  const profile = engine.newProfile();
  for (let index = 0; index < 3; index++) {
    const run = deliver(profile, index);
    assert.equal(run.index, index);
    assert.equal(run.status, 'finished', 'stock van reached destination ' + index);
    assert.equal(run.hits, 0, 'all visible logs can be cleared');
    assert.equal(run.x, engine.routes[index].length);
    assert.ok(run.fuel > 0);
    assert.ok(run.time > 25 && run.time < 45, 'duration was ' + run.time);
    const balance = profile.credits;
    const reward = engine.settle(profile, run);
    assert.ok(reward > 0);
    assert.equal(profile.credits, balance + reward);
    assert.equal(profile.best[index], run.x);
    assert.equal(profile.unlocked, Math.min(2, index + 1));
    assert.equal(profile.delivered[index], true);
    assert.equal(engine.settle(profile, run), 0);
    assert.equal(profile.credits, balance + reward);
  }
  assert.deepEqual(engine.readProfile(JSON.stringify(profile)), profile);
});

test('the first event in the final tick decides whether the delivery earns a bonus', () => {
  for (const [x, fuel, expected] of [[394.90, .001, 'fuel'], [394.99, .012, 'finished']]) {
    const profile = engine.newProfile();
    const run = engine.newRun(0, profile);
    Object.assign(run, {x, v: 16, fuel, nextLog: engine.routes[0].logs.length});
    engine.step(run, {gas: true}, 1 / 120);
    engine.settle(profile, run);
    assert.equal(run.status, expected);
    if (expected === 'fuel') {
      assert.ok(run.x < 395);
      assert.equal(run.fuel, 0);
      assert.equal(run.bonus, 0);
      assert.equal(profile.unlocked, 0);
    } else {
      assert.equal(run.x, 395);
      assert.ok(run.fuel > 0);
      assert.ok(run.bonus > 0);
      assert.equal(profile.unlocked, 1);
    }
  }
});

test('running attempts cannot pay out; a failed delivery still pays for distance', () => {
  const profile = engine.newProfile();
  const run = engine.newRun(0, profile);
  drive(run, 10, {gas: true});
  assert.ok(run.x > 45);
  assert.equal(engine.settle(profile, run), 0);
  drive(run, 180, {brake: true});
  assert.equal(run.status, 'fuel');
  assert.equal(run.fuel, 0);
  const reward = engine.settle(profile, run);
  assert.ok(reward > 0);
  assert.equal(profile.best[0], Math.floor(run.x));
  assert.equal(profile.unlocked, 0);
  assert.ok(reward * 2 >= engine.cost(profile, 'tank'));
  const nearFinish = {...run, x: engine.routes[0].length - 1, settled: false};
  const nearReward = engine.settle(profile, nearFinish);
  const finishReward = engine.settle(profile, deliver(profile, 0));
  assert.ok(nearReward > reward);
  assert.ok(finishReward > nearReward + 10);
});

test('ground contact enables one jump per press and airborne tilt can cause a roof landing', () => {
  const profile = engine.newProfile();
  const run = engine.newRun(0, profile);
  drive(run, 0.2, {jump: true});
  assert.ok(run.y > engine.ground(engine.routes[0], run.x) + 0.3);
  drive(run, 2, {jump: true});
  assert.ok(run.grounded, 'holding the button should leave the van grounded');
  engine.step(run, {}, tick);
  drive(run, 0.5, {jump: true, down: true});
  assert.ok(run.angle < -0.5);
  const noseUp = engine.newRun(0, profile);
  drive(noseUp, 0.5, {jump: true, up: true});
  assert.ok(noseUp.angle > 0.5);
  drive(noseUp, 1, {up: true});
  assert.equal(noseUp.status, 'crash');
  const stopped = structuredClone(noseUp);
  drive(noseUp, 2, {gas: true});
  assert.deepEqual(noseUp, stopped);
});

test('a log costs speed on the ground; the same obstacle can be cleared in the air', () => {
  const profile = engine.newProfile();
  const run = engine.newRun(0, profile);
  const firstLog = engine.routes[0].logs[0];
  while (run.x < firstLog - run.v * 0.58 && run.time < 20) {
    engine.step(run, {gas: true}, tick);
  }
  assert.ok(run.v > 10);
  const jumping = structuredClone(run);
  while (run.x < firstLog && run.time < 25) engine.step(run, {gas: true}, tick);
  while (jumping.x < firstLog && jumping.time < 25) {
    engine.step(jumping, {gas: true, jump: true}, tick);
  }
  assert.equal(run.hits, 1);
  assert.equal(jumping.hits, 0);
  assert.ok(jumping.v > run.v * 1.5);
  drive(run, 0.3, {gas: true});
  assert.equal(run.hits, 1);
});

test('the garage charges the displayed price and limits each part to two levels', () => {
  for (const key of ['tank', 'tires', 'shocks']) {
    const profile = engine.newProfile();
    assert.equal(engine.purchase(profile, key), false);
    profile.credits = 1000;
    const initial = engine.cost(profile, key);
    for (let level = 1; level <= 2; level++) {
      const price = engine.cost(profile, key);
      assert.ok(price > 0);
      if (level === 2) assert.ok(price > initial);
      const before = profile.credits;
      assert.equal(engine.purchase(profile, key), true);
      assert.equal(profile.upgrades[key], level);
      assert.equal(profile.credits, before - price);
    }
    const maxed = structuredClone(profile);
    assert.equal(engine.cost(profile, key), null);
    assert.equal(engine.purchase(profile, key), false);
    assert.equal(engine.purchase(profile, 'constructor'), false);
    assert.deepEqual(profile, maxed);
  }
});

test('tank upgrades extend driving time; tires improve acceleration and braking', () => {
  const profile = engine.newProfile();
  const stock = engine.newRun(0, profile);
  profile.upgrades.tank = 1;
  profile.upgrades.tires = 1;
  const tuned = engine.newRun(0, profile);
  assert.ok(tuned.maxFuel > stock.maxFuel);
  assert.equal(tuned.maxFuel, tuned.fuel);
  drive(stock, 1, {gas: true});
  drive(tuned, 1, {gas: true});
  assert.ok(tuned.v > stock.v + 0.25);
  tuned.x = stock.x;
  tuned.v = stock.v = 8;
  drive(stock, 0.35, {brake: true});
  drive(tuned, 0.35, {brake: true});
  assert.ok(tuned.v < stock.v - 0.1);
  while (stock.status === 'running') drive(stock, 1, {brake: true});
  while (tuned.time + tick < stock.time) engine.step(tuned, {brake: true}, tick);
  assert.ok(tuned.fuel > 0);
});

test('shock absorbers preserve more speed after a hard landing on wheels', () => {
  const profile = engine.newProfile();
  const stock = engine.newRun(0, profile);
  profile.upgrades.shocks = 2;
  const tuned = engine.newRun(0, profile);
  for (const run of [stock, tuned]) {
    drive(run, 2, {gas: true});
    engine.step(run, {gas: true, jump: true}, tick);
    for (let i = 0; i < 180 && !run.grounded; i++) engine.step(run, {gas: true}, tick);
    assert.ok(run.grounded);
    assert.equal(run.status, 'running');
  }
  assert.ok(tuned.v > stock.v + 0.5);
});

test('stronger weather produces variable wind; a tailwind carries an airborne van farther', () => {
  const profile = engine.newProfile();
  profile.unlocked = 2;
  const winds = engine.routes.map((_, index) => {
    const run = engine.newRun(index, profile);
    const samples = [];
    for (let i = 0; i < 20; i++) {
      drive(run, 0.5, {brake: true});
      samples.push(run.wind);
    }
    return samples;
  });
  assert.ok(winds[0].every(w => w === 0));
  assert.ok(Math.max(...winds[1]) > 0 && Math.min(...winds[1]) < 0);
  assert.ok(Math.max(...winds[2]) > Math.max(...winds[1]));
  const angles = [];
  const arrivals = [];
  for (const direction of [-1, 1]) {
    const run = engine.newRun(2, profile);
    while (direction * run.wind < 2 && run.time < 25) drive(run, tick, {brake: true});
    assert.ok(direction * run.wind >= 2);
    run.v = 10;
    drive(run, 0.45, {jump: true});
    assert.equal(run.grounded, false);
    angles.push(run.angle);
    for (let i = 0; i < 180 && !run.grounded; i++) engine.step(run, {}, tick);
    assert.equal(run.grounded, true);
    arrivals.push(run.x);
  }
  assert.ok(angles[1] > angles[0] + 0.05, 'opposing gusts produce different airborne tilt');
  assert.ok(arrivals[1] > arrivals[0] + 1);
});

test('a strong gust on the pass overturns the uncorrected van; lifting the nose saves the landing', () => {
  const profile = engine.newProfile();
  profile.unlocked = 2;
  const approach = engine.newRun(2, profile);
  drive(approach, 6.5);
  const route = engine.routes[2];
  while (approach.x < route.logs[1] - approach.v * 0.58 && approach.status === 'running') {
    const jump = approach.x < route.logs[0] && route.logs[0] - approach.x < approach.v * 0.58;
    engine.step(approach, {gas: true, jump}, tick);
  }
  assert.ok(approach.grounded && approach.wind < -4);
  for (const correct of [false, true]) {
    const run = structuredClone(approach);
    engine.step(run, {gas: true, jump: true}, tick);
    for (let frame = 0; frame < 180 && !run.grounded && run.status === 'running'; frame++) {
      engine.step(run, {gas: true, up: correct && run.wind < -4.5}, tick);
    }
    assert.equal(run.status, correct ? 'running' : 'crash');
    if (correct) {
      assert.ok(run.grounded && run.v > 0);
      assert.ok(run.x > route.logs[1] && run.hits === 0);
    }
  }
});

test('a headwind slows a cruising van even with the accelerator held', () => {
  const profile = engine.newProfile();
  profile.unlocked = 2;
  const storm = engine.newRun(2, profile);
  while (storm.wind > -4 && storm.time < 25) drive(storm, tick, {brake: true});
  assert.ok(storm.wind <= -4);
  storm.x = 20;
  storm.v = 16.8;
  drive(storm, 0.3, {gas: true});
  assert.ok(storm.v < 16.5, 'speed into headwind was ' + storm.v);
});

test('loading corrupt or partial storage keeps profile fields safe and usable', () => {
  for (const raw of [null, '', '{', 'null', '[]', '54']) {
    assert.deepEqual(engine.readProfile(raw), engine.newProfile());
  }
  const partial = engine.readProfile(JSON.stringify({
    credits: 43.9, unlocked: -5, upgrades: {tank: 70, shocks: 'broken'},
    best: [99999999, -10], delivered: ['false']
  }));
  assert.equal(partial.credits, 43);
  assert.equal(partial.unlocked, 0);
  assert.deepEqual(partial.upgrades, {tank: 2, tires: 0, shocks: 0});
  assert.deepEqual(partial.best, [engine.routes[0].length, 0, 0]);
  assert.deepEqual(partial.delivered, [false, false, false]);
});

test('on the same pass a larger tank forgives mistakes but still rewards jumping the fences', () => {
  const profile = engine.newProfile();
  profile.unlocked = 2;
  profile.upgrades.tank = 1;
  const straight = engine.newRun(2, profile);
  drive(straight, 65, {gas: true});
  assert.equal(straight.status, 'fuel');
  assert.ok(straight.x < engine.routes[2].length);
  const controlled = deliver(profile, 2);
  assert.equal(controlled.status, 'finished');
  assert.ok(controlled.fuel > 0);
  assert.equal(controlled.v, 0);
});

test('retiring from pause pays once for distance and pays nothing before moving', () => {
  const profile = engine.newProfile();
  const parked = engine.newRun(0, profile);
  parked.status = 'retired';
  assert.equal(engine.settle(profile, parked), 0);
  const moving = engine.newRun(0, profile);
  drive(moving, 3, {gas:true});
  moving.status = 'retired';
  const reward = engine.settle(profile, moving);
  assert.ok(reward > 0);
  assert.equal(engine.settle(profile, moving), 0);
  assert.equal(profile.credits, reward);
});
