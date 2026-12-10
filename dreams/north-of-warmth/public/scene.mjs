import { ground } from './engine.mjs';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const wrap = (x, n) => ((x % n) + n) % n;
const tau = 2 * Math.PI;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const views = new WeakMap();
const assets = {};

function noise(i, salt = 0) {
  let n = Math.imul(i ^ Math.imul(salt, 17137), 0x45d9f3b);
  n = Math.imul(n ^ n >>> 16, 0x45d9f3b);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
}

function sheet(width, height) {
  const surface = document.createElement('canvas');
  surface.width = Math.ceil(width);
  surface.height = Math.ceil(height);
  return surface.getContext('2d');
}

function ellipse(c, x, y, rx, ry, color) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, tau);
  c.fillStyle = color;
  c.fill();
}

function polygon(c, points, fill) {
  c.beginPath();
  for (const [i, point] of points.entries()) {
    if (i === 0) c.moveTo(...point);
    else c.lineTo(...point);
  }
  c.closePath();
  c.fillStyle = fill;
  c.fill();
}

function stroke(c, x1, y1, x2, y2, color, width) {
  c.beginPath();
  c.moveTo(x1, y1);
  c.lineTo(x2, y2);
  c.lineWidth = width;
  c.strokeStyle = color;
  c.stroke();
}

const loadAsset = async (name, filename) => {
  const image = new Image();
  image.src = '/assets/' + filename + '.webp';
  await image.decode();
  assets[name] = image;
};

// Coordinates in the 600×300 master frame. Isolate the rotating rubber from the sprung body.
const axleX = [136, 472], axleY = 252, radius = 46;
const halfWheelbase = (axleX[1]-axleX[0])/2;
const vehicleScale = metres => metres*11.25/600;
function prepareVehicle() {
  const body = sheet(600, 300);
  body.drawImage(assets.van, 0, 0, 600, 300);
  assets.wheels = axleX.map(x => {
    const wheel = sheet(radius * 2, radius * 2);
    wheel.beginPath();
    wheel.arc(radius, radius, radius, 0, tau);
    wheel.clip();
    wheel.drawImage(body.canvas, -x + radius, -axleY + radius);
    // One small paint mark on each rim makes rotation readable at game scale.
    stroke(wheel, radius + 7, radius - 4, radius + 14, radius - 8, '#d6c7a6', 3);
    return wheel.canvas;
  });
  body.globalCompositeOperation = 'destination-out';
  for (const x of axleX) ellipse(body, x, axleY, radius, radius, '#000');
  assets.body = body.canvas;
  const light = sheet(240,96);
  const beam = light.createLinearGradient(0,0,225,0);
  beam.addColorStop(0,'rgba(255,230,167,.52)');
  beam.addColorStop(.38,'rgba(255,225,155,.17)');
  beam.addColorStop(1,'rgba(255,223,150,0)');
  light.filter = 'blur(3px)';
  polygon(light,[[3,32],[220,4],[236,77],[3,40]],beam);
  assets.beam = light.canvas;
}

export const sceneReady = Promise.all([
  loadAsset('landscape', 'northern-valley'),
  loadAsset('van', 'expedition-van').then(prepareVehicle),
  loadAsset('hazards', 'obstacles'),
  loadAsset('cabin', 'depot'),
  loadAsset('snow', 'snow-track').then(() => {
    const source = assets.snow;
    const blend = Math.round(source.width*.09);
    const layer = sheet(source.width-blend, source.height);
    layer.drawImage(source,-blend,0);
    const join = sheet(blend,source.height);
    join.drawImage(source,0,0);
    const seam = join.createLinearGradient(0,0,blend,0);
    seam.addColorStop(0,'transparent'); seam.addColorStop(1,'#000');
    join.globalCompositeOperation = 'destination-in';
    join.fillStyle = seam; join.fillRect(0,0,blend,source.height);
    layer.drawImage(join.canvas,layer.canvas.width-blend,0);
    const fade = layer.createLinearGradient(0,0,0,source.height*.045);
    fade.addColorStop(0,'transparent'); fade.addColorStop(1,'#000');
    layer.globalCompositeOperation = 'destination-in';
    layer.fillStyle = fade; layer.fillRect(0,0,source.width,source.height);
    assets.snow = layer.canvas;
  }),
  loadAsset('spruce', 'spruce')
]);

