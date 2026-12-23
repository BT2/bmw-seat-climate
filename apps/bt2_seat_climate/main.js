'use strict';
/**
 * Seat Climate - heating and ventilation of every seat: Off / 1 / 2 / 3 by hand, and by itself from the outside
 * temperature (auto.js: limit, level and time for each function of each seat, all off until switched on). On the
 * driver's page also the steering wheel's heating, on or off, with an automation of its own.
 * The automation runs in the background from the head unit's start (app.json "autostart"), with or without the screen;
 * with the setting "Autostart" off only from the moment the app is opened (engine.js).
 * The car's side is seats.js; every value the car sends, every request and every step of the automation is in the app's
 * log (data/bt2_seat_climate.log).
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { engine } = require('./engine');
const { LATE, COLD_CABIN } = require('./auto');
const { NAMES, pages, pageFor, isRear } = require('./pages');
const { resetRow } = require('./reset');
const { icon } = require('./icons');

const HEAT = '#ff5a4a', COOL = '#4aa8ff', GOOD = '#2fd27a', SHOW_MS = 8000;
const OCCUPIED = { person: 'Occupied', child: 'Child seat', object: 'Not a person', empty: 'Empty', unbelted: 'Belt open', none: 'No seat sensor' };
const LATE_TEXT = { off: 'Off', cold: 'Cabin < ' + COLD_CABIN + ' °C', on: 'On' };
const levelText = (n) => (n === undefined ? '--' : n === 0 ? 'Off' : String(n));
const wheelText = (n) => (n === undefined ? '--' : n ? 'On' : 'Off');
const carText = (n) => (n === undefined ? '--' : n === 10 ? 'Ready to drive' : n >= 7 ? 'Ignition on' : 'Ignition off');

const background = async (bg) => engine(bg);           // with or without the screen

mgu.run({
    background,
    async start(ctx) {
        const { settings } = ctx, { seats, auto, allowed, begin } = ctx.background || await background(ctx);
        let seat = 'driver';
        const list = () => pages(settings.get('rearSeats'));
        const go = (i) => { const l = list(); seat = l[((i % l.length) + l.length) % l.length]; return render(); };

        /** Not the driver's seat, and no sensor of it that can tell a child seat from a person has said anything. */
        const unsure = () => isRear(seat) || (seat !== 'driver' && (seats.byBelt(seat) || [undefined, 'none'].indexOf(seats.occupancy(seat)) >= 0));
        /** A press on a level. */
        const press = (kind, v) => () => { auto.hand(seat, kind, v); return render(); };
        const seatText = () => { const o = seats.occupancy(seat); return o === 'person' && seats.byBelt(seat) ? 'Belt fastened' : OCCUPIED[o] || '--'; };

        /** What the last request or the automation says, under the levels. */
        function line(t, kind) {
            const say = kind === 'wheel' ? wheelText : levelText;
            const j = seats.job(seat, kind), a = auto.text(seat, kind), recent = j && (j.status === 'sending' || Date.now() - j.at < SHOW_MS);
            if (recent && j.status === 'failed') return [say(j.level) + ' not set: ' + j.why, t.warn];
            if (auto.stuck().indexOf(seat + '.' + kind) >= 0) return [a[0].toUpperCase() + a.slice(1), t.warn];
            if (a) return ['Auto: ' + a, t.text];
            if (!recent) return ['Auto is off', t.dim];
            return j.status === 'ok' ? [say(j.level) + ': confirmed by the car', GOOD] : ['Sending ' + say(j.level) + ' ...', t.dim];
        }

        /** A choice with - and +: label, value. */
        function stepper(cv, t, x, y, w, kind, field, label, value) {
            const key = kind + field, go1 = (dir) => () => { auto.step(seat, kind, field, dir); return render(); };
            cv.text(label, x, y + 31, 20, t.dim, { font: 'bold' });
            G.button(cv, t, x + w - 236, y, 60, 48, '-', go1(-1), { key: key + '-' });
            cv.text(value, x + w - 118, y + 33, 24, t.text, { font: 'bold', align: 'center' });
            G.button(cv, t, x + w - 60, y, 60, 48, '+', go1(1), { key: key + '+' });
        }

        const where = (key) => { const q = key.split('.'); return NAMES[q[0]] + ' ' + { heat: 'heating', cool: 'ventilation', wheel: 'steering wheel' }[q[1]]; };

        /** One function of the seat on show: the car's level, the choice by hand, the automation. */
        function card(cv, t, x, kind, title, color, h) {
            const n = seats.level(seat, kind), c = auto.conf(seat, kind), w = 748, l = x + 36, half = 326, r = x + w - 36 - half;
            G.panel(cv, t, x, 52, w, h, '');
            icon(cv, kind, l, 65, 34, t.text, color);
            cv.text(title, l + 46, 94, 26, t.text, { font: 'bold' });
            cv.text(levelText(n), l, 150, 46, n ? color : t.text, { font: 'bold' });
            for (let i = 1; i <= 3; i++) cv.roundRect(x + 260 + (i - 1) * 152, 122, 136, 24, 6, n >= i ? color : '#ffffff1f');
            G.segment(cv, t, l, 166, w - 72, 56, [0, 1, 2, 3].map((v) => ({
                label: v ? String(v) : 'Off', key: kind + v, on: n === v,
                run: press(kind, v),
            })));
            // (G.button and G.segment draw nothing there)
            if (!cv.own) cv.text('Buttons: Settings, Screen layout Full screen, Renderer GPU', l, 202, 22, t.warn);
            const s = line(t, kind);
            cv.text(s[0], l, 251, 22, s[1]);
            cv.text('AUTO', l, 297, 20, t.dim, { font: 'bold' });
            const flip = () => { auto.change(seat, kind, 'on', !c.on); return render(); };
            // the rear bench and the seat belts cannot tell a child seat from a person: asked twice, for each seat of its own
            G.button(cv, t, l + half - 236, 266, 236, 48, c.on ? 'On' : 'Off', flip, { key: seat + kind + 'auto', primary: c.on, confirm: unsure() && !c.on });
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

        /** A text in one line, or in two when it is wider than w. */
        function lines(cv, s, w) {
            const words = s.split(' '), out = [''];
            words.forEach((q) => {
                const i = out.length - 1, longer = out[i] ? out[i] + ' ' + q : q;
                if (i < 1 && out[i] && cv.textWidth(longer, 18) > w) out.push(q); else out[i] = longer;
            });
            return out;
        }

        /** The steering wheel, under the driver's cards: on or off by hand, the automation. */
        function wheel(cv, t, y) {
            const kind = 'wheel', n = seats.level(seat, kind), c = auto.conf(seat, kind), by = y + 18, s = line(t, kind);
            G.panel(cv, t, 36, y, 1528, 84, '');
            icon(cv, kind, 58, y + 21, 46, t.text, HEAT);
            cv.text('Steering wheel', 118, y + 32, 24, t.text, { font: 'bold' });
            cv.text(wheelText(n), 310, y + 32, 24, n ? HEAT : t.text, { font: 'bold' });
            lines(cv, s[0], 370).forEach((q, i, all) => cv.text(q, 118, y + (all.length > 1 ? 53 + i * 20 : 60), 18, s[1]));
            G.segment(cv, t, 500, by, 170, 48, [0, 1].map((v) => ({
                label: wheelText(v), key: kind + v, on: n === v,
                run: press(kind, v),
            })));
            cv.text('AUTO', 698, by + 31, 20, t.dim, { font: 'bold' });
            G.button(cv, t, 762, by, 110, 48, c.on ? 'On' : 'Off', () => { auto.change(seat, kind, 'on', !c.on); return render(); }, { key: seat + kind + 'auto', primary: c.on });
            stepper(cv, t, 900, by, 318, kind, 'limit', 'BELOW', c.limit + ' °C');
            stepper(cv, t, 1234, by, 298, kind, 'minutes', 'TIME', c.minutes ? c.minutes + ' min' : 'No limit');
        }

        function render() {
            const t = ctx.theme(), l = list(), i = pageFor(l, seat);
            seat = l[i];
            const cv = ctx.canvas(1600, 520).clear(t.bg), temp = seats.tempC(), cabin = seats.cabinC();
            G.frame(cv, t, l.map((s) => NAMES[s]), i, [!allowed() && { text: 'STOPPED' }, auto.stuck().length && { text: 'NOT OFF: ' + where(auto.stuck()[0]) }]);
            // (no steering wheel heating in this car: the cards keep the whole height)
            const strip = seat === 'driver' && seats.wheelFitted !== false, h = strip ? 326 : 380;
            card(cv, t, 36, 'heat', 'Heating', HEAT, h);
            if (!isRear(seat) || settings.get('rearCool')) card(cv, t, 816, 'cool', 'Ventilation', COOL, h);
            if (strip) wheel(cv, t, 384);
            if (unsure()) cv.text('The car cannot tell a child seat from a person here: leave Auto off with a child seat.', 72, 456, 20, t.warn);
            [['OUTSIDE', temp === undefined ? '--' : temp.toFixed(1) + ' °C'], ['CABIN', cabin === undefined ? '--' : (cabin > 6 ? cabin.toFixed(1) : '6 or less') + ' °C'], ['SEAT', seatText()], ['CAR', carText(seats.state)]]
                .forEach((r, k) => {
                    cv.text(r[0], 72 + k * 380, 498, 18, t.dim, { font: 'bold' });
                    cv.text(r[1], 72 + k * 380 + 110, 500, 26, t.text, { font: 'bold' });
                });
            return ctx.ui.image('MAIN_GFX', cv);
        }

        ctx.ui.onClick('BTN_PAGE', () => go(pageFor(list(), seat) + 1));
        if (ctx.onTab) ctx.onTab(go);
        if (ctx.settingsRow) ctx.settingsRow(resetRow(settings));
        // drawn only while it is on the screen: with "Autostart" off the work begins here
        ctx.loop('MAIN', 5, () => { begin(); return render(); });
    },
});
