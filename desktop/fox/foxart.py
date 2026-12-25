"""Kit's drawings and animations (cairo). Everything is drawn in a 120 x 120 box; the window scales it.

The web app draws the very same fox: public/foxart.js is a line-by-line copy of this file for the browser's canvas
(test/foxart.test.js runs both and compares every drawing step). Change one, change the other.

draw(cr, t, act, at, info) draws one frame:
  t     seconds on the clock (breathing, blinking, wagging); both faces use the server's clock, so they move together
  act   what Kit is doing:
          working  'search' (magnifying glass, sniffing)   'dig' (digging out apply links, links pop up)
                   'research' (spare time: studies a job post with the glass for its company link / description)
          playing  'sit' (looks around)  'ball' (bats a ball of yarn)  'butterfly' (watches one fly)
                   'chase' (chases its tail, gets dizzy)  'stretch' (stretch + yawn)  'read' (a little book)
                   'wash' (washes its face)
          moods    'happy' (found jobs: hops, hearts)  'sleep' (nightcap, z z z)  'confused' ('?')  'sad'
  at    seconds since this act began
  info  {'progress': 0..1 or None}

act_for(kit, now) picks the act from the bot's status (the same rule in the browser), play_at(now) the game.
"""
import math

import cairo

ORANGE = (0.976, 0.565, 0.235)
ORANGE_LIGHT = (1.0, 0.706, 0.400)
ORANGE_DARK = (0.890, 0.420, 0.150)
LINE = (0.620, 0.290, 0.110)
CREAM = (1.0, 0.969, 0.925)
DARK = (0.235, 0.165, 0.130)
EYE = (0.165, 0.100, 0.085)
PINK = (1.0, 0.700, 0.770)
BLUSH = (1.0, 0.500, 0.580)
SCARF = (0.330, 0.520, 0.960)
SCARF_DARK = (0.230, 0.380, 0.800)
WHITE = (1, 1, 1)

PLAY = ['sit', 'ball', 'butterfly', 'chase', 'stretch', 'read', 'wash']
WORK = ['search', 'dig']
MOOD_SECONDS = 8  # happy (found jobs) / sad (a failed sniff) right after a sniff ends

# What Kit plays while it waits, in turn (act, seconds). It runs on the clock, so the desktop fox and the web
# page play the same game at the same moment.
PLAYLIST = [('sit', 8), ('ball', 11), ('sit', 7), ('butterfly', 12), ('sit', 6), ('chase', 6.5), ('sit', 8),
            ('read', 13), ('sit', 6), ('stretch', 6), ('sit', 7), ('wash', 6), ('sit', 6), ('ball', 10),
            ('sit', 7), ('butterfly', 11), ('sit', 6), ('read', 12)]


def play_at(now):
    """(act, seconds into it) of the playlist at clock time `now` (seconds)."""
    total = sum(d for _, d in PLAYLIST)
    pos = now % total
    for act, d in PLAYLIST:
        if pos < d:
            return act, pos
        pos -= d
    return 'sit', 0.0


def act_for(kit, now):
    """(act, seconds into it) for a bot's status (the seeker from /api/bots/status); `now` = server clock, seconds."""
    if not kit or kit.get('state') == 'off':
        return 'sleep', 0.0
    if kit.get('state') == 'running':
        p = kit.get('progress') or {}
        started = (p.get('startedAt') or 0) / 1000
        return ('dig' if p.get('phase') == 'dig' else 'search'), (max(0.0, now - started) if started else 0.0)
    last = kit.get('lastRun') or {}
    end = (last.get('endMs') or 0) / 1000
    if end and 0 <= now - end < MOOD_SECONDS:
        if last.get('kind') == 'found':
            return 'happy', now - end
        if last.get('kind') == 'error':
            return 'sad', now - end
    chore = kit.get('chore')
    if chore:  # spare time: older jobs' descriptions and company links
        started = (chore.get('startedAt') or 0) / 1000
        return 'research', (max(0.0, now - started) if started else 0.0)
    return play_at(now)


# ------------------------------------------------------------------ helpers
def quad(cr, cx, cy, x, y):
    x0, y0 = cr.get_current_point()
    cr.curve_to(x0 + 2 / 3 * (cx - x0), y0 + 2 / 3 * (cy - y0), x + 2 / 3 * (cx - x), y + 2 / 3 * (cy - y), x, y)


def mirror_path(cr, x0, y0, segs):
    """A shape symmetric around x = 60: `segs` are the quads of its right half, from (x0, y0) on the middle line
    down to a point on it; the left half is drawn back up as their mirror image."""
    cr.move_to(x0, y0)
    pts = [(x0, y0)]
    for cx, cy, x, y in segs:
        quad(cr, cx, cy, x, y)
        pts.append((x, y))
    for i in range(len(segs) - 1, -1, -1):
        cx, cy = segs[i][0], segs[i][1]
        x, y = pts[i]
        quad(cr, 120 - cx, cy, 120 - x, y)
    cr.close_path()


def ellipse(cr, cx, cy, rx, ry):
    cr.save()
    cr.translate(cx, cy)
    cr.scale(max(rx, 0.01), max(ry, 0.01))
    cr.arc(0, 0, 1, 0, 2 * math.pi)
    cr.restore()


def fill(cr, rgb, a=1.0):
    cr.set_source_rgba(rgb[0], rgb[1], rgb[2], a)
    cr.fill()