// Mirror an atmospheric backdrop at the tile boundaries. The road scrolls at full speed.
function backdrop(w, h, level) {
  const width = Math.max(Math.ceil(w*1.14), Math.ceil(h*1.85));
  const plate = sheet(width, h);
  const c = plate;
  c.fillStyle = '#b7c8d1';
  c.fillRect(0, 0, width, h);
  if (assets.landscape) {
    // The distant clearing stays above the crest, including on narrow screens.
    const photo = assets.landscape;
    const split = Math.floor(photo.height*.94);
    c.drawImage(photo,0,0,photo.width,split,0,-h*.06,width,h*.84);
    c.drawImage(photo,0,split,photo.width,photo.height-split,0,h*.78,width,h*.23);
    if (level) {
      c.fillStyle = level === 1 ? 'rgba(107,140,154,.25)' : 'rgba(39,59,80,.56)';
      c.fillRect(0, 0, width, h);
    }
  }
  return plate.canvas;
}

function drawBackdrop(c, plate, w, h, travel) {
  const tile = plate.width;
  const phase = wrap(travel * .115 + tile * .09, 2 * tile);
  const first = Math.floor(phase / tile);
  for (let i = first; i * tile < phase + w; i++) {
    c.save();
    c.translate(i * tile - phase, 0);
    if (i % 2) { c.translate(tile, 0); c.scale(-1, 1); }
    c.drawImage(plate, 0, 0, tile + 1, h);
    c.restore();
  }
}

// Paint a short section of the track once as it enters the camera. Each column
// follows the model's elevation; the snow and wheel impressions move together.
const sectionLength = 14;
function roadSection(route, index, scale, h) {
  const width = Math.ceil(sectionLength*scale) + 1;
  const start = index*sectionLength;
  const heights = Array.from({length:width}, (_,x) => -ground(route,start+x/scale)*scale);
  const depth = Math.ceil(h*.62+scale*6);
  const shoulder = depth*.077;
  const top = Math.floor(Math.min(...heights)-shoulder)-3;
  const ctx = sheet(width, Math.ceil(Math.max(...heights))-top+depth+2);
  const texture = assets.snow;
  for (let x = 0; x < width; x++) {
    const y = heights[x]-top-shoulder;
    const fraction = wrap((start+x/scale)/44,1);
    const sourceWidth = Math.max(1,texture.width/(44*scale));
    const sx = Math.min(texture.width-sourceWidth, fraction*texture.width);
    ctx.drawImage(texture,sx,0,sourceWidth,texture.height,x,y,1,depth);
    ctx.fillStyle = '#cfdbdf';
    ctx.fillRect(x,y+depth-1,1,ctx.canvas.height-y-depth+1);
  }
  if (route.obstacle !== 'log') {
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = route.obstacle === 'fence' ? 'rgba(50,76,103,.30)' : 'rgba(92,127,150,.13)';
    ctx.fillRect(0,0,width,ctx.canvas.height);
  }
  return {image:ctx.canvas,top};
}

function paintRoad(c, route, cam, scale, base, view) {
  if (!assets.snow) return;
  const first = Math.floor(cam/sectionLength);
  const last = Math.floor((cam+view.w/scale)/sectionLength);
  for (const index of view.sections.keys()) {
    if (index < first-1 || index > last+1) view.sections.delete(index);
  }
  for (let i=first; i<=last; i++) {
    if (!view.sections.has(i)) view.sections.set(i,roadSection(route,i,scale,view.h));
    const {image,top} = view.sections.get(i);
    const x = (i*sectionLength-cam)*scale;
    c.drawImage(image,x,base+top);
  }
}

function treeLine(c, w, h, travel, level) {
  if (!assets.spruce) return;
  const period = Math.max(w*.94, h*.96);
  const offset = travel*.46;
  for (let i=Math.floor(offset/period)-1;i<=(offset+w)/period+1;i++) {
    const size = h*(.30+noise(i,77)*.20);
    const left = i*period-offset + period*.12;
    const width = size*assets.spruce.width/assets.spruce.height;
    if (left > w || left+width < 0) continue;
    c.save();
    c.globalAlpha = level === 2 ? .72 : .9;
    c.drawImage(assets.spruce,left,h*.712-size,width,size);
    c.restore();
  }
}

