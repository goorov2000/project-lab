export const routes = [
  {
    name: 'Лесопилка', weather: 'Штиль', length: 395,
    obstacle: 'log', clearance: 1.65, logs: [59, 141, 222, 315], relief: 1, windStrength: 0
  },
  {
    name: 'Посёлок у реки', weather: 'Снегопад', length: 470,
    obstacle: 'bank', clearance: 1.5, logs: [55, 121, 190, 272, 344, 417], relief: 0.78, windStrength: 3.2
  },
  {
    name: 'Метеостанция', weather: 'Буря', length: 520,
    obstacle: 'fence', clearance: 1.45, logs: [56, 117, 184, 255, 321, 390, 457], relief: 1.55, windStrength: 6.5
  }
];

const prices = {tank: [28, 64], tires: [32, 70], shocks: [30, 66]};
const maxIndex = routes.length - 1;

function clamp(value, lower, upper) {
  return Math.min(upper, Math.max(lower, value));
}

function integer(value, upper) {
  return Number.isFinite(value) ? clamp(Math.floor(value), 0, upper) : 0;
}

export function newProfile() {
  return {
    credits: 0, unlocked: 0, upgrades: {tank: 0, tires: 0, shocks: 0},
    best: routes.map(() => 0), delivered: routes.map(() => false)
  };
}