def stroke(cr, rgb, w, a=1.0):
    cr.set_source_rgba(rgb[0], rgb[1], rgb[2], a)
    cr.set_line_width(w)
    cr.set_line_cap(cairo.LINE_CAP_ROUND)
    cr.set_line_join(cairo.LINE_JOIN_ROUND)
    cr.stroke()


def fur(cr, x0, y0, x1, y1):
    """A soft orange gradient (light top-left)."""
    g = cairo.LinearGradient(x0, y0, x1, y1)
    g.add_color_stop_rgba(0, ORANGE_LIGHT[0], ORANGE_LIGHT[1], ORANGE_LIGHT[2], 1)
    g.add_color_stop_rgba(0.55, ORANGE[0], ORANGE[1], ORANGE[2], 1)
    g.add_color_stop_rgba(1, ORANGE_DARK[0], ORANGE_DARK[1], ORANGE_DARK[2], 1)
    return g


def fur_fill(cr, g):
    """Fill the path with fur and give it a soft outline."""
    cr.set_source(g)
    cr.fill_preserve()
    stroke(cr, LINE, 1.3, 0.45)


def ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


# ------------------------------------------------------------------ poses
def pose_for(t, act, at):
    """How Kit holds itself right now, plus the props around it."""
    p = dict(hop=0.0, sx=1.0, sy=1.0, lean=0.0, head_y=0.0, tilt=0.0, ear_l=0.0, ear_r=0.0, tail=0.0, tail_amp=8.0,
             tail_speed=2.4, eyes='open', look=(0.0, 0.0), lid=0.0, brows='', mouth='smile', paw_l=0.0, paw_r=0.0,
             paw_lx=0.0, paw_rx=0.0, props=[], blink=True, hat='cap')
    twitch = 2.2 * max(0.0, math.sin(t * 1.1)) ** 40  # an ear twitch now and then
    p['ear_r'] = -6 * twitch

    if act == 'sit':
        p['look'] = (2.8 * math.sin(at * 0.6), 0.8 * math.sin(at * 0.37))
        p['tilt'] = 4 * math.sin(at * 0.45)
        p['tail_speed'] = 1.6
    elif act == 'search':
        mx = 60 + 30 * math.sin(t * 1.7)
        p.update(lid=0.28, brows='focus', tail_speed=5.0, tail_amp=10, mouth='smile', ear_l=-4, ear_r=-4)
        p['look'] = (clamp((mx - 60) / 9, -3, 3), 2.2)
        p['tilt'] = (mx - 60) / 5
        p['hop'] = -abs(math.sin(t * 5.2)) * 3
        p['paw_r'] = 9
        p['paw_rx'] = (mx - 74) * 0.25
        p['props'] = [('glass', mx, 93 + 2 * math.sin(t * 3.4)), ('sniff', t)]
    elif act == 'dig':
        p.update(lid=0.32, brows='focus', mouth='tongue', head_y=4, lean=0, tail_speed=6.0, tail_amp=12, ear_l=-6, ear_r=-6)
        p['look'] = (0, 3)
        p['paw_l'] = 6 * abs(math.sin(t * 13))
        p['paw_r'] = 6 * abs(math.sin(t * 13 + 1.6))
        p['sy'] = 0.97 + 0.02 * math.sin(t * 13)
        p['props'] = [('dirt', t), ('links', t)]
    elif act == 'happy':
        p.update(eyes='happy', mouth='open', tail_speed=7, tail_amp=14, ear_l=-5, ear_r=-5, blink=False)
        p['hop'] = -abs(math.sin(at * 7.5)) * 12
        p['sy'] = 1 + 0.05 * math.cos(at * 15)
        p['paw_l'] = p['paw_r'] = 8 + 4 * abs(math.sin(at * 7.5))
        p['props'] = [('hearts', at), ('sparkles', at)]
    elif act == 'sleep':
        p.update(eyes='closed', mouth='sleep', head_y=4, tilt=9, ear_l=14, ear_r=14, tail_speed=0.0, tail=-10, blink=False, hat='night')
        p['sy'] = 1 + 0.03 * math.sin(t * 1.1)
        p['props'] = [('cap',), ('zzz', t)]
    elif act == 'research':
        # studying a job post through the glass: its company link and description are in there somewhere
        gx = 60 + 9 * math.sin(at * 1.6)
        gy = 90 + 4 * math.sin(at * 2.3)
        p.update(lid=0.22, brows='focus', mouth='smile', tail_speed=3.0, tail_amp=9, ear_l=-3, ear_r=-3, head_y=2)
        p['look'] = (clamp((gx - 60) / 3, -3, 3), 3.0)
        p['tilt'] = (gx - 60) / 3
        p['paw_l'] = 11
        p['paw_lx'] = 2
        p['paw_r'] = 13
        p['paw_rx'] = (gx - 70) * 0.5
        p['props'] = [('paper', at), ('glass', gx, gy), ('twinkle', gx, gy, at)]
    elif act == 'confused':
        p.update(tilt=13, mouth='flat', ear_l=12, ear_r=-4, tail_speed=0.8)
        p['look'] = (2.5, -1.5)
        p['props'] = [('question', t)]
    elif act == 'sad':
        p.update(lid=0.25, brows='worried', mouth='frown', ear_l=18, ear_r=18, head_y=2, tail_speed=0.5, tail=-6)
        p['look'] = (0, 2)
    elif act == 'ball':
        # the ball rolls away to the left and comes back; Kit bats it when it's close
        cycle = (at * 0.55) % 1.0
        bx = 30 - 95 * math.sin(math.pi * cycle)  # 30 (at the paw) -> -65 -> 30
        near = 1 - clamp(abs(bx - 30) / 18, 0, 1)
        p['look'] = (clamp((bx - 44) / 12, -3.2, 2), 2.0)
        p['tilt'] = clamp((bx - 50) / 6, -9, 4)
        p['paw_l'] = 10 * near
        p['paw_lx'] = -7 * near
        p['mouth'] = 'open' if near > 0.3 else 'smile'
        p['tail_speed'] = 4.5
        p['hop'] = -3 * near
        p['props'] = [('ball', bx, at)]
    elif act == 'butterfly':
        bx = 60 + 50 * math.sin(at * 0.7)
        by = 16 + 13 * math.sin(at * 1.55)
        p['look'] = (clamp((bx - 60) / 12, -3.2, 3.2), clamp((by - 50) / 12, -2.5, 1))
        p['tilt'] = clamp((bx - 60) / 6, -10, 10)
        p['mouth'] = 'open' if by > 22 else 'smile'
        p['tail_speed'] = 4.0
        reach = clamp((by - 24) / 6, 0, 1)
        p['hop'] = -8 * reach * abs(math.sin(at * 4))
        if bx > 60:
            p['paw_r'] = 12 * reach
        else:
            p['paw_l'] = 12 * reach
        p['props'] = [('butterfly', bx, by, at)]
    elif act == 'chase':
        if at < 4.2:
            p['sx'] = math.cos(at * 6.5)
            p['hop'] = -abs(math.sin(at * 6.5)) * 4
            p.update(eyes='happy', mouth='open', tail_speed=9, tail_amp=18, blink=False)
        else:
            p.update(eyes='dizzy', mouth='open', tilt=8 * math.sin(at * 3), blink=False)
            p['props'] = [('stars', at)]
    elif act == 'stretch':
        k = ease(at / 1.2) - ease((at - 4.2) / 1.0)
        p['sy'] = 1 - 0.09 * k
        p['sx'] = 1 + 0.05 * k
        p['head_y'] = 5 * k
        p['paw_lx'] = -6 * k
        p['paw_rx'] = 6 * k
        yawn = 1.4 < at < 3.6
        p.update(eyes='closed' if yawn else 'open', mouth='yawn' if yawn else 'smile', blink=not yawn)
        p['ear_l'] = p['ear_r'] = 10 * k
        p['tail_speed'] = 1.0
    elif act == 'read':
        p.update(lid=0.3, mouth='smile', tail_speed=1.2)
        p['look'] = (1.5 * math.sin(at * 1.3), 3.0)
        p['head_y'] = 2
        p['tilt'] = 4
        p['paw_l'] = p['paw_r'] = 10
        p['paw_lx'] = 3
        p['paw_rx'] = -3
        p['props'] = [('book', at)]
    elif act == 'wash':
        rub = math.sin(at * 9)
        p.update(eyes='happy', mouth='smile', tilt=10, blink=False, tail_speed=1.4)
        p['paw_r'] = 28 + 3 * rub
        p['paw_rx'] = -7 + 2 * rub
        p['props'] = [('sparkles', at * 0.5)] if int(at) % 4 == 3 else []
    return p


