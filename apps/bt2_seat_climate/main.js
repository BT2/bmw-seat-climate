'use strict';
/**
 * Seat Climate - heating and ventilation of every seat: Off / 1 / 2 / 3 by hand, and by itself from the outside
 * temperature (auto.js: limit, level and time for each function of each seat, all off until switched on).
 * The automation runs in the background from the head unit's start (app.json "autostart"), with or without the screen.
 * The car's side is seats.js; every value the car sends, every request and every step of the automation is in the app's
 * log (data/bt2_seat_climate.log).
 */
const path = require('path');
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Seats } = require('./seats');
const { Auto, LATE, COLD_CABIN } = require('./auto');
const { NAMES, pages, pageFor, isRear } = require('./pages');

const HEAT = '#ff5a4a', COOL = '#4aa8ff', GOOD = '#2fd27a', SHOW_MS = 8000;
const OCCUPIED = { person: 'Occupied', child: 'Child seat', empty: 'Empty', none: 'No seat sensor' };
const LATE_TEXT = { off: 'Off', cold: 'Cabin < ' + COLD_CABIN + ' °C', on: 'On' };
const levelText = (n) => (n === undefined ? '--' : n === 0 ? 'Off' : String(n));
const carText = (n) => (n === undefined ? '--' : n === 10 ? 'Ready to drive' : n >= 7 ? 'Ignition on' : 'Ignition off');

/* With or without the screen: the seats watched, the automation. */
async function background(bg) {
    const { settings, signals, log } = bg;
    let stopped = false;
    const allowed = () => !stopped;
    if (bg.onPanic) bg.onPanic((on) => { stopped = !!on; });
    const seats = new Seats({ signals, log, allowed });
    const auto = new Auto({ seats, settings, log, allowed, file: path.join(bg.dataDir, 'auto.json') });
    auto.load();
    seats.start().catch((e) => log.error('seats: ' + ((e && e.stack) || e)));
    setInterval(() => { try { auto.tick(); } catch (e) { log.error('auto: ' + ((e && e.stack) || e)); } }, 1000);
    return { seats, auto, allowed };
}

mgu.run({
    background,
    async start(ctx) {
        const { settings } = ctx, { seats, auto, allowed } = ctx.background || await background(ctx);
        let seat = 'driver';
        const list = () => pages(settings.get('rearSeats'));
        const go = (i) => { const l = list(); seat = l[((i % l.length) + l.length) % l.length]; return render(); };

        /** What the last request or the automation says, under the levels. */
        function line(t, kind) {
            const j = seats.job(seat, kind), a = auto.text(seat, kind), recent = j && (j.status === 'sending' || Date.now() - j.at < SHOW_MS);
            if (recent && j.status === 'failed') return [levelText(j.level) + ' not set: ' + j.why, t.warn];
            if (a) return ['Auto: ' + a, t.text];
            if (!recent) return ['Auto is off', t.dim];
            return j.status === 'ok' ? [levelText(j.level) + ': confirmed by the car', GOOD] : ['Sending ' + levelText(j.level) + ' ...', t.dim];
        }

        /** A choice with - and +: label, value. */
        function stepper(cv, t, x, y, w, kind, field, label, value) {
            const key = kind + field, go1 = (dir) => () => { auto.step(seat, kind, field, dir); return render(); };
            cv.text(label, x, y + 31, 20, t.dim, { font: 'bold' });
            G.button(cv, t, x + w - 236, y, 60, 48, '-', go1(-1), { key: key + '-' });
            cv.text(value, x + w - 118, y + 33, 24, t.text, { font: 'bold', align: 'center' });
            G.button(cv, t, x + w - 60, y, 60, 48, '+', go1(1), { key: key + '+' });
        }

        /** One function of the seat on show: the car's level, the choice by hand, the automation. */
        function card(cv, t, x, kind, title, color) {
            const n = seats.level(seat, kind), c = auto.conf(seat, kind), w = 748, l = x + 36, half = 326, r = x + w - 36 - half;
            G.panel(cv, t, x, 52, w, 380, title);
            cv.text(levelText(n), l, 150, 46, n ? color : t.text, { font: 'bold' });
            for (let i = 1; i <= 3; i++) cv.roundRect(x + 260 + (i - 1) * 152, 122, 136, 24, 6, n >= i ? color : '#ffffff1f');
            G.segment(cv, t, l, 166, w - 72, 56, [0, 1, 2, 3].map((v) => ({
                label: v ? String(v) : 'Off', key: kind + v, on: n === v,
                run: () => { auto.byHand(seat, kind); seats.set(seat, kind, v); return render(); },
            })));
            const s = line(t, kind);
            cv.text(s[0], l, 251, 22, s[1]);
            cv.text('AUTO', l, 297, 20, t.dim, { font: 'bold' });
            const flip = () => { auto.change(seat, kind, 'on', !c.on); return render(); };
            // the rear bench cannot tell a child seat from a person: asked twice
            G.button(cv, t, l + half - 236, 266, 236, 48, c.on ? 'On' : 'Off', flip, { key: kind + 'auto', primary: c.on, confirm: isRear(seat) && !c.on });
            stepper(cv, t, r, 266, half, kind, 'limit', kind === 'heat' ? 'BELOW' : 'ABOVE', c.limit + ' °C');
            stepper(cv, t, l, 320, half, kind, 'level', 'LEVEL', String(c.level));
            stepper(cv, t, r, 320, half, kind, 'minutes', 'TIME', c.minutes ? c.minutes + ' min' : 'No limit');
            // someone who gets in after the first minutes of a drive: does it still start by itself?
            if (seat === 'driver') return;
            cv.text('LATE ENTRY', l, 405, 20, t.dim, { font: 'bold' });
            G.segment(cv, t, l + 156, 374, w - 72 - 156, 48, LATE[kind].map((v) => ({
                label: LATE_TEXT[v], key: kind + 'late' + v, on: c.late === v, run: () => { auto.change(seat, kind, 'late', v); return render(); },
            })));
        }

        function render() {
            const t = ctx.theme(), l = list(), i = pageFor(l, seat);
            seat = l[i];
            const cv = ctx.canvas(1600, 520).clear(t.bg), temp = seats.tempC(), cabin = seats.cabinC();
            G.frame(cv, t, l.map((s) => NAMES[s]), i, [!allowed() && { text: 'STOPPED' }]);
            card(cv, t, 36, 'heat', 'Heating', HEAT);
            if (!isRear(seat) || settings.get('rearCool')) card(cv, t, 816, 'cool', 'Ventilation', COOL);
            if (isRear(seat)) cv.text('In the rear the car cannot tell a child seat from a person: leave Auto off with a child seat.', 72, 456, 20, t.warn);
            [['OUTSIDE', temp === undefined ? '--' : temp.toFixed(1) + ' °C'], ['CABIN', cabin === undefined ? '--' : (cabin > 6 ? cabin.toFixed(1) : '6 or less') + ' °C'], ['SEAT', OCCUPIED[seats.occupancy(seat)] || '--'], ['CAR', carText(seats.state)]]
                .forEach((r, k) => {
                    cv.text(r[0], 72 + k * 380, 490, 18, t.dim, { font: 'bold' });
                    cv.text(r[1], 72 + k * 380 + 110, 492, 26, t.text, { font: 'bold' });
                });
            return ctx.ui.image('MAIN_GFX', cv);
        }

        ctx.ui.onClick('BTN_PAGE', () => go(pageFor(list(), seat) + 1));
        if (ctx.onTab) ctx.onTab(go);
        ctx.loop('MAIN', 5, render);
    },
});