function windsock(c, x, y, s, wind, time) {
  c.save(); c.translate(x, y); c.scale(s, s);
  stroke(c, 0, 1, 0, -3.4, '#514f47', .13);
  stroke(c, -.06, 0, -.06, -3.4, '#d2bc9e', .035);
  c.scale(wind < 0 ? -1 : 1, 1);
  const reach = .5 + Math.min(Math.abs(wind) / 5, 1) * 1.9;
  const sag = 1.1 - reach * .35 + Math.sin(time * 5) * .10;
  for (let i = 0; i < 4; i++) {
    const a = i / 4, b = (i + 1) / 4;
    polygon(c, [[a*reach,-3.3+a*sag],[b*reach,-3.3+b*sag],
      [b*reach,-2.82+b*(sag-.28)],[a*reach,-2.82+a*(sag-.28)]], i%2 ? '#e5d8bb' : '#be673d');
  }
  c.restore();
}

function drawDestination(c, left, bottom, scale, level, lit) {
  const w = scale * (level === 1 ? 7.5 : 10.3), h = w * .57;
  if (level === 2) {
    const px = left + w * .85;
    stroke(c, px, bottom, px + w * .06, bottom - h * 1.55, '#455760', scale * .16);
    stroke(c, px + w*.06, bottom-h*1.55, px+w*.30, bottom, '#566b76', scale*.055);
    stroke(c, px - w*.05, bottom-h*1.5, px+w*.17, bottom-h*1.55, '#394b54', scale*.12);
  }
  if (assets.cabin) c.drawImage(assets.cabin, left, bottom-h, w, h);
  if (lit) {
    // Panes are aligned to the facade in the transparent depot artwork.
    for (const [fx, fy, fw, fh] of cabinWindows) {
      const px = left + fx*w, py = bottom - h + fy*h;
      c.save();
      c.shadowColor = '#ffc66b'; c.shadowBlur = Math.min(14, w * .05);
      c.fillStyle = '#ffdc85'; c.fillRect(px, py, fw*w, fh*h);
      c.restore();
      stroke(c, px+fw*w*.5, py, px+fw*w*.5, py+fh*h, '#865e39', Math.max(1,w*.005));
      stroke(c, px, py+fh*h*.52, px+fw*w, py+fh*h*.52, '#946d44', Math.max(.7,w*.003));
    }
  }
}
const cabinWindows = [[.129,.584,.10,.138],[.290,.584,.10,.138],[.684,.584,.10,.138]];

function debris(c, x, y, s, kind) {
  for (let i = 0; i < 7; i++) {
    const a = (i-3)*s*.36, rise = noise(i, 56)*s*.24;
    stroke(c, x+a, y-rise, x+a+s*(.25+noise(i,57)*.65), y-rise-s*.13,
      kind === 'fence' ? (i%2 ? '#815739' : '#c49b6a') : '#c6d9e3', s*.11);
  }
}

function obstacle(c, x, y, scale, route, struck) {
  const kind = route.obstacle;
  if (struck && kind !== 'log') { debris(c, x, y, scale, kind); return; }
  const slot = kind === 'log' ? 0 : kind === 'bank' ? 1 : 2;
  const width = scale * [2.95,4.2,3.8][slot];
  const height = scale * route.clearance;
  ellipse(c, x + width*.06, y, width*.49, scale*.14, '#516a7b65');
  if (assets.hazards) {
    const [sx,sy,sw,sh] = hazardFrames[slot];
    c.drawImage(assets.hazards, sx, sy, sw, sh, x-width*.30, y-height, width, height);
  }
}
const hazardFrames = [[9,66,242,191],[288,66,314,191],[618,64,270,192]];

function burst(c, x, y, scale, elapsed, force, kind, side = 1) {
  if (elapsed < 0 || elapsed > .87) return;
  const opacity = 1 - elapsed / .87;
  c.save();
  c.globalAlpha = opacity;
  if (kind === 'fence') {
    for (let i=0;i<6;i++) {
      const px = x + scale*((i%3)*.7 + (9+noise(i,84)*13)*elapsed*force);
      const py = y - scale*(.45+noise(i,81)*.95+(5+noise(i,82)*6)*elapsed*force-11*elapsed*elapsed);
      c.save(); c.translate(px,py); c.rotate((i%2 ? 1 : -1)*(i*.16+elapsed*(2+i)));
      const length = (.68+noise(i,83)*.85)*scale;
      polygon(c,[[-length/2,0],[length*.38,-scale*.09],[length*.5,scale*.05],[length*.31,scale*.10],[-length*.48,scale*.13]],
        i%2 ? '#855d3f' : '#b28858');
      stroke(c,-length*.48,0,length*.34,-scale*.075,'#e1bd8b',Math.max(1,scale*.045));
      c.restore();
    }
  }
  for (let i = 0; i < 24; i++) {
    const wood = kind !== 'snow' && i%3 === 0;
    const vx = (noise(i, 21)*12-3.1)*side;
    const vy = 3.2 + noise(i,22)*6;
    const px = x+vx*elapsed*scale*force;
    const py = y+scale*(7*elapsed*elapsed-vy*elapsed*force);
    if (py > y + scale*.2) continue;
    if (wood) stroke(c, px, py, px+scale*.31*Math.cos(i+elapsed*9), py+scale*.21*Math.sin(i+elapsed*9), '#96704c', scale*.09);
    else ellipse(c, px, py, scale*(.045+noise(i,23)*.11), scale*.075, i%3 ? '#f0f3ea' : '#abbdc4');
  }
  c.restore();
}