# ------------------------------------------------------------------ the fox
def draw(cr, t, act='sit', at=0.0, info=None):
    p = pose_for(t, act, at)
    breathe = 1 + (0.03 if act == 'sleep' else 0.012) * math.sin(t * (1.1 if act == 'sleep' else 2.1))

    # shadow
    ellipse(cr, 60, 116, 30 + p['hop'] * 0.8, 4.2)
    fill(cr, (0, 0, 0), 0.14)

    # props on the ground behind Kit
    for pr in p['props']:
        if pr[0] == 'ball':
            draw_ball(cr, pr[1], pr[2])

    cr.save()
    cr.translate(60, 114 + p['hop'])
    cr.scale(p['sx'], p['sy'] * breathe)
    cr.translate(-60, -114)

    draw_tail(cr, t, p)
    draw_body(cr, p)
    draw_head(cr, t, p)
    draw_paws(cr, p)
    for pr in p['props']:
        if pr[0] == 'book':
            draw_book(cr, pr[1])
        elif pr[0] == 'paper':
            draw_paper(cr, pr[1])
        elif pr[0] == 'cap':
            draw_cap(cr, p)
    cr.restore()

    # props in front / in the air (not squashed with Kit)
    for pr in p['props']:
        kind = pr[0]
        if kind == 'glass':
            draw_glass(cr, pr[1], pr[2] + p['hop'], t)
        elif kind == 'sniff':
            draw_sniff(cr, pr[1], p)
        elif kind == 'dirt':
            draw_dirt(cr, pr[1])
        elif kind == 'links':
            draw_links(cr, pr[1])
        elif kind == 'hearts':
            draw_hearts(cr, pr[1])
        elif kind == 'sparkles':
            draw_sparkles(cr, pr[1])
        elif kind == 'zzz':
            draw_zzz(cr, pr[1])
        elif kind == 'question':
            draw_question(cr, pr[1])
        elif kind == 'butterfly':
            draw_butterfly(cr, pr[1], pr[2], pr[3])
        elif kind == 'stars':
            draw_stars(cr, pr[1])
        elif kind == 'twinkle':
            draw_twinkle(cr, pr[1], pr[2] + p['hop'], pr[3])


