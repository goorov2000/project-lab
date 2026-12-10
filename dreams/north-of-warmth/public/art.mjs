const strokes = {
  mountains: 'M1 19 9 5l4 6 3-4 7 12z M5 14l4-3 3 2 M15 12l2 2 2-1',
  compass: 'M12 2l8.4 4.8v10L12 22l-8.4-5.2v-10z M15.7 8.3l-2.2 5.2-5.2 2.2 2.2-5.2z',
  tool: 'M14 4a6 6 0 0 0-7 7L2.8 16a2.8 2.8 0 0 0 4 4L12 14a6 6 0 0 0 8-7l-4 4-4-4 4-4z',
  coin: 'M8 3h8l5 5v8l-5 5H8l-5-5V8z M15 8h-5v8h5',
  help: 'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20z M9 9a3 3 0 1 1 5 2l-2 2v1 M12 17v.4',
  pin: 'M12 21s7-6.7 7-12a7 7 0 1 0-14 0c0 5.3 7 12 7 12z M12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5z',
  sun: 'M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10z M12 1v2 M12 21v2 M1 12h2 M21 12h2 M4 4l1.5 1.5 M18.5 18.5l1.5 1.5 M20 4l-1.5 1.5 M5.5 18.5 4 20',
  snow: 'M12 2v20 M3.4 7l17.2 10 M3.4 17 20.6 7 M10 3.5l2 2 2-2 M10 20.5l2-2 2 2 M4.5 9.5l3-.8-.8-3 M17.3 18.3l-.8-3 3-.8 M4.5 14.5l3 .8-.8 3 M17.3 5.7l-.8 3 3 .8',
  wind: 'M2 8h11c4 0 4-5 1-5 M2 12h16c5 0 4 7 0 6 M3 16h6c4 0 3 5 0 5',
  fuel: 'M3 21h12 M5 20V4h9v16 M5 10h9 M17 5l3.5 3.5V18c0 2-3 2-3 0v-4h-3',
  flag: 'M5 22V3 M5 3h13l-2 4 3 4H5',
  gauge: 'M3 19a10 10 0 1 1 18 0z M12 16l5-7 M5 13h2 M8 7l1 2 M12 5v2 M18 14h2',
  play: 'M6 3v18l15-9z',
  pause: 'M8 5v14 M16 5v14',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 1 1 8 0v3 M12 14v3',
  check: 'M3 12l6 6L21 5',
  arrow: 'M3 12h17 M14 5l7 7-7 7',
  back: 'M21 12H3 M10 5l-7 7 7 7',
  keyboard: 'M2 5h20v14H2z M5 9h1 M10 9h1 M15 9h1 M18 9h1 M5 12h1 M10 12h1 M15 12h1 M18 12h1 M8 15h8',
  close: 'M5 5l14 14 M19 5 5 19',
  brake: 'M5 4h14v16H5z M8 8h8 M8 12h8 M8 16h8',
  gas: 'M9 3h9l-3 18H6z M12 7l-1 6 M15 7l-1 6',
  up: 'M3 16l15-7 M12 7l7 1-1 7',
  down: 'M3 8l15 7 M12 17l7-1-1-7',
  jump: 'M2 18h6c2-9 5-13 12-13 M14 2l7 2-2 7',
  tire: 'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20z M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8z M5 6l3 2 M18 5l-2 3 M19 18l-3-2 M6 18l2-2',
  spring: 'M7 3h10 M12 3v3 M7 7l10-2 M7 10l10-2 M7 13l10-2 M7 16l10-2 M7 19l10-2 M12 18v3 M7 21h10'
};

export function icon(name) {
  return '<i aria-hidden="true" data-icon="' + name + '"></i>';
}

export function paintIcons(root = document) {
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  for (const host of root.querySelectorAll('[data-icon]')) {
    if (host.dataset.drawn === host.dataset.icon) continue;
    const name = host.dataset.icon;
    host.dataset.drawn = name;
    host.setAttribute('aria-hidden', 'true');
    const surface = document.createElement('canvas');
    const size = Math.round(32 * ratio);
    surface.width = surface.height = size;
    const ctx = surface.getContext('2d');
    ctx.scale(size / 24, size / 24);
    ctx.strokeStyle = ctx.fillStyle = '#fff';
    ctx.lineWidth = name === 'pause' ? 4 : 1.8;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const shape = new Path2D(strokes[name]);
    if (name === 'play') ctx.fill(shape);
    else ctx.stroke(shape);
    // The alpha mask keeps the icons in sync with focus, disabled and active colors.
    host.style.maskImage = 'url(' + surface.toDataURL() + ')';
  }
}

// A schematic of the connected deliveries. The numbered stops match the selectable list.
export function paintMap(canvas, selected, unlocked) {
  const c = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  c.fillStyle = '#263d3d';
  c.fillRect(0,0,w,h);
  c.save();
  c.scale(w/400,h/115);
  // Nested topographic contours on either bank of the river.
  for (const [cx,cy,stretch] of [[48,22,1.7],[218,130,1.35],[362,17,1.9]]) {
    for (let radius=6;radius<85;radius+=6.5) {
      c.beginPath();
      for (let j=0;j<=96;j++) {
        const a = j*Math.PI/48;
        const r = radius*(1+.12*Math.sin(a*3+cx)+.08*Math.cos(a*5+radius*.017));
        const x = cx+Math.cos(a)*r*stretch, y = cy+Math.sin(a)*r*.76;
        if (j) c.lineTo(x,y); else c.moveTo(x,y);
      }
      c.strokeStyle = '#70827770'; c.lineWidth=.68; c.stroke();
    }
  }
  c.beginPath(); c.moveTo(143,-8);
  c.bezierCurveTo(180,23,147,34,170,54);
  c.bezierCurveTo(190,72,160,79,201,125);
  c.strokeStyle='#547b82'; c.lineWidth=7; c.stroke();
  const stops=[[62,71],[177,57],[332,34]];
  const paths=[
    [[62,71],[89,64],[98,45],[117,42],[133,58],[156,62],[177,57]],
    [[177,57],[206,44],[226,49],[241,38],[260,45],[276,30],[307,40],[332,34]]
  ];
  for (const [i,path] of paths.entries()) {
    c.beginPath();
    for (const [j,point] of path.entries()) {
      if (j) c.lineTo(...point); else c.moveTo(...point);
    }
    c.setLineDash([3.5,2.4]); c.lineWidth=2; c.strokeStyle=i<unlocked?'#edb078':'#adc1ac'; c.stroke();
  }
  c.setLineDash([]);
  c.textAlign='center'; c.textBaseline='middle'; c.font='bold 10px monospace';
  for (const [i,[x,y]] of stops.entries()) {
    c.beginPath(); c.arc(x,y,9,0,Math.PI*2);
    c.fillStyle=i===selected?'#f8b172':'#233c3c'; c.fill();
    c.strokeStyle=i<=unlocked?'#f6bf8c':'#a3b6a8'; c.lineWidth=1.5; c.stroke();
    c.fillStyle=i===selected?'#26332c':'#d0dbc9'; c.fillText(String(i+1),x,y+.5);
  }
  c.restore();
}