function driveSpray(c, x, y, scale, run, clock) {
  if (!run.grounded || !run.driving || run.v < .2 || run.status !== 'running') return;
  const strength = clamp(run.v / 11 + run.acceleration / 12, .35, 1.6);
  for (let i = 0; i < 17; i++) {
    const life = wrap(clock * (1.7 + noise(i, 35)) + noise(i, 33), 1);
    const px = x - life * scale * (1.5 + noise(i, 34)*3.2) * strength;
    const py = y - Math.sin(life * Math.PI) * scale * (.18 + noise(i, 32)*.85);
    ellipse(c, px, py, scale*.075*(1+life), scale*.07, 'rgba(240,245,239,' + (1-life)*.85 + ')');
  }
}

function vehicle(c, run, route, scale, x, surface, t) {
  if (!assets.body) return;
  const unit = vehicleScale(scale);
  const half = halfWheelbase * unit;
  const rearWorld = run.x - 2*half/scale;
  const frontY = surface(run.x), rearY = surface(rearWorld);
  const slope = Math.atan2(rearY-frontY, 2*half);
  const lift = Math.max(0, run.y-ground(route,run.x))*scale;
  const sinceHit = run.time-run.lastImpact, sinceLand = run.time-run.lastLanding;
  const hit = sinceHit < .40 && route.obstacle === 'log' ? Math.sin(Math.PI*sinceHit/.40) * Math.exp(-2*sinceHit) : 0;
  const spring = sinceLand < .6 ? Math.sin(sinceLand*13)*Math.exp(-7*sinceLand)*clamp(run.landingForce/9,0,1.5) : 0;
  const wheelR = radius * unit;
  let cy = (frontY+rearY)/2 - wheelR - lift;
  const crashed = run.status === 'crash';
  if (crashed) cy -= (Math.abs(Math.cos(run.angle))*axleY + Math.abs(Math.sin(run.angle))*135 - radius)*unit;
  const angle = run.grounded ? slope + hit*.095 : run.angle;
  c.save();
  c.translate(x,(frontY+rearY)/2+scale*.06); c.rotate(-slope);
  ellipse(c,0,0,half*clamp(1.48-lift/(scale*12),.9,1.48),scale*.20,'#344c5769');
  c.restore();
  driveSpray(c, x-half, rearY, scale, run, t);
  c.save();
  c.translate(x, cy - hit * scale*.28);
  c.rotate(-angle);
  const spin = run.x * scale / wheelR;
  for (const [i, sign] of [-1,1].entries()) {
    c.save(); c.translate(sign*half, 0); c.rotate(spin);
    c.drawImage(assets.wheels[i], -wheelR, -wheelR, 2*wheelR, 2*wheelR); c.restore();
  }
  const pitch = run.grounded ? clamp(run.acceleration*.003, -.06, .026) : 0;
  c.rotate(-pitch);
  c.translate(0, (spring*11 + (run.grounded ? 0 : -5))*unit);
  c.scale(unit, unit);
  if (run.fuel > 0 && !crashed) {
    c.drawImage(assets.beam,238,-105);
  }
  c.drawImage(assets.body,-304,-axleY);
  c.restore();
  if (sinceLand < .87) {
    const contact = run.landingX - (run.landingAxle < 0 ? 2*half/scale : 0);
    const landingScreenX = x + half + (contact-run.x)*scale;
    burst(c, landingScreenX, surface(contact), scale, sinceLand, clamp(run.landingForce / 10,.4,1.5), 'snow', run.landingAxle);
  }
}