def draw_tail(cr, t, p):
    ang = p['tail'] + (p['tail_amp'] * math.sin(t * p['tail_speed']) if p['tail_speed'] else 0)
    cr.save()
    cr.translate(74, 106)
    cr.rotate(math.radians(ang))
    cr.translate(-74, -106)
    # a big fluffy tail, curling up, with tufts along its edge
    cr.move_to(70, 110)
    quad(cr, 106, 118, 114, 90)
    quad(cr, 121, 70, 111, 52)
    quad(cr, 108, 44, 102, 47)
    quad(cr, 98, 42, 93, 47)
    quad(cr, 87, 46, 89, 54)
    quad(cr, 101, 80, 70, 110)
    cr.close_path()
    fur_fill(cr, fur(cr, 92, 48, 112, 112))
    # cream tip
    cr.move_to(111, 52)
    quad(cr, 108, 44, 102, 47)
    quad(cr, 98, 42, 93, 47)
    quad(cr, 87, 46, 89, 54)
    quad(cr, 92, 62, 98, 63)
    quad(cr, 102, 68, 107, 65)
    quad(cr, 112, 66, 114, 61)
    quad(cr, 114, 56, 111, 52)
    cr.close_path()
    fill(cr, CREAM)
    cr.restore()


def draw_body(cr, p):
    cr.save()
    cr.translate(60, 114)
    cr.rotate(math.radians(p['lean']))
    cr.translate(-60, -114)
    # a round little bean of a body
    mirror_path(cr, 60, 84, [(80, 84, 82, 100), (85, 114, 76, 115), (68, 116, 60, 116)])
    fur_fill(cr, fur(cr, 40, 82, 80, 116))
    # cream tummy
    ellipse(cr, 60, 104, 12, 11)
    fill(cr, CREAM)
    # feet with toe beans
    for x in (47, 73):
        ellipse(cr, x, 113.5, 8.5, 4.8)
        fill(cr, DARK)
        ellipse(cr, x, 113.8, 3.0, 2.0)
        fill(cr, PINK, 0.85)
        for dx in (-3.6, 0, 3.6):
            ellipse(cr, x + dx, 110.9, 1.25, 1.0)
            fill(cr, PINK, 0.85)
    # a little blue bandana with white dots
    cr.move_to(42, 87)
    quad(cr, 60, 95, 78, 87)
    quad(cr, 72, 97, 61, 103)
    quad(cr, 59, 104, 57, 102)
    quad(cr, 48, 97, 42, 87)
    cr.close_path()
    cr.set_source_rgba(SCARF[0], SCARF[1], SCARF[2], 1)
    cr.fill_preserve()
    stroke(cr, SCARF_DARK, 1.2, 0.8)
    for x, y in ((53, 93), (63, 95.5), (59, 99.5), (69, 92.5)):
        ellipse(cr, x, y, 1.2, 1.2)
        fill(cr, WHITE, 0.9)
    cr.restore()


def draw_paws(cr, p):
    for side, x, sx in (('l', 52, 44), ('r', 68, 76)):
        lift = p['paw_' + side]
        dx = p['paw_' + side + 'x']
        y = 104 - lift
        # a short furry arm from the side of the body
        cx = (sx + x + dx) / 2 + (-3 if side == 'l' else 3)
        cy = (92 + y) / 2
        cr.move_to(sx, 91)
        quad(cr, cx, cy, x + dx, y)
        stroke(cr, LINE, 8.6, 0.4)
        cr.move_to(sx, 91)
        quad(cr, cx, cy, x + dx, y)
        stroke(cr, ORANGE, 7)
        ellipse(cr, x + dx, y + 1, 5, 4.6)
        fill(cr, DARK)
        ellipse(cr, x + dx - 1.2, y - 0.2, 1.4, 1.1)
        fill(cr, WHITE, 0.2)


CHEEKS = [(108, 64, 112, 70), (106, 71, 103, 72), (108, 75, 108, 79), (101, 80, 95, 80), (82, 89, 60, 89)]


def head_path(cr):
    """Kit's round head with fluffy cheek tufts."""
    mirror_path(cr, 60, 19, [(99, 19, 103, 47), (105, 57, 102, 63)] + CHEEKS)


