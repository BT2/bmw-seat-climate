'use strict';
/**
 * Seat Climate - the heating and ventilation of every seat: the level the car reports, and Off / 1 / 2 / 3 to set it.
 * Test version: by hand only, nothing happens by itself. The car's side is seats.js; every value the car sends and every
 * request is in the app's log (data/seat_climate.log).
 */
const mgu = require('./kit/mgu');
const G = require('./kit/gauges');
const { Seats } = require('./seats');
const { NAMES, pages, pageFor, isRear } = require('./pages');

const HEAT = '#ff5a4a', COOL = '#4aa8ff', GOOD = '#2fd27a';
const OCCUPIED = { person: 'Occupied', child: 'Child seat', empty: 'Empty', none: 'No seat sensor' };
const levelText = (n) => (n === undefined ? '--' : n === 0 ? 'Off' : String(n));
const carText = (n) => (n === undefined ? '--' : n === 10 ? 'Ready to drive' : n >= 7 ? 'Ignition on' : 'Ignition off');

mgu.run({
    async start(ctx) {
        const { settings, log } = ctx;
        let stopped = false, seat = 'driver';
        const seats = new Seats({ signals: ctx.signals, log, allowed: () => !stopped });
        if (ctx.onPanic) ctx.onPanic((on) => { stopped = !!on; });
        seats.start().catch((e) => log.error('seats: ' + ((e && e.stack) || e)));

        const list = () => pages(settings.get('rearSeats'));
        const go = (i) => { const l = list(); seat = l[((i % l.length) + l.length) % l.length]; return render(); };

        /** One function of the seat on show: the car's level, the choice, how the last request went. */
        function card(cv, t, x, kind, title, color) {
            const n = seats.level(seat, kind), j = seats.job(seat, kind), w = 748;
            G.panel(cv, t, x, 60, w, 330, title);
            cv.text('NOW', x + 36, 136, 20, t.dim, { font: 'bold' });
            cv.text(levelText(n), x + 36, 210, 64, n ? color : t.text, { font: 'bold' });
            for (let i = 1; i <= 3; i++) cv.roundRect(x + 260 + (i - 1) * 152, 160, 136, 26, 6, n >= i ? color : '#ffffff1f');
            G.segment(cv, t, x + 36, 244, w - 72, 70, [0, 1, 2, 3].map((v) => ({
                label: v ? String(v) : 'Off', key: kind + v, on: n === v,
                run: () => { seats.set(seat, kind, v); return render(); },
            })));
            const line = !j ? ['', t.dim] : j.status === 'sending' ? ['Sending ' + levelText(j.level) + ' ...', t.dim]
                : j.status === 'ok' ? [levelText(j.level) + ': confirmed by the car', GOOD] : [levelText(j.level) + ' not set: ' + j.why, t.warn];
            cv.text(line[0], x + 36, 358, 22, line[1]);
        }

        function render() {
            const t = ctx.theme(), l = list(), i = pageFor(l, seat);
            seat = l[i];
            const cv = ctx.canvas(1600, 520).clear(t.bg), temp = seats.tempC();
            G.frame(cv, t, l.map((s) => NAMES[s]), i, [{ text: 'TEST' }]);
            card(cv, t, 36, 'heat', 'Heating', HEAT);
            if (!isRear(seat) || settings.get('rearCool')) card(cv, t, 816, 'cool', 'Ventilation', COOL);
            [['OUTSIDE', temp === undefined ? '--' : temp.toFixed(1) + ' °C'], ['SEAT', OCCUPIED[seats.occupancy(seat)] || '--'], ['CAR', carText(seats.state)]]
                .forEach((r, k) => {
                    cv.text(r[0], 72 + k * 500, 430, 18, t.dim, { font: 'bold' });
                    cv.text(r[1], 72 + k * 500, 468, 30, t.text, { font: 'bold' });
                });
            return ctx.ui.image('MAIN_GFX', cv);
        }

        ctx.ui.onClick('BTN_PAGE', () => go(pageFor(list(), seat) + 1));
        if (ctx.onTab) ctx.onTab(go);
        ctx.loop('MAIN', 5, render);
    },
});