const snowflakes = Array.from({length:190}, (_,i) => ({
  x:noise(i,61),y:noise(i,62),speed:9+noise(i,63)*26,weight:.65+noise(i,64)*1.1
}));
function weather(c, w, h, level, wind, t, windDistance, reduced) {
  const count = Math.min(snowflakes.length, Math.ceil(w * [0.012,.067,.14][level]));
  c.fillStyle = level === 2 ? '#eff5f3' : '#f1f3ea';
  for (let i = 0; i < count; i++) {
    const flake = snowflakes[i];
    if (reduced && flake.weight > 1.2) continue;
    const x = wrap(flake.x*w + windDistance*(3.3+flake.weight), w);
    const y = wrap(flake.y*h + t*flake.speed*(level ? 1 : .35), h);
    c.globalAlpha = y > h*.53 && y < h*.82 ? .38 : .85;
    if (level === 2 && Math.abs(wind) > 2 && i%4 === 0)
      stroke(c, x, y, x+Math.sign(wind)*2, y+2, '#ecf2f2', flake.weight);
    else c.fillRect(x,y,flake.weight,flake.weight);
  }
  c.globalAlpha = 1;
}

export function drawScene(canvas, run, route, mode, nowSeconds) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const c = canvas.getContext('2d', {alpha:false});
  let view = views.get(canvas);
  if (!view || view.w !== w || view.h !== h || view.level !== run.index || view.hasArt !== !!assets.landscape || view.dpr !== dpr) {
    canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr);
    view = {w,h,dpr,level:run.index,hasArt:!!assets.landscape,plate:backdrop(w,h,run.index),sections:new Map()};
    views.set(canvas, view);
  }
  c.setTransform(canvas.width/w, 0, 0, canvas.height/h, 0, 0);
  const scale = Math.min(w / (w<h ? 40 : 49), h / 20);
  // x in the simulation is the front contact patch; align the visible axle and collision.
  const half = halfWheelbase * vehicleScale(scale);
  const anchor = w * (.305 - clamp(run.cameraSpeed/17,0,1)*.056);
  const screenFront = anchor + half;
  const cam = run.x - screenFront/scale;
  const surfaceY = h * (w<h ? .65 : h<480 ? .66 : .76);
  const base = surfaceY + ground(route,run.x)*scale;
  const surface = world => base-ground(route,world)*scale;
  const screen = world => (world-cam)*scale;
  const frozen = mode === 'paused' || mode === 'result';
  const t = frozen ? run.time : nowSeconds;
  const reduced = reduceMotion.matches;
  drawBackdrop(c, view.plate, w, h, run.x*scale);
  treeLine(c,w,h,run.x*scale,run.index);
  c.save();
  const sinceHit = run.time-run.lastImpact;
  if (!reduced && !frozen && sinceHit < .22) c.translate(0,1.8*Math.sin(sinceHit*65)*(1-sinceHit/.22));
  const finishX = screen(route.length) + scale*4.2;
  if (finishX < w + scale && finishX > -scale*22) {
    const buildingScale = Math.max(scale,Math.min(12.5,w*.039,h*.06));
    const snowEdge = surface(route.length) - (h*.62+scale*6)*.077;
    const bottom = snowEdge+buildingScale*.65;
    if (run.index === 1) drawDestination(c,finishX+buildingScale*6.2,bottom-buildingScale*.8,buildingScale*.76,1,run.status==='finished');
    drawDestination(c,finishX,bottom,buildingScale,run.index,run.status==='finished');
  }
  for (const location of route.logs) {
    const x = screen(location-18);
    if (x > -scale*3 && x < w+scale*3) windsock(c,x,surface(location-18),scale,run.wind,t);
  }
  paintRoad(c,route,cam,scale,base,view);
  for (const location of route.logs) {
    const x = screen(location);
    if (x < -scale*5 || x > w+scale*3) continue;
    obstacle(c,x,surface(location),scale,route,run.struck.includes(location));
  }
  vehicle(c,run,route,scale,anchor,surface,t);
  if (sinceHit < .87) {
    const where = run.struck.at(-1);
    burst(c,screen(where),surface(where),scale,sinceHit,clamp(run.impactSpeed/12,.55,1.5),route.obstacle === 'bank' ? 'snow' : route.obstacle);
  }
  c.restore();
  weather(c,w,h,run.index,run.wind,t,run.windDistance,reduced);
}