def draw_head(cr, t, p):
    cr.save()
    cr.translate(0, p['head_y'])
    cr.translate(60, 82)
    cr.rotate(math.radians(p['tilt']))
    cr.translate(-60, -82)

    # ears (rotate around their base; + = droop outward)
    for side in (-1, 1):
        cr.save()
        cr.translate(60 + side * 25, 33)
        cr.rotate(math.radians(side * (p['ear_l'] if side < 0 else p['ear_r'])))
        cr.scale(side, 1)  # draw the left ear, mirror it for the right
        cr.move_to(-12, 9)
        quad(cr, -19, -13, -10, -27)
        quad(cr, -7, -31, -3, -27)
        quad(cr, 8, -17, 13, 1)
        cr.close_path()
        fur_fill(cr, fur(cr, -12, -30, 10, 8))
        # a dark tip
        cr.save()
        cr.move_to(-12, 9)
        quad(cr, -19, -13, -10, -27)
        quad(cr, -7, -31, -3, -27)
        quad(cr, 8, -17, 13, 1)
        cr.close_path()
        cr.clip()
        ellipse(cr, -7, -31, 10, 9)
        fill(cr, DARK)
        cr.restore()
        # fluffy pink inside
        cr.move_to(-7, 5)
        quad(cr, -12, -9, -8, -19)
        quad(cr, 1, -12, 7, 0)
        cr.close_path()
        fill(cr, PINK)
        cr.move_to(-5, 4)
        quad(cr, -5, -3, -2, -6)
        stroke(cr, CREAM, 1.4, 0.9)
        cr.restore()

    # head
    head_path(cr)
    g = cairo.RadialGradient(46, 34, 4, 60, 52, 54)
    g.add_color_stop_rgba(0, ORANGE_LIGHT[0], ORANGE_LIGHT[1], ORANGE_LIGHT[2], 1)
    g.add_color_stop_rgba(0.6, ORANGE[0], ORANGE[1], ORANGE[2], 1)
    g.add_color_stop_rgba(1, ORANGE_DARK[0], ORANGE_DARK[1], ORANGE_DARK[2], 1)
    fur_fill(cr, g)
    # cream face (cheeks and muzzle)
    mirror_path(cr, 60, 64, [(66, 70.5, 77, 67.5), (93, 63, 103.4, 55), (105, 59, 102, 63)] + CHEEKS)
    fill(cr, CREAM)
    head_path(cr)
    stroke(cr, LINE, 1.3, 0.45)
    # a lighter mark on the forehead
    ellipse(cr, 60, 32, 8, 4.5)
    fill(cr, ORANGE_LIGHT, 0.7)

    draw_eyes(cr, t, p)

    # brows
    if p['brows'] == 'focus':
        for side in (-1, 1):
            cr.move_to(60 + side * 25, 41.5)
            cr.line_to(60 + side * 12, 44.5)
            stroke(cr, LINE, 2.4)
    elif p['brows'] == 'worried':
        for side in (-1, 1):
            cr.move_to(60 + side * 25, 44.5)
            cr.line_to(60 + side * 12, 41)
            stroke(cr, LINE, 2.4)

    # blush
    for x in (31, 89):
        cr.save()
        cr.translate(x, 69)
        cr.scale(1, 0.6)
        g = cairo.RadialGradient(0, 0, 0, 0, 0, 8)
        g.add_color_stop_rgba(0, BLUSH[0], BLUSH[1], BLUSH[2], 0.75)
        g.add_color_stop_rgba(1, BLUSH[0], BLUSH[1], BLUSH[2], 0)
        cr.arc(0, 0, 8, 0, 2 * math.pi)
        cr.set_source(g)
        cr.fill()
        cr.restore()
    # whisker dots
    for side in (-1, 1):
        for dx, dy in ((10, 70), (12.5, 72.6), (9.5, 74.6)):
            ellipse(cr, 60 + side * dx, dy, 0.75, 0.75)
            fill(cr, LINE, 0.45)

    # nose
    cr.move_to(56, 66)
    quad(cr, 60, 64.2, 64, 66)
    quad(cr, 63, 69.6, 60, 70)
    quad(cr, 57, 69.6, 56, 66)
    cr.close_path()
    fill(cr, DARK)
    ellipse(cr, 58.7, 66.2, 1.4, 0.75)
    fill(cr, WHITE, 0.75)

    # mouth
    m = p['mouth']
    if m == 'smile':  # a little :3
        cr.move_to(55, 71.5)
        quad(cr, 57.5, 74.6, 60, 71.8)
        quad(cr, 62.5, 74.6, 65, 71.5)
        stroke(cr, DARK, 1.6)
    elif m == 'open' or m == 'tongue':
        cr.move_to(54.5, 71.2)
        quad(cr, 60, 81, 65.5, 71.2)
        quad(cr, 60, 73.2, 54.5, 71.2)
        cr.close_path()
        fill(cr, (0.55, 0.16, 0.18))
        ellipse(cr, 60, 76.4 if m == 'open' else 78, 3.2, 2.2 if m == 'open' else 3)
        fill(cr, (1.0, 0.47, 0.55))
    elif m == 'yawn':
        ellipse(cr, 60, 74, 4.2, 5.2)
        fill(cr, (0.55, 0.16, 0.18))
        ellipse(cr, 60, 77, 2.6, 1.8)
        fill(cr, (1.0, 0.47, 0.55))
    elif m == 'flat':
        cr.move_to(56, 72.5)
        cr.line_to(64, 72.5)
        stroke(cr, DARK, 1.6)
    elif m == 'frown':
        cr.move_to(55.5, 74)
        quad(cr, 60, 70.5, 64.5, 74)
        stroke(cr, DARK, 1.6)
    elif m == 'sleep':
        cr.move_to(57, 72)
        quad(cr, 60, 73.5, 63, 72)
        stroke(cr, DARK, 1.5)
    if p['hat'] == 'cap':
        draw_ballcap(cr)
    cr.restore()


