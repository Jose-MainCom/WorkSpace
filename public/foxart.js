// Kit the fox for the browser: a line-by-line copy of desktop/fox/foxart.py (the desktop fox), so both look and
// move the same. Drawing goes through `cr`, a cairo-like wrapper around a canvas (cairoFor), with cairo's method
// names. test/foxart.test.js runs this file and the Python one on the same frames and compares every drawing step:
// change one, change the other.
//
// JCFox.draw(cr, t, act, at): one frame in a 120 x 120 box. t = clock seconds, act = what Kit does, at = seconds
// into it. JCFox.actFor(kit, now) picks the act from the bot's status (server clock, seconds); JCFox.playAt(now) the
// game it plays while it waits. JCFox.paint(canvas, t, act, at) draws onto a <canvas>.
(function (root) {
  const ORANGE = [0.976, 0.565, 0.235];
  const ORANGE_LIGHT = [1.0, 0.706, 0.400];
  const ORANGE_DARK = [0.890, 0.420, 0.150];
  const LINE = [0.620, 0.290, 0.110];
  const CREAM = [1.0, 0.969, 0.925];
  const DARK = [0.235, 0.165, 0.130];
  const EYE = [0.165, 0.100, 0.085];
  const PINK = [1.0, 0.700, 0.770];
  const BLUSH = [1.0, 0.500, 0.580];
  const SCARF = [0.330, 0.520, 0.960];
  const SCARF_DARK = [0.230, 0.380, 0.800];
  const WHITE = [1, 1, 1];

  const PLAY = ['sit', 'ball', 'butterfly', 'chase', 'stretch', 'read', 'wash'];
  const WORK = ['search', 'dig'];
  const MOOD_SECONDS = 8;

  const PLAYLIST = [['sit', 8], ['ball', 11], ['sit', 7], ['butterfly', 12], ['sit', 6], ['chase', 6.5], ['sit', 8],
    ['read', 13], ['sit', 6], ['stretch', 6], ['sit', 7], ['wash', 6], ['sit', 6], ['ball', 10],
    ['sit', 7], ['butterfly', 11], ['sit', 6], ['read', 12]];

  const PI = Math.PI;
  const sin = Math.sin;
  const cos = Math.cos;
  const abs = Math.abs;
  const radians = (d) => d * (PI / 180);
  const mod = (a, b) => ((a % b) + b) % b; // Python's %

  function playAt(now) {
    const total = PLAYLIST.reduce((n, [, d]) => n + d, 0);
    let pos = mod(now, total);
    for (const [act, d] of PLAYLIST) {
      if (pos < d) return [act, pos];
      pos -= d;
    }
    return ['sit', 0.0];
  }

  function actFor(kit, now) {
    if (!kit || kit.state === 'off') return ['sleep', 0.0];
    if (kit.state === 'running') {
      const p = kit.progress || {};
      const started = (p.startedAt || 0) / 1000;
      return [p.phase === 'dig' ? 'dig' : 'search', started ? Math.max(0.0, now - started) : 0.0];
    }
    const last = kit.lastRun || {};
    const end = (last.endMs || 0) / 1000;
    if (end && now - end >= 0 && now - end < MOOD_SECONDS) {
      if (last.kind === 'found') return ['happy', now - end];
      if (last.kind === 'error') return ['sad', now - end];
    }
    const chore = kit.chore;
    if (chore) {
      const started = (chore.startedAt || 0) / 1000;
      return ['research', started ? Math.max(0.0, now - started) : 0.0];
    }
    return playAt(now);
  }

  // ------------------------------------------------------------------ helpers
  function quad(cr, cx, cy, x, y) {
    const [x0, y0] = cr.get_current_point();
    cr.curve_to(x0 + 2 / 3 * (cx - x0), y0 + 2 / 3 * (cy - y0), x + 2 / 3 * (cx - x), y + 2 / 3 * (cy - y), x, y);
  }

  function mirrorPath(cr, x0, y0, segs) {
    cr.move_to(x0, y0);
    const pts = [[x0, y0]];
    for (const [cx, cy, x, y] of segs) {
      quad(cr, cx, cy, x, y);
      pts.push([x, y]);
    }
    for (let i = segs.length - 1; i >= 0; i--) {
      const [cx, cy] = segs[i];
      const [x, y] = pts[i];
      quad(cr, 120 - cx, cy, 120 - x, y);
    }
    cr.close_path();
  }

  function ellipse(cr, cx, cy, rx, ry) {
    cr.save();
    cr.translate(cx, cy);
    cr.scale(Math.max(rx, 0.01), Math.max(ry, 0.01));
    cr.arc(0, 0, 1, 0, 2 * PI);
    cr.restore();
  }

  function fill(cr, rgb, a = 1.0) {
    cr.set_source_rgba(rgb[0], rgb[1], rgb[2], a);
    cr.fill();
  }

  function stroke(cr, rgb, w, a = 1.0) {
    cr.set_source_rgba(rgb[0], rgb[1], rgb[2], a);
    cr.set_line_width(w);
    cr.set_line_cap('round');
    cr.set_line_join('round');
    cr.stroke();
  }

  function fur(cr, x0, y0, x1, y1) {
    const g = cr.linear_gradient(x0, y0, x1, y1);
    g.add_color_stop_rgba(0, ORANGE_LIGHT[0], ORANGE_LIGHT[1], ORANGE_LIGHT[2], 1);
    g.add_color_stop_rgba(0.55, ORANGE[0], ORANGE[1], ORANGE[2], 1);
    g.add_color_stop_rgba(1, ORANGE_DARK[0], ORANGE_DARK[1], ORANGE_DARK[2], 1);
    return g;
  }

  function furFill(cr, g) {
    cr.set_source(g);
    cr.fill_preserve();
    stroke(cr, LINE, 1.3, 0.45);
  }

  function ease(x) {
    x = Math.max(0.0, Math.min(1.0, x));
    return x * x * (3 - 2 * x);
  }

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ------------------------------------------------------------------ poses
  function poseFor(t, act, at) {
    const p = {
      hop: 0.0, sx: 1.0, sy: 1.0, lean: 0.0, head_y: 0.0, tilt: 0.0, ear_l: 0.0, ear_r: 0.0, tail: 0.0, tail_amp: 8.0,
      tail_speed: 2.4, eyes: 'open', look: [0.0, 0.0], lid: 0.0, brows: '', mouth: 'smile', paw_l: 0.0, paw_r: 0.0,
      paw_lx: 0.0, paw_rx: 0.0, props: [], blink: true, hat: 'cap',
    };
    const twitch = 2.2 * Math.max(0.0, sin(t * 1.1)) ** 40;
    p.ear_r = -6 * twitch;

    if (act === 'sit') {
      p.look = [2.8 * sin(at * 0.6), 0.8 * sin(at * 0.37)];
      p.tilt = 4 * sin(at * 0.45);
      p.tail_speed = 1.6;
    } else if (act === 'search') {
      const mx = 60 + 30 * sin(t * 1.7);
      Object.assign(p, { lid: 0.28, brows: 'focus', tail_speed: 5.0, tail_amp: 10, mouth: 'smile', ear_l: -4, ear_r: -4 });
      p.look = [clamp((mx - 60) / 9, -3, 3), 2.2];
      p.tilt = (mx - 60) / 5;
      p.hop = -abs(sin(t * 5.2)) * 3;
      p.paw_r = 9;
      p.paw_rx = (mx - 74) * 0.25;
      p.props = [['glass', mx, 93 + 2 * sin(t * 3.4)], ['sniff', t]];
    } else if (act === 'dig') {
      Object.assign(p, { lid: 0.32, brows: 'focus', mouth: 'tongue', head_y: 4, lean: 0, tail_speed: 6.0, tail_amp: 12, ear_l: -6, ear_r: -6 });
      p.look = [0, 3];
      p.paw_l = 6 * abs(sin(t * 13));
      p.paw_r = 6 * abs(sin(t * 13 + 1.6));
      p.sy = 0.97 + 0.02 * sin(t * 13);
      p.props = [['dirt', t], ['links', t]];
    } else if (act === 'happy') {
      Object.assign(p, { eyes: 'happy', mouth: 'open', tail_speed: 7, tail_amp: 14, ear_l: -5, ear_r: -5, blink: false });
      p.hop = -abs(sin(at * 7.5)) * 12;
      p.sy = 1 + 0.05 * cos(at * 15);
      p.paw_l = p.paw_r = 8 + 4 * abs(sin(at * 7.5));
      p.props = [['hearts', at], ['sparkles', at]];
    } else if (act === 'sleep') {
      Object.assign(p, { eyes: 'closed', mouth: 'sleep', head_y: 4, tilt: 9, ear_l: 14, ear_r: 14, tail_speed: 0.0, tail: -10, blink: false, hat: 'night' });
      p.sy = 1 + 0.03 * sin(t * 1.1);
      p.props = [['cap'], ['zzz', t]];
    } else if (act === 'research') {
      const gx = 60 + 9 * sin(at * 1.6);
      const gy = 90 + 4 * sin(at * 2.3);
      Object.assign(p, { lid: 0.22, brows: 'focus', mouth: 'smile', tail_speed: 3.0, tail_amp: 9, ear_l: -3, ear_r: -3, head_y: 2 });
      p.look = [clamp((gx - 60) / 3, -3, 3), 3.0];
      p.tilt = (gx - 60) / 3;
      p.paw_l = 11;
      p.paw_lx = 2;
      p.paw_r = 13;
      p.paw_rx = (gx - 70) * 0.5;
      p.props = [['paper', at], ['glass', gx, gy], ['twinkle', gx, gy, at]];
    } else if (act === 'confused') {
      Object.assign(p, { tilt: 13, mouth: 'flat', ear_l: 12, ear_r: -4, tail_speed: 0.8 });
      p.look = [2.5, -1.5];
      p.props = [['question', t]];
    } else if (act === 'sad') {
      Object.assign(p, { lid: 0.25, brows: 'worried', mouth: 'frown', ear_l: 18, ear_r: 18, head_y: 2, tail_speed: 0.5, tail: -6 });
      p.look = [0, 2];
    } else if (act === 'ball') {
      const cycle = mod(at * 0.55, 1.0);
      const bx = 30 - 95 * sin(PI * cycle);
      const near = 1 - clamp(abs(bx - 30) / 18, 0, 1);
      p.look = [clamp((bx - 44) / 12, -3.2, 2), 2.0];
      p.tilt = clamp((bx - 50) / 6, -9, 4);
      p.paw_l = 10 * near;
      p.paw_lx = -7 * near;
      p.mouth = near > 0.3 ? 'open' : 'smile';
      p.tail_speed = 4.5;
      p.hop = -3 * near;
      p.props = [['ball', bx, at]];
    } else if (act === 'butterfly') {
      const bx = 60 + 50 * sin(at * 0.7);
      const by = 16 + 13 * sin(at * 1.55);
      p.look = [clamp((bx - 60) / 12, -3.2, 3.2), clamp((by - 50) / 12, -2.5, 1)];
      p.tilt = clamp((bx - 60) / 6, -10, 10);
      p.mouth = by > 22 ? 'open' : 'smile';
      p.tail_speed = 4.0;
      const reach = clamp((by - 24) / 6, 0, 1);
      p.hop = -8 * reach * abs(sin(at * 4));
      if (bx > 60) p.paw_r = 12 * reach;
      else p.paw_l = 12 * reach;
      p.props = [['butterfly', bx, by, at]];
    } else if (act === 'chase') {
      if (at < 4.2) {
        p.sx = cos(at * 6.5);
        p.hop = -abs(sin(at * 6.5)) * 4;
        Object.assign(p, { eyes: 'happy', mouth: 'open', tail_speed: 9, tail_amp: 18, blink: false });
      } else {
        Object.assign(p, { eyes: 'dizzy', mouth: 'open', tilt: 8 * sin(at * 3), blink: false });
        p.props = [['stars', at]];
      }
    } else if (act === 'stretch') {
      const k = ease(at / 1.2) - ease((at - 4.2) / 1.0);
      p.sy = 1 - 0.09 * k;
      p.sx = 1 + 0.05 * k;
      p.head_y = 5 * k;
      p.paw_lx = -6 * k;
      p.paw_rx = 6 * k;
      const yawn = at > 1.4 && at < 3.6;
      Object.assign(p, { eyes: yawn ? 'closed' : 'open', mouth: yawn ? 'yawn' : 'smile', blink: !yawn });
      p.ear_l = p.ear_r = 10 * k;
      p.tail_speed = 1.0;
    } else if (act === 'read') {
      Object.assign(p, { lid: 0.3, mouth: 'smile', tail_speed: 1.2 });
      p.look = [1.5 * sin(at * 1.3), 3.0];
      p.head_y = 2;
      p.tilt = 4;
      p.paw_l = p.paw_r = 10;
      p.paw_lx = 3;
      p.paw_rx = -3;
      p.props = [['book', at]];
    } else if (act === 'wash') {
      const rub = sin(at * 9);
      Object.assign(p, { eyes: 'happy', mouth: 'smile', tilt: 10, blink: false, tail_speed: 1.4 });
      p.paw_r = 28 + 3 * rub;
      p.paw_rx = -7 + 2 * rub;
      p.props = mod(Math.trunc(at), 4) === 3 ? [['sparkles', at * 0.5]] : [];
    }
    return p;
  }

  // ------------------------------------------------------------------ the fox
  function draw(cr, t, act = 'sit', at = 0.0) {
    const p = poseFor(t, act, at);
    const breathe = 1 + (act === 'sleep' ? 0.03 : 0.012) * sin(t * (act === 'sleep' ? 1.1 : 2.1));

    ellipse(cr, 60, 116, 30 + p.hop * 0.8, 4.2);
    fill(cr, [0, 0, 0], 0.14);

    for (const pr of p.props) if (pr[0] === 'ball') drawBall(cr, pr[1], pr[2]);

    cr.save();
    cr.translate(60, 114 + p.hop);
    cr.scale(p.sx, p.sy * breathe);
    cr.translate(-60, -114);

    drawTail(cr, t, p);
    drawBody(cr, p);
    drawHead(cr, t, p);
    drawPaws(cr, p);
    for (const pr of p.props) {
      if (pr[0] === 'book') drawBook(cr, pr[1]);
      else if (pr[0] === 'paper') drawPaper(cr, pr[1]);
      else if (pr[0] === 'cap') drawCap(cr, p);
    }
    cr.restore();

    for (const pr of p.props) {
      const kind = pr[0];
      if (kind === 'glass') drawGlass(cr, pr[1], pr[2] + p.hop, t);
      else if (kind === 'sniff') drawSniff(cr, pr[1], p);
      else if (kind === 'dirt') drawDirt(cr, pr[1]);
      else if (kind === 'links') drawLinks(cr, pr[1]);
      else if (kind === 'hearts') drawHearts(cr, pr[1]);
      else if (kind === 'sparkles') drawSparkles(cr, pr[1]);
      else if (kind === 'zzz') drawZzz(cr, pr[1]);
      else if (kind === 'question') drawQuestion(cr, pr[1]);
      else if (kind === 'butterfly') drawButterfly(cr, pr[1], pr[2], pr[3]);
      else if (kind === 'stars') drawStars(cr, pr[1]);
      else if (kind === 'twinkle') drawTwinkle(cr, pr[1], pr[2] + p.hop, pr[3]);
    }
  }

  function drawTail(cr, t, p) {
    const ang = p.tail + (p.tail_speed ? p.tail_amp * sin(t * p.tail_speed) : 0);
    cr.save();
    cr.translate(74, 106);
    cr.rotate(radians(ang));
    cr.translate(-74, -106);
    cr.move_to(70, 110);
    quad(cr, 106, 118, 114, 90);
    quad(cr, 121, 70, 111, 52);
    quad(cr, 108, 44, 102, 47);
    quad(cr, 98, 42, 93, 47);
    quad(cr, 87, 46, 89, 54);
    quad(cr, 101, 80, 70, 110);
    cr.close_path();
    furFill(cr, fur(cr, 92, 48, 112, 112));
    cr.move_to(111, 52);
    quad(cr, 108, 44, 102, 47);
    quad(cr, 98, 42, 93, 47);
    quad(cr, 87, 46, 89, 54);
    quad(cr, 92, 62, 98, 63);
    quad(cr, 102, 68, 107, 65);
    quad(cr, 112, 66, 114, 61);
    quad(cr, 114, 56, 111, 52);
    cr.close_path();
    fill(cr, CREAM);
    cr.restore();
  }

  function drawBody(cr, p) {
    cr.save();
    cr.translate(60, 114);
    cr.rotate(radians(p.lean));
    cr.translate(-60, -114);
    mirrorPath(cr, 60, 84, [[80, 84, 82, 100], [85, 114, 76, 115], [68, 116, 60, 116]]);
    furFill(cr, fur(cr, 40, 82, 80, 116));
    ellipse(cr, 60, 104, 12, 11);
    fill(cr, CREAM);
    for (const x of [47, 73]) {
      ellipse(cr, x, 113.5, 8.5, 4.8);
      fill(cr, DARK);
      ellipse(cr, x, 113.8, 3.0, 2.0);
      fill(cr, PINK, 0.85);
      for (const dx of [-3.6, 0, 3.6]) {
        ellipse(cr, x + dx, 110.9, 1.25, 1.0);
        fill(cr, PINK, 0.85);
      }
    }
    cr.move_to(42, 87);
    quad(cr, 60, 95, 78, 87);
    quad(cr, 72, 97, 61, 103);
    quad(cr, 59, 104, 57, 102);
    quad(cr, 48, 97, 42, 87);
    cr.close_path();
    cr.set_source_rgba(SCARF[0], SCARF[1], SCARF[2], 1);
    cr.fill_preserve();
    stroke(cr, SCARF_DARK, 1.2, 0.8);
    for (const [x, y] of [[53, 93], [63, 95.5], [59, 99.5], [69, 92.5]]) {
      ellipse(cr, x, y, 1.2, 1.2);
      fill(cr, WHITE, 0.9);
    }
    cr.restore();
  }

  function drawPaws(cr, p) {
    for (const [side, x, sx] of [['l', 52, 44], ['r', 68, 76]]) {
      const lift = p['paw_' + side];
      const dx = p['paw_' + side + 'x'];
      const y = 104 - lift;
      const cx = (sx + x + dx) / 2 + (side === 'l' ? -3 : 3);
      const cy = (92 + y) / 2;
      cr.move_to(sx, 91);
      quad(cr, cx, cy, x + dx, y);
      stroke(cr, LINE, 8.6, 0.4);
      cr.move_to(sx, 91);
      quad(cr, cx, cy, x + dx, y);
      stroke(cr, ORANGE, 7);
      ellipse(cr, x + dx, y + 1, 5, 4.6);
      fill(cr, DARK);
      ellipse(cr, x + dx - 1.2, y - 0.2, 1.4, 1.1);
      fill(cr, WHITE, 0.2);
    }
  }

  const CHEEKS = [[108, 64, 112, 70], [106, 71, 103, 72], [108, 75, 108, 79], [101, 80, 95, 80], [82, 89, 60, 89]];

  function headPath(cr) {
    mirrorPath(cr, 60, 19, [[99, 19, 103, 47], [105, 57, 102, 63], ...CHEEKS]);
  }

  function drawHead(cr, t, p) {
    cr.save();
    cr.translate(0, p.head_y);
    cr.translate(60, 82);
    cr.rotate(radians(p.tilt));
    cr.translate(-60, -82);

    for (const side of [-1, 1]) {
      cr.save();
      cr.translate(60 + side * 25, 33);
      cr.rotate(radians(side * (side < 0 ? p.ear_l : p.ear_r)));
      cr.scale(side, 1);
      cr.move_to(-12, 9);
      quad(cr, -19, -13, -10, -27);
      quad(cr, -7, -31, -3, -27);
      quad(cr, 8, -17, 13, 1);
      cr.close_path();
      furFill(cr, fur(cr, -12, -30, 10, 8));
      cr.save();
      cr.move_to(-12, 9);
      quad(cr, -19, -13, -10, -27);
      quad(cr, -7, -31, -3, -27);
      quad(cr, 8, -17, 13, 1);
      cr.close_path();
      cr.clip();
      ellipse(cr, -7, -31, 10, 9);
      fill(cr, DARK);
      cr.restore();
      cr.move_to(-7, 5);
      quad(cr, -12, -9, -8, -19);
      quad(cr, 1, -12, 7, 0);
      cr.close_path();
      fill(cr, PINK);
      cr.move_to(-5, 4);
      quad(cr, -5, -3, -2, -6);
      stroke(cr, CREAM, 1.4, 0.9);
      cr.restore();
    }

    headPath(cr);
    let g = cr.radial_gradient(46, 34, 4, 60, 52, 54);
    g.add_color_stop_rgba(0, ORANGE_LIGHT[0], ORANGE_LIGHT[1], ORANGE_LIGHT[2], 1);
    g.add_color_stop_rgba(0.6, ORANGE[0], ORANGE[1], ORANGE[2], 1);
    g.add_color_stop_rgba(1, ORANGE_DARK[0], ORANGE_DARK[1], ORANGE_DARK[2], 1);
    furFill(cr, g);
    mirrorPath(cr, 60, 64, [[66, 70.5, 77, 67.5], [93, 63, 103.4, 55], [105, 59, 102, 63], ...CHEEKS]);
    fill(cr, CREAM);
    headPath(cr);
    stroke(cr, LINE, 1.3, 0.45);
    ellipse(cr, 60, 32, 8, 4.5);
    fill(cr, ORANGE_LIGHT, 0.7);

    drawEyes(cr, t, p);

    if (p.brows === 'focus') {
      for (const side of [-1, 1]) {
        cr.move_to(60 + side * 25, 41.5);
        cr.line_to(60 + side * 12, 44.5);
        stroke(cr, LINE, 2.4);
      }
    } else if (p.brows === 'worried') {
      for (const side of [-1, 1]) {
        cr.move_to(60 + side * 25, 44.5);
        cr.line_to(60 + side * 12, 41);
        stroke(cr, LINE, 2.4);
      }
    }

    for (const x of [31, 89]) {
      cr.save();
      cr.translate(x, 69);
      cr.scale(1, 0.6);
      g = cr.radial_gradient(0, 0, 0, 0, 0, 8);
      g.add_color_stop_rgba(0, BLUSH[0], BLUSH[1], BLUSH[2], 0.75);
      g.add_color_stop_rgba(1, BLUSH[0], BLUSH[1], BLUSH[2], 0);
      cr.arc(0, 0, 8, 0, 2 * PI);
      cr.set_source(g);
      cr.fill();
      cr.restore();
    }
    for (const side of [-1, 1]) {
      for (const [dx, dy] of [[10, 70], [12.5, 72.6], [9.5, 74.6]]) {
        ellipse(cr, 60 + side * dx, dy, 0.75, 0.75);
        fill(cr, LINE, 0.45);
      }
    }

    cr.move_to(56, 66);
    quad(cr, 60, 64.2, 64, 66);
    quad(cr, 63, 69.6, 60, 70);
    quad(cr, 57, 69.6, 56, 66);
    cr.close_path();
    fill(cr, DARK);
    ellipse(cr, 58.7, 66.2, 1.4, 0.75);
    fill(cr, WHITE, 0.75);

    const m = p.mouth;
    if (m === 'smile') {
      cr.move_to(55, 71.5);
      quad(cr, 57.5, 74.6, 60, 71.8);
      quad(cr, 62.5, 74.6, 65, 71.5);
      stroke(cr, DARK, 1.6);
    } else if (m === 'open' || m === 'tongue') {
      cr.move_to(54.5, 71.2);
      quad(cr, 60, 81, 65.5, 71.2);
      quad(cr, 60, 73.2, 54.5, 71.2);
      cr.close_path();
      fill(cr, [0.55, 0.16, 0.18]);
      ellipse(cr, 60, m === 'open' ? 76.4 : 78, 3.2, m === 'open' ? 2.2 : 3);
      fill(cr, [1.0, 0.47, 0.55]);
    } else if (m === 'yawn') {
      ellipse(cr, 60, 74, 4.2, 5.2);
      fill(cr, [0.55, 0.16, 0.18]);
      ellipse(cr, 60, 77, 2.6, 1.8);
      fill(cr, [1.0, 0.47, 0.55]);
    } else if (m === 'flat') {
      cr.move_to(56, 72.5);
      cr.line_to(64, 72.5);
      stroke(cr, DARK, 1.6);
    } else if (m === 'frown') {
      cr.move_to(55.5, 74);
      quad(cr, 60, 70.5, 64.5, 74);
      stroke(cr, DARK, 1.6);
    } else if (m === 'sleep') {
      cr.move_to(57, 72);
      quad(cr, 60, 73.5, 63, 72);
      stroke(cr, DARK, 1.5);
    }
    if (p.hat === 'cap') drawBallcap(cr);
    cr.restore();
  }

  function drawBallcap(cr) {
    cr.move_to(36, 32);
    quad(cr, 37, 9, 60, 8);
    quad(cr, 83, 9, 84, 32);
    quad(cr, 60, 27, 36, 32);
    cr.close_path();
    const g = cr.linear_gradient(40, 8, 80, 32);
    g.add_color_stop_rgba(0, 0.46, 0.63, 1.0, 1);
    g.add_color_stop_rgba(0.6, SCARF[0], SCARF[1], SCARF[2], 1);
    g.add_color_stop_rgba(1, SCARF_DARK[0], SCARF_DARK[1], SCARF_DARK[2], 1);
    cr.set_source(g);
    cr.fill_preserve();
    stroke(cr, SCARF_DARK, 1.2, 0.9);
    for (const x of [47, 73]) {
      cr.move_to(60, 8.5);
      quad(cr, (60 + x) / 2 + (x - 60) * 0.1, 14, x, 29.5);
      stroke(cr, SCARF_DARK, 0.9, 0.55);
    }
    ellipse(cr, 60, 8.6, 2.6, 1.7);
    fill(cr, SCARF_DARK);
    ellipse(cr, 60, 19.5, 5, 5);
    fill(cr, WHITE);
    ellipse(cr, 60, 21, 2.1, 1.6);
    fill(cr, ORANGE);
    for (const [dx, dy] of [[-2.4, 18.2], [0, 17.2], [2.4, 18.2]]) {
      ellipse(cr, 60 + dx, dy, 0.85, 0.95);
      fill(cr, ORANGE);
    }
    cr.move_to(51, 33);
    quad(cr, 53, 41, 56.5, 37.5);
    quad(cr, 60, 42.5, 63.5, 37.5);
    quad(cr, 67, 41, 69, 33);
    cr.close_path();
    furFill(cr, fur(cr, 51, 33, 69, 42));
    cr.move_to(34, 31);
    quad(cr, 60, 24, 86, 31);
    quad(cr, 88, 36, 82, 37.5);
    quad(cr, 60, 32, 38, 37.5);
    quad(cr, 32, 36, 34, 31);
    cr.close_path();
    cr.set_source_rgba(SCARF_DARK[0], SCARF_DARK[1], SCARF_DARK[2], 1);
    cr.fill_preserve();
    stroke(cr, [0.16, 0.27, 0.62], 1.0, 0.9);
    cr.move_to(42, 32.6);
    quad(cr, 60, 28.6, 78, 32.6);
    stroke(cr, WHITE, 1.2, 0.35);
  }

  function drawEyes(cr, t, p) {
    const mode = p.eyes;
    const [lx, ly] = p.look;
    for (const side of [-1, 1]) {
      const cx = 60 + side * 17;
      const cy = 55;
      if (mode === 'closed') {
        cr.move_to(cx - 6.5, cy + 0.5);
        quad(cr, cx, cy + 6, cx + 6.5, cy + 0.5);
        stroke(cr, EYE, 2.4);
        continue;
      }
      if (mode === 'happy') {
        cr.move_to(cx - 6.5, cy + 3);
        quad(cr, cx, cy - 6.5, cx + 6.5, cy + 3);
        stroke(cr, EYE, 2.6);
        continue;
      }
      if (mode === 'dizzy') {
        cr.save();
        cr.translate(cx, cy);
        cr.rotate(t * 6 * side);
        for (let i = 0; i < 26; i++) {
          const a = i * 0.55;
          const r = 0.4 + i * 0.22;
          if (i === 0) cr.move_to(r * cos(a), r * sin(a));
          else cr.line_to(r * cos(a), r * sin(a));
        }
        cr.restore();
        stroke(cr, EYE, 1.6);
        continue;
      }
      if (p.blink && mod(t, 4.6) > 4.45) {
        cr.move_to(cx - 6.5, cy + 1);
        quad(cr, cx, cy + 3, cx + 6.5, cy + 1);
        stroke(cr, EYE, 2.4);
        continue;
      }
      const ex = cx + lx * 0.6;
      const ey = cy + ly * 0.5;
      ellipse(cr, ex, ey, 7.4, 8.8);
      const g = cr.radial_gradient(cx + lx, cy + ly + 4, 1, cx + lx, cy + ly, 9);
      g.add_color_stop_rgba(0, 0.50, 0.29, 0.17, 1);
      g.add_color_stop_rgba(1, EYE[0], EYE[1], EYE[2], 1);
      cr.set_source(g);
      cr.fill();
      ellipse(cr, cx + lx, cy + ly + 4.6, 4.2, 2.2);
      fill(cr, [0.80, 0.52, 0.32], 0.5);
      ellipse(cr, cx + lx + 2.4, cy + ly - 3.2, 3.0, 3.3);
      fill(cr, WHITE);
      ellipse(cr, cx + lx - 2.6, cy + ly + 2.4, 1.4, 1.4);
      fill(cr, WHITE, 0.9);
      cr.move_to(cx + side * 6.4, cy - 4.4);
      quad(cr, cx + side * 9, cy - 6, cx + side * 9.8, cy - 8.8);
      stroke(cr, EYE, 1.6);
      if (p.lid > 0) {
        cr.save();
        ellipse(cr, ex, ey, 7.9, 9.3);
        cr.clip();
        cr.rectangle(cx - 10, cy - 11, 20, 2 + 18 * p.lid);
        cr.set_source_rgba(ORANGE[0], ORANGE[1], ORANGE[2], 1);
        cr.fill();
        cr.move_to(cx - 8, cy - 9 + 18 * p.lid);
        cr.line_to(cx + 8, cy - 9 + 18 * p.lid);
        stroke(cr, LINE, 1.6);
        cr.restore();
      }
    }
  }

  // ------------------------------------------------------------------ props
  function drawGlass(cr, x, y, t) {
    cr.save();
    cr.translate(x, y);
    cr.rotate(radians(-25 + 10 * sin(t * 2)));
    cr.move_to(7, 7);
    cr.line_to(16, 16);
    stroke(cr, [0.45, 0.28, 0.18], 5);
    cr.arc(0, 0, 10, 0, 2 * PI);
    cr.set_source_rgba(0.80, 0.92, 1.0, 0.55);
    cr.fill_preserve();
    stroke(cr, [0.30, 0.32, 0.36], 2.8);
    cr.arc(0, 0, 6.5, radians(200), radians(260));
    stroke(cr, WHITE, 2);
    cr.restore();
  }

  function drawSniff(cr, t, p) {
    for (let i = 0; i < 3; i++) {
      const k = mod(t * 1.3 + i / 3, 1.0);
      const x = 60 + (12 + 22 * k) * (i % 2 ? 1 : -1);
      const y = 67 + p.head_y - 14 * k;
      ellipse(cr, x, y, 1.6 + 2.6 * k, 1.6 + 2.6 * k);
      fill(cr, [0.6, 0.62, 0.68], 0.45 * (1 - k));
    }
  }

  function drawDirt(cr, t) {
    for (let i = 0; i < 7; i++) {
      const k = mod(t * 1.6 + i / 7, 1.0);
      const side = i % 2 ? -1 : 1;
      const x = 60 + side * (10 + 38 * k);
      const y = 112 - 34 * sin(PI * k);
      ellipse(cr, x, y, 2.2, 1.8);
      fill(cr, [0.47, 0.32, 0.20], 1 - k * 0.6);
    }
    ellipse(cr, 60, 116, 18, 3);
    fill(cr, [0.36, 0.24, 0.15], 0.55);
  }

  function drawLinks(cr, t) {
    for (let i = 0; i < 2; i++) {
      const k = mod(t * 0.45 + i / 2, 1.0);
      const x = 22 + 76 * i + 6 * sin(t * 2 + i);
      const y = 96 - 70 * ease(k);
      const a = 1 - ease((k - 0.7) / 0.3);
      cr.save();
      cr.translate(x, y);
      cr.rotate(radians(-35));
      for (const dx of [-4, 4]) {
        cr.new_sub_path();
        const w = 11;
        const h = 6;
        const r = 3;
        const x0 = dx - w / 2;
        const y0 = -h / 2;
        cr.arc(x0 + w - r, y0 + r, r, -PI / 2, PI / 2);
        cr.arc(x0 + r, y0 + r, r, PI / 2, 3 * PI / 2);
        cr.close_path();
        stroke(cr, [0.22, 0.45, 0.95], 2.2, a);
      }
      cr.restore();
    }
  }

  function drawBall(cr, x, at) {
    const y = 108;
    cr.move_to(x + 7, y + 3);
    quad(cr, x + 20, y + 9, x + 30, y + 6);
    stroke(cr, [0.86, 0.32, 0.45], 1.2, 0.8);
    ellipse(cr, x, y, 8, 8);
    fill(cr, [0.93, 0.38, 0.52]);
    cr.save();
    cr.translate(x, y);
    cr.rotate(-x / 8);
    for (const k of [-4, 0, 4]) {
      cr.move_to(-7, k);
      quad(cr, 0, k + 4, 7, k);
      stroke(cr, [0.75, 0.22, 0.36], 1.1);
    }
    cr.restore();
    ellipse(cr, x - 2.5, y - 3, 2, 1.4);
    fill(cr, WHITE, 0.5);
  }

  function drawButterfly(cr, x, y, at) {
    const flap = abs(sin(at * 14));
    cr.save();
    cr.translate(x, y);
    cr.rotate(radians(10 * sin(at * 2)));
    for (const side of [-1, 1]) {
      cr.save();
      cr.scale(side * (0.25 + 0.75 * flap), 1);
      ellipse(cr, 4.5, -2.5, 4.5, 3.8);
      fill(cr, [0.55, 0.45, 0.98]);
      ellipse(cr, 3.5, 3, 3, 2.6);
      fill(cr, [0.98, 0.62, 0.86]);
      cr.restore();
    }
    ellipse(cr, 0, 0, 0.9, 4);
    fill(cr, DARK);
    cr.restore();
  }

  function drawBook(cr, at) {
    cr.save();
    cr.translate(60, 95);
    cr.rotate(radians(-6));
    for (const side of [-1, 1]) {
      cr.move_to(0, -6);
      quad(cr, side * 8, -9, side * 15, -6);
      cr.line_to(side * 15, 6);
      quad(cr, side * 8, 3, 0, 6);
      cr.close_path();
      cr.set_source_rgba(0.99, 0.98, 0.94, 1);
      cr.fill_preserve();
      stroke(cr, [0.30, 0.52, 0.78], 1.4);
      for (const k of [-2, 1, 4]) {
        cr.move_to(side * 3, k - 1);
        cr.line_to(side * 12, k - 1);
        stroke(cr, [0.70, 0.72, 0.76], 0.9);
      }
    }
    const k = mod(at, 3.0) / 0.6;
    if (k < 1) {
      const w = 15 * cos(PI * k);
      cr.move_to(0, -6);
      cr.line_to(w, -7);
      cr.line_to(w, 5);
      cr.line_to(0, 6);
      cr.close_path();
      cr.set_source_rgba(1, 1, 0.97, 1);
      cr.fill_preserve();
      stroke(cr, [0.70, 0.72, 0.76], 0.8);
    }
    cr.restore();
  }

  function drawPaper(cr, at) {
    cr.save();
    cr.translate(60, 96);
    cr.rotate(radians(-5));
    cr.rectangle(-14, -15, 28, 30);
    cr.set_source_rgba(1, 1, 0.98, 1);
    cr.fill_preserve();
    stroke(cr, [0.70, 0.72, 0.76], 1.0);
    ellipse(cr, -9, -10, 2.6, 2.6);
    fill(cr, ORANGE);
    cr.rectangle(-5, -12, 15, 3.2);
    cr.set_source_rgba(SCARF[0], SCARF[1], SCARF[2], 1);
    cr.fill();
    for (let k = 0; k < 4; k++) {
      cr.move_to(-10, -3 + k * 3.6);
      cr.line_to(10 - (k % 2) * 5, -3 + k * 3.6);
      stroke(cr, [0.72, 0.74, 0.78], 1.0);
    }
    const glow = 0.55 + 0.45 * sin(at * 3);
    for (const dx of [-2.6, 2.6]) {
      cr.new_sub_path();
      cr.arc(dx - 1.5, 11, 1.6, PI / 2, 3 * PI / 2);
      cr.arc(dx + 1.5, 11, 1.6, -PI / 2, PI / 2);
      cr.close_path();
      stroke(cr, [0.22, 0.45, 0.95], 1.3, glow);
    }
    cr.restore();
  }

  function drawTwinkle(cr, x, y, at) {
    const k = mod(at, 3.2) / 3.2;
    if (k > 0.78) {
      const s = sin(PI * (k - 0.78) / 0.22);
      star(cr, x + 9, y - 11, 1.5 + 3.5 * s, [1.0, 0.82, 0.25], s);
    }
  }

  function drawCap(cr, p) {
    cr.save();
    cr.translate(0, p.head_y);
    cr.translate(60, 82);
    cr.rotate(radians(p.tilt));
    cr.translate(-60, -82);
    cr.move_to(27, 32);
    quad(cr, 48, 4, 88, 0);
    quad(cr, 82, 16, 95, 32);
    quad(cr, 60, 22, 27, 32);
    cr.close_path();
    fill(cr, [0.36, 0.45, 0.85]);
    cr.move_to(26, 33);
    quad(cr, 60, 21, 96, 33);
    stroke(cr, WHITE, 5);
    ellipse(cr, 90, 1, 5, 5);
    fill(cr, WHITE);
    cr.restore();
  }

  function drawHearts(cr, at) {
    for (let i = 0; i < 5; i++) {
      const k = mod(at * 0.55 + i / 5, 1.0);
      const x = 14 + i * 23 + 6 * sin(at * 3 + i);
      const y = 40 - 44 * k;
      heart(cr, x, y, 5 + 3 * (1 - k), [1.0, 0.38, 0.52], 1 - k);
    }
  }

  function heart(cr, x, y, s, rgb, a) {
    cr.save();
    cr.translate(x, y);
    cr.scale(s / 10, s / 10);
    cr.move_to(0, 3);
    cr.curve_to(0, -3, -10, -3, -10, 3);
    cr.curve_to(-10, 8, -3, 11, 0, 15);
    cr.curve_to(3, 11, 10, 8, 10, 3);
    cr.curve_to(10, -3, 0, -3, 0, 3);
    cr.restore();
    fill(cr, rgb, a);
  }

  function star(cr, x, y, r, rgb, a, rot = 0.0) {
    cr.save();
    cr.translate(x, y);
    cr.rotate(rot);
    for (let i = 0; i < 8; i++) {
      const rr = i % 2 === 0 ? r : r * 0.38;
      const ang = i * PI / 4;
      if (i === 0) cr.move_to(rr * sin(ang), -rr * cos(ang));
      else cr.line_to(rr * sin(ang), -rr * cos(ang));
    }
    cr.close_path();
    cr.restore();
    fill(cr, rgb, a);
  }

  function drawSparkles(cr, at) {
    [[16, 30], [104, 22], [100, 70], [20, 76]].forEach(([x, y], i) => {
      const k = (sin(at * 4 + i * 1.7) + 1) / 2;
      star(cr, x, y, 2 + 3.5 * k, [1.0, 0.82, 0.25], 0.4 + 0.6 * k);
    });
  }

  function drawStars(cr, at) {
    for (let i = 0; i < 3; i++) {
      const a = at * 4 + i * 2 * PI / 3;
      star(cr, 60 + 30 * cos(a), 18 + 7 * sin(a), 4.5, [1.0, 0.80, 0.20], 1, a);
    }
  }

  function drawZzz(cr, t) {
    for (let i = 0; i < 3; i++) {
      const k = mod(t * 0.3 + i / 3, 1.0);
      cr.set_source_rgba(0.45, 0.52, 0.80, 1 - k);
      text(cr, 'z', 92 + 12 * k + 3 * sin(k * 7), 22 - 24 * k, 9 + 8 * k);
    }
  }

  function drawQuestion(cr, t) {
    cr.set_source_rgba(0.42, 0.45, 0.85, 1);
    text(cr, '?', 96, 20 + 2.5 * sin(t * 3), 24);
  }

  function text(cr, s, x, y, size) {
    cr.select_font_face('Sans', 'normal', 'bold');
    cr.set_font_size(size);
    cr.move_to(x, y);
    cr.show_text(s);
  }

  // ------------------------------------------------------------------ cairo on a canvas
  /** A cairo-like `cr` drawing onto a 2D canvas context (only what the fox uses). */
  function cairoFor(ctx) {
    let cur = null;
    let fresh = false; // new_sub_path: the next arc starts its own piece
    let font = { weight: 'normal', size: 10 };
    const css = (r, g, b, a) => `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
    const gradient = (kind, args) => ({ kind, args, stops: [], add_color_stop_rgba(o, r, g, b, a) { this.stops.push([o, css(r, g, b, a)]); } });
    return {
      move_to(x, y) { ctx.moveTo(x, y); cur = [x, y]; fresh = false; },
      line_to(x, y) { if (cur) ctx.lineTo(x, y); else ctx.moveTo(x, y); cur = [x, y]; },
      curve_to(a, b, c, d, x, y) { ctx.bezierCurveTo(a, b, c, d, x, y); cur = [x, y]; },
      arc(xc, yc, r, a1, a2) {
        if (fresh) { ctx.moveTo(xc + r * cos(a1), yc + r * sin(a1)); fresh = false; }
        ctx.arc(xc, yc, r, a1, a2);
        cur = [xc + r * cos(a2), yc + r * sin(a2)];
      },
      new_sub_path() { fresh = true; cur = null; },
      close_path() { ctx.closePath(); },
      rectangle(x, y, w, h) { ctx.rect(x, y, w, h); cur = [x, y]; },
      get_current_point() { return cur || [0, 0]; },
      save() { ctx.save(); },
      restore() { ctx.restore(); },
      translate(x, y) { ctx.translate(x, y); },
      rotate(a) { ctx.rotate(a); },
      scale(x, y) { ctx.scale(x, y); },
      linear_gradient(...args) { return gradient('linear', args); },
      radial_gradient(...args) { return gradient('radial', args); },
      set_source_rgba(r, g, b, a) { ctx.fillStyle = ctx.strokeStyle = css(r, g, b, a); },
      set_source(g) {
        const cg = g.kind === 'linear' ? ctx.createLinearGradient(...g.args) : ctx.createRadialGradient(...g.args);
        for (const [o, c] of g.stops) cg.addColorStop(o, c);
        ctx.fillStyle = ctx.strokeStyle = cg;
      },
      fill() { ctx.fill(); ctx.beginPath(); cur = null; },
      fill_preserve() { ctx.fill(); },
      stroke() { ctx.stroke(); ctx.beginPath(); cur = null; },
      clip() { ctx.clip(); ctx.beginPath(); cur = null; },
      set_line_width(w) { ctx.lineWidth = w; },
      set_line_cap(c) { ctx.lineCap = c; },
      set_line_join(j) { ctx.lineJoin = j; },
      select_font_face(family, slant, weight) { font = { ...font, weight }; },
      set_font_size(size) { font = { ...font, size }; },
      show_text(s) {
        ctx.font = `${font.weight} ${font.size}px sans-serif`;
        const [x, y] = cur || [0, 0];
        ctx.fillText(s, x, y);
        ctx.beginPath();
        cur = null;
      },
    };
  }

  /** Draw one frame of Kit onto a <canvas> (any size: the 120 x 120 box is scaled to fit, sharp on hi-dpi). */
  function paint(canvas, t, act, at) {
    const css = canvas.clientWidth || Number(canvas.getAttribute('width')) || 120;
    const px = Math.round(css * (root.devicePixelRatio || 1));
    if (canvas.width !== px) { canvas.width = px; canvas.height = px; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, px, px);
    ctx.scale(px / 120, px / 120);
    ctx.beginPath();
    draw(cairoFor(ctx), t, act, at);
  }

  root.JCFox = { draw, paint, playAt, actFor, cairoFor, poseFor, PLAY, WORK, PLAYLIST, MOOD_SECONDS };
}(typeof window !== 'undefined' ? window : globalThis));