export function readProfile(rawString) {
  const profile = newProfile();
  let saved;
  try {
    saved = JSON.parse(rawString);
  } catch {
    return profile;
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return profile;
  profile.credits = integer(saved.credits, Number.MAX_SAFE_INTEGER);
  profile.unlocked = integer(saved.unlocked, maxIndex);
  for (const key of Object.keys(prices)) {
    profile.upgrades[key] = integer(saved.upgrades?.[key], prices[key].length);
  }
  for (const [i, route] of routes.entries()) {
    profile.best[i] = integer(saved.best?.[i], route.length);
    profile.delivered[i] = saved.delivered?.[i] === true;
  }
  return profile;
}

export function cost(profile, key) {
  if (!Object.hasOwn(prices, key)) return null;
  return prices[key][profile.upgrades[key]] ?? null;
}

export function purchase(profile, key) {
  const price = cost(profile, key);
  if (price === null || price > profile.credits) return false;
  profile.credits -= price;
  profile.upgrades[key]++;
  return true;
}

// World coordinates are metres, with positive y pointing up.
function hills(x) {
  return 2.6 * Math.sin(x / 23) + 1.3 * Math.sin(x / 10.5)
    + 3.8 * (1 - Math.cos(x / 47));
}

export function ground(route, x) {
  // Grade into a level loading bay so the receiving building sits on a foundation.
  const blend = clamp((x-route.length+22)/22,0,1);
  if (!blend) return route.relief*hills(x);
  const smooth = blend*blend*(3-2*blend);
  return route.relief * (hills(x)*(1-smooth)+hills(route.length)*smooth);
}

function gradient(route, x) {
  return ground(route, x + 0.5) - ground(route, x - 0.5);
}

function windAt(route, time) {
  return route.windStrength * (0.70 * Math.sin(time * 0.66) + 0.30 * Math.sin(time * 1.41));
}

export function newRun(index, profile) {
  index = integer(index, Math.min(profile.unlocked, maxIndex));
  const route = routes[index];
  const maxFuel = 100 + 22 * profile.upgrades.tank;
  return {
    index, x: 0, y: ground(route, 0), v: 0, vy: 0, angle: Math.atan(gradient(route, 0)),
    grounded: true, cameraSpeed: 0, wind: 0, windDistance: 0, fuel: maxFuel, maxFuel, time: 0, status: 'running',
    upgrades: {...profile.upgrades}, spin: 0, jumpHeld: false, nextLog: 0,
    hits: 0, struck: [], lastImpact: -10, impactSpeed: 0, lastLanding: -10, landingForce: 0, landingAxle: 1, acceleration: 0, driving: false, settled: false, reward: 0, bonus: 0
  };
}

function moveVertically(run, input, dt, route) {
  const surface = ground(route, run.x);
  const surfaceSlope = gradient(route, run.x);
  const surfaceAngle = Math.atan(surfaceSlope);
  if (run.grounded) {
    run.y = surface;
    run.angle = surfaceAngle;
    return;
  }

  const steering = Number(Boolean(input.up)) - Number(Boolean(input.down));
  // A strong gust can roll the airborne van onto its roof before touchdown.
  const gust = Math.sign(run.wind) * Math.max(0, Math.abs(run.wind) - 3.2);
  const targetSpin = 2.65 * steering + 0.055 * run.wind + 0.65 * gust - 0.12;
  run.spin += (targetSpin - run.spin) * (1 - Math.exp(-7 * dt));
  run.angle += run.spin * dt;
  run.vy -= 15 * dt;
  run.y += run.vy * dt;
  if (run.y > surface) return;

  run.y = surface;
  const landingAngle = run.angle - surfaceAngle;
  run.lastLanding = run.time;
  run.landingX = run.x;
  run.landingForce = Math.max(0, run.v * surfaceSlope - run.vy);
  run.landingAxle = landingAngle > 0 ? -1 : 1;
  if (Math.cos(landingAngle) < 0) {
    run.status = 'crash';
    run.v = 0;
    return;
  }

  const landingLoss = Math.max(0, run.landingForce - 5) * 0.30 + Math.abs(Math.sin(landingAngle));
  run.v = Math.max(0, run.v - landingLoss * (1 - 0.33 * run.upgrades.shocks));
  run.grounded = true;
  run.angle = surfaceAngle;
  run.spin = 0;
  run.vy = 0;
}

function advance(run, input, dt, route) {
  run.driving = Boolean(input.gas && !input.brake);
  // Pulling the van clear of broken slats loads the engine during recovery.
  const recovering = route.obstacle === 'fence' && run.time - run.lastImpact < 1.65;
  const fuelRate = run.driving ? (recovering ? 6.9 : 2.46) : 0.84;
  const timeToEmpty = run.fuel / fuelRate;
  const poweredTime = Math.min(dt, timeToEmpty);
  run.wind = windAt(route, run.time + poweredTime);
  const traction = 1 + 0.22 * run.upgrades.tires;
  const grade = gradient(route, run.x);
  let acceleration;
  if (run.grounded) {
    const throttle = input.gas && !input.brake ? (5.9 + (run.index === 0 ? 1.5 * Math.max(0, 1 - run.v / 9) : 0)) * traction : 0;
    const brake = input.brake ? 10.5 * traction : 0;
    acceleration = throttle - brake - 0.65 - 0.17 * run.v - 3.5 * grade + 0.24 * run.wind;
    if (run.v === 0 && !input.gas) acceleration = 0;
  } else {
    acceleration = 0.72 * run.wind - 0.018 * run.v;
  }
  const speedLimit = 16.8 + (run.grounded ? 0.30 * run.wind : 0.60 * Math.max(0, run.wind));
  run.acceleration = acceleration;
  run.v = clamp(run.v + acceleration * poweredTime, 0, speedLimit);
  const timeToFinish = run.v > 0 ? (route.length - run.x) / run.v : Infinity;
  const elapsed = Math.min(poweredTime, timeToFinish);
  run.cameraSpeed += (run.v-run.cameraSpeed)*(1-Math.exp(-2.2*elapsed));
  run.time += elapsed;
  run.windDistance += run.wind * elapsed;
  run.x = timeToFinish <= poweredTime ? route.length : run.x + run.v * elapsed;
  moveVertically(run, input, elapsed, route);

  // Consume each log as its centre crosses the van, even on a clean jump.
  const log = route.logs[run.nextLog];
  if (log !== undefined && run.x >= log) {
    run.nextLog++;
    if (run.y - ground(route, run.x) < route.clearance) {
      run.impactSpeed = run.v;
      run.struck.push(log);
      if (route.obstacle === 'bank') run.v *= run.v >= 10 ? .58 : .16;
      else run.v *= route.obstacle === 'fence' ? .31 : .22;
      run.hits++;
      run.lastImpact = run.time;
    }
  }
  run.fuel = elapsed >= timeToEmpty ? 0 : run.fuel - fuelRate * elapsed;
  if (run.status === 'crash') return;
  if (run.fuel === 0) {
    run.status = 'fuel';
    run.v = 0;
  } else if (run.x >= route.length) {
    run.status = 'finished';
    run.v = 0;
  }
}

export function step(run, input, dt) {
  if (run.status !== 'running' || !Number.isFinite(dt) || dt <= 0) return;
  const route = routes[run.index];
  if (input.jump && !run.jumpHeld && run.grounded) {
    run.grounded = false;
    run.vy = 9.65 + run.v * gradient(route, run.x);
  }
  run.jumpHeld = Boolean(input.jump);
  // Bound each physics step so a slow frame can't tunnel through an obstacle.
  const count = Math.ceil(dt * 120);
  for (let i = 0; i < count && run.status === 'running'; i++) {
    advance(run, input, dt / count, route);
  }
}

export function settle(profile, run) {
  if (run.status === 'running' || run.settled) return 0;
  const distance = Math.floor(run.x);
  run.bonus = run.status === 'finished' ? 45 + 15 * run.index : 0;
  const started = run.status !== 'retired' || distance > 0;
  run.reward = started ? 1 + Math.floor(distance / 5) + run.bonus : 0;
  run.settled = true;
  profile.credits = Math.min(Number.MAX_SAFE_INTEGER, profile.credits + run.reward);
  profile.best[run.index] = Math.max(profile.best[run.index], distance);
  if (run.status === 'finished') {
    profile.delivered[run.index] = true;
    profile.unlocked = Math.max(profile.unlocked, Math.min(maxIndex, run.index + 1));
  }
  return run.reward;
}