def draw_ballcap(cr):
    """Kit's blue cap with a paw badge, a fringe of fur peeking out under the brim."""
    # crown
    cr.move_to(36, 32)
    quad(cr, 37, 9, 60, 8)
    quad(cr, 83, 9, 84, 32)
    quad(cr, 60, 27, 36, 32)
    cr.close_path()
    g = cairo.LinearGradient(40, 8, 80, 32)
    g.add_color_stop_rgba(0, 0.46, 0.63, 1.0, 1)
    g.add_color_stop_rgba(0.6, SCARF[0], SCARF[1], SCARF[2], 1)
    g.add_color_stop_rgba(1, SCARF_DARK[0], SCARF_DARK[1], SCARF_DARK[2], 1)
    cr.set_source(g)
    cr.fill_preserve()
    stroke(cr, SCARF_DARK, 1.2, 0.9)
    # panel seams and the button on top
    for x in (47, 73):
        cr.move_to(60, 8.5)
        quad(cr, (60 + x) / 2 + (x - 60) * 0.1, 14, x, 29.5)
        stroke(cr, SCARF_DARK, 0.9, 0.55)
    ellipse(cr, 60, 8.6, 2.6, 1.7)
    fill(cr, SCARF_DARK)
    # badge: a white circle with an orange paw
    ellipse(cr, 60, 19.5, 5, 5)
    fill(cr, WHITE)
    ellipse(cr, 60, 21, 2.1, 1.6)
    fill(cr, ORANGE)
    for dx, dy in ((-2.4, 18.2), (0, 17.2), (2.4, 18.2)):
        ellipse(cr, 60 + dx, dy, 0.85, 0.95)
        fill(cr, ORANGE)
    # fringe
    cr.move_to(51, 33)
    quad(cr, 53, 41, 56.5, 37.5)
    quad(cr, 60, 42.5, 63.5, 37.5)
    quad(cr, 67, 41, 69, 33)
    cr.close_path()
    fur_fill(cr, fur(cr, 51, 33, 69, 42))
    # brim
    cr.move_to(34, 31)
    quad(cr, 60, 24, 86, 31)
    quad(cr, 88, 36, 82, 37.5)
    quad(cr, 60, 32, 38, 37.5)
    quad(cr, 32, 36, 34, 31)
    cr.close_path()
    cr.set_source_rgba(SCARF_DARK[0], SCARF_DARK[1], SCARF_DARK[2], 1)
    cr.fill_preserve()
    stroke(cr, (0.16, 0.27, 0.62), 1.0, 0.9)
    cr.move_to(42, 32.6)
    quad(cr, 60, 28.6, 78, 32.6)
    stroke(cr, WHITE, 1.2, 0.35)


def draw_eyes(cr, t, p):
    mode = p['eyes']
    lx, ly = p['look']
    for side in (-1, 1):
        cx, cy = 60 + side * 17, 55
        if mode == 'closed':
            cr.move_to(cx - 6.5, cy + 0.5)
            quad(cr, cx, cy + 6, cx + 6.5, cy + 0.5)
            stroke(cr, EYE, 2.4)
            continue
        if mode == 'happy':
            cr.move_to(cx - 6.5, cy + 3)
            quad(cr, cx, cy - 6.5, cx + 6.5, cy + 3)
            stroke(cr, EYE, 2.6)
            continue
        if mode == 'dizzy':
            cr.save()
            cr.translate(cx, cy)
            cr.rotate(t * 6 * side)
            for i in range(26):
                a = i * 0.55
                r = 0.4 + i * 0.22
                if i == 0:
                    cr.move_to(r * math.cos(a), r * math.sin(a))
                else:
                    cr.line_to(r * math.cos(a), r * math.sin(a))
            cr.restore()
            stroke(cr, EYE, 1.6)
            continue
        if p['blink'] and (t % 4.6) > 4.45:
            cr.move_to(cx - 6.5, cy + 1)
            quad(cr, cx, cy + 3, cx + 6.5, cy + 1)
            stroke(cr, EYE, 2.4)
            continue
        ex, ey = cx + lx * 0.6, cy + ly * 0.5
        # a big shiny eye: dark, warm brown below, two sparkles
        ellipse(cr, ex, ey, 7.4, 8.8)
        g = cairo.RadialGradient(cx + lx, cy + ly + 4, 1, cx + lx, cy + ly, 9)
        g.add_color_stop_rgba(0, 0.50, 0.29, 0.17, 1)
        g.add_color_stop_rgba(1, EYE[0], EYE[1], EYE[2], 1)
        cr.set_source(g)
        cr.fill()
        ellipse(cr, cx + lx, cy + ly + 4.6, 4.2, 2.2)
        fill(cr, (0.80, 0.52, 0.32), 0.5)
        ellipse(cr, cx + lx + 2.4, cy + ly - 3.2, 3.0, 3.3)
        fill(cr, WHITE)
        ellipse(cr, cx + lx - 2.6, cy + ly + 2.4, 1.4, 1.4)
        fill(cr, WHITE, 0.9)
        # a lash flick at the outer corner
        cr.move_to(cx + side * 6.4, cy - 4.4)
        quad(cr, cx + side * 9, cy - 6, cx + side * 9.8, cy - 8.8)
        stroke(cr, EYE, 1.6)
        if p['lid'] > 0:  # a heavy lid (focused / sleepy)
            cr.save()
            ellipse(cr, ex, ey, 7.9, 9.3)
            cr.clip()
            cr.rectangle(cx - 10, cy - 11, 20, 2 + 18 * p['lid'])
            cr.set_source_rgba(ORANGE[0], ORANGE[1], ORANGE[2], 1)
            cr.fill()
            cr.move_to(cx - 8, cy - 9 + 18 * p['lid'])
            cr.line_to(cx + 8, cy - 9 + 18 * p['lid'])
            stroke(cr, LINE, 1.6)
            cr.restore()


# ------------------------------------------------------------------ props
def draw_glass(cr, x, y, t):
    cr.save()
    cr.translate(x, y)
    cr.rotate(math.radians(-25 + 10 * math.sin(t * 2)))
    cr.move_to(7, 7)
    cr.line_to(16, 16)
    stroke(cr, (0.45, 0.28, 0.18), 5)
    cr.arc(0, 0, 10, 0, 2 * math.pi)
    cr.set_source_rgba(0.80, 0.92, 1.0, 0.55)
    cr.fill_preserve()
    stroke(cr, (0.30, 0.32, 0.36), 2.8)
    cr.arc(0, 0, 6.5, math.radians(200), math.radians(260))
    stroke(cr, WHITE, 2)
    cr.restore()


def draw_sniff(cr, t, p):
    for i in range(3):
        k = (t * 1.3 + i / 3) % 1.0
        x = 60 + (12 + 22 * k) * (1 if i % 2 else -1)
        y = 67 + p['head_y'] - 14 * k
        ellipse(cr, x, y, 1.6 + 2.6 * k, 1.6 + 2.6 * k)
        fill(cr, (0.6, 0.62, 0.68), 0.45 * (1 - k))


def draw_dirt(cr, t):
    for i in range(7):
        k = (t * 1.6 + i / 7) % 1.0
        side = -1 if i % 2 else 1
        x = 60 + side * (10 + 38 * k)
        y = 112 - 34 * math.sin(math.pi * k)
        ellipse(cr, x, y, 2.2, 1.8)
        fill(cr, (0.47, 0.32, 0.20), 1 - k * 0.6)
    ellipse(cr, 60, 116, 18, 3)  # a little hole
    fill(cr, (0.36, 0.24, 0.15), 0.55)


def draw_links(cr, t):
    """Little chain links popping up: apply links being found."""
    for i in range(2):
        k = (t * 0.45 + i / 2) % 1.0
        x = 22 + 76 * i + 6 * math.sin(t * 2 + i)
        y = 96 - 70 * ease(k)
        a = 1 - ease((k - 0.7) / 0.3)
        cr.save()
        cr.translate(x, y)
        cr.rotate(math.radians(-35))
        for dx in (-4, 4):
            cr.new_sub_path()
            w, h, r = 11, 6, 3
            x0, y0 = dx - w / 2, -h / 2
            cr.arc(x0 + w - r, y0 + r, r, -math.pi / 2, math.pi / 2)
            cr.arc(x0 + r, y0 + r, r, math.pi / 2, 3 * math.pi / 2)
            cr.close_path()
            stroke(cr, (0.22, 0.45, 0.95), 2.2, a)
        cr.restore()


def draw_ball(cr, x, at):
    y = 108
    # the yarn's loose end
    cr.move_to(x + 7, y + 3)
    quad(cr, x + 20, y + 9, x + 30, y + 6)
    stroke(cr, (0.86, 0.32, 0.45), 1.2, 0.8)
    ellipse(cr, x, y, 8, 8)
    fill(cr, (0.93, 0.38, 0.52))
    cr.save()
    cr.translate(x, y)
    cr.rotate(-x / 8)
    for k in (-4, 0, 4):
        cr.move_to(-7, k)
        quad(cr, 0, k + 4, 7, k)
        stroke(cr, (0.75, 0.22, 0.36), 1.1)
    cr.restore()
    ellipse(cr, x - 2.5, y - 3, 2, 1.4)
    fill(cr, WHITE, 0.5)


def draw_butterfly(cr, x, y, at):
    flap = abs(math.sin(at * 14))
    cr.save()
    cr.translate(x, y)
    cr.rotate(math.radians(10 * math.sin(at * 2)))
    for side in (-1, 1):
        cr.save()
        cr.scale(side * (0.25 + 0.75 * flap), 1)
        ellipse(cr, 4.5, -2.5, 4.5, 3.8)
        fill(cr, (0.55, 0.45, 0.98))
        ellipse(cr, 3.5, 3, 3, 2.6)
        fill(cr, (0.98, 0.62, 0.86))
        cr.restore()
    ellipse(cr, 0, 0, 0.9, 4)
    fill(cr, DARK)
    cr.restore()


def draw_book(cr, at):
    cr.save()
    cr.translate(60, 95)
    cr.rotate(math.radians(-6))
    for side in (-1, 1):
        cr.move_to(0, -6)
        quad(cr, side * 8, -9, side * 15, -6)
        cr.line_to(side * 15, 6)
        quad(cr, side * 8, 3, 0, 6)
        cr.close_path()
        cr.set_source_rgba(0.99, 0.98, 0.94, 1)
        cr.fill_preserve()
        stroke(cr, (0.30, 0.52, 0.78), 1.4)
        for k in (-2, 1, 4):
            cr.move_to(side * 3, k - 1)
            cr.line_to(side * 12, k - 1)
            stroke(cr, (0.70, 0.72, 0.76), 0.9)
    # a page turning now and then
    k = (at % 3.0) / 0.6
    if k < 1:
        w = 15 * math.cos(math.pi * k)
        cr.move_to(0, -6)
        cr.line_to(w, -7)
        cr.line_to(w, 5)
        cr.line_to(0, 6)
        cr.close_path()
        cr.set_source_rgba(1, 1, 0.97, 1)
        cr.fill_preserve()
        stroke(cr, (0.70, 0.72, 0.76), 0.8)
    cr.restore()


def draw_paper(cr, at):
    """A job post Kit is studying: title, lines of text, and a link at the bottom."""
    cr.save()
    cr.translate(60, 96)
    cr.rotate(math.radians(-5))
    cr.rectangle(-14, -15, 28, 30)
    cr.set_source_rgba(1, 1, 0.98, 1)
    cr.fill_preserve()
    stroke(cr, (0.70, 0.72, 0.76), 1.0)
    ellipse(cr, -9, -10, 2.6, 2.6)
    fill(cr, ORANGE)
    cr.rectangle(-5, -12, 15, 3.2)
    cr.set_source_rgba(SCARF[0], SCARF[1], SCARF[2], 1)
    cr.fill()
    for k in range(4):
        cr.move_to(-10, -3 + k * 3.6)
        cr.line_to(10 - (k % 2) * 5, -3 + k * 3.6)
        stroke(cr, (0.72, 0.74, 0.78), 1.0)
    # the link it is after, glowing now and then
    glow = 0.55 + 0.45 * math.sin(at * 3)
    for dx in (-2.6, 2.6):
        cr.new_sub_path()
        cr.arc(dx - 1.5, 11, 1.6, math.pi / 2, 3 * math.pi / 2)
        cr.arc(dx + 1.5, 11, 1.6, -math.pi / 2, math.pi / 2)
        cr.close_path()
        stroke(cr, (0.22, 0.45, 0.95), 1.3, glow)
    cr.restore()


def draw_twinkle(cr, x, y, at):
    """A sparkle at the glass now and then: something found."""
    k = (at % 3.2) / 3.2
    if k > 0.78:
        s = math.sin(math.pi * (k - 0.78) / 0.22)
        star(cr, x + 9, y - 11, 1.5 + 3.5 * s, (1.0, 0.82, 0.25), s)


def draw_cap(cr, p):
    cr.save()
    cr.translate(0, p['head_y'])
    cr.translate(60, 82)
    cr.rotate(math.radians(p['tilt']))
    cr.translate(-60, -82)
    cr.move_to(27, 32)
    quad(cr, 48, 4, 88, 0)
    quad(cr, 82, 16, 95, 32)
    quad(cr, 60, 22, 27, 32)
    cr.close_path()
    fill(cr, (0.36, 0.45, 0.85))
    cr.move_to(26, 33)
    quad(cr, 60, 21, 96, 33)
    stroke(cr, WHITE, 5)
    ellipse(cr, 90, 1, 5, 5)
    fill(cr, WHITE)
    cr.restore()


def draw_hearts(cr, at):
    for i in range(5):
        k = (at * 0.55 + i / 5) % 1.0
        x = 14 + i * 23 + 6 * math.sin(at * 3 + i)
        y = 40 - 44 * k
        heart(cr, x, y, 5 + 3 * (1 - k), (1.0, 0.38, 0.52), 1 - k)


def heart(cr, x, y, s, rgb, a):
    cr.save()
    cr.translate(x, y)
    cr.scale(s / 10, s / 10)
    cr.move_to(0, 3)
    cr.curve_to(0, -3, -10, -3, -10, 3)
    cr.curve_to(-10, 8, -3, 11, 0, 15)
    cr.curve_to(3, 11, 10, 8, 10, 3)
    cr.curve_to(10, -3, 0, -3, 0, 3)
    cr.restore()
    fill(cr, rgb, a)


def star(cr, x, y, r, rgb, a, rot=0.0):
    cr.save()
    cr.translate(x, y)
    cr.rotate(rot)
    for i in range(8):
        rr = r if i % 2 == 0 else r * 0.38
        ang = i * math.pi / 4
        if i == 0:
            cr.move_to(rr * math.sin(ang), -rr * math.cos(ang))
        else:
            cr.line_to(rr * math.sin(ang), -rr * math.cos(ang))
    cr.close_path()
    cr.restore()
    fill(cr, rgb, a)


def draw_sparkles(cr, at):
    for i, (x, y) in enumerate(((16, 30), (104, 22), (100, 70), (20, 76))):
        k = (math.sin(at * 4 + i * 1.7) + 1) / 2
        star(cr, x, y, 2 + 3.5 * k, (1.0, 0.82, 0.25), 0.4 + 0.6 * k)


def draw_stars(cr, at):
    for i in range(3):
        a = at * 4 + i * 2 * math.pi / 3
        star(cr, 60 + 30 * math.cos(a), 18 + 7 * math.sin(a), 4.5, (1.0, 0.80, 0.20), 1, a)


def draw_zzz(cr, t):
    for i in range(3):
        k = (t * 0.3 + i / 3) % 1.0
        cr.set_source_rgba(0.45, 0.52, 0.80, 1 - k)
        text(cr, 'z', 92 + 12 * k + 3 * math.sin(k * 7), 22 - 24 * k, 9 + 8 * k)


def draw_question(cr, t):
    cr.set_source_rgba(0.42, 0.45, 0.85, 1)
    text(cr, '?', 96, 20 + 2.5 * math.sin(t * 3), 24)


def text(cr, s, x, y, size):
    cr.select_font_face('Sans', cairo.FONT_SLANT_NORMAL, cairo.FONT_WEIGHT_BOLD)
    cr.set_font_size(size)
    cr.move_to(x, y)
    cr.show_text(s)
