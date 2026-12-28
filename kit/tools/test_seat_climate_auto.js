'use strict';
// Seat Climate's automation (apps/bt2_seat_climate/auto.js) on a simulated car and clock: when it starts, its time, the
// temperature way back, changes by hand, the passenger, the rear seats, the end of a drive, restarts of the app.
// No car needed:  node kit/tools/test_seat_climate_auto.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const APP = path.join(__dirname, '..', '..', 'apps', 'bt2_seat_climate');
const { Seats, SEATS, KINDS, PARTS, CLIMATE, CLIMATE2, WHEEL } = require(path.join(APP, 'seats.js'));
const { Auto, DEFAULTS } = require(path.join(APP, 'auto.js'));
const { engine } = require(path.join(APP, 'engine.js'));
const { CDS2, CONTACT, MODEL } = require(path.join(APP, 'occupancy.js'));
const { resetRow } = require(path.join(APP, 'reset.js'));

let checks = 0;
const eq = (a, b, m) => { checks++; assert.deepStrictEqual(a, b, m); };
const flush = () => new Promise((r) => setImmediate(() => setImmediate(r)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-auto-'));
let files = 0;

/** A car that takes what it is sent (car.deaf: it does not), with every seat's functions fitted and off. */
async function make(sets, opts) {
    const x = Object.assign({ t: 0, wall: 1e12, sent: [], logs: [], values: Object.assign({}, sets), lv: {}, subs: {}, turn: null, deaf: false, allowed: true, file: path.join(dir, 's' + (++files) + '.json') }, opts);
    x.boot = async () => {
        const h = {};
        let timers = [], id = 0;
        x.timers = () => timers; x.drop = (q) => { timers = timers.filter((k) => k !== q); };
        const log = { info: (m) => x.logs.push(m), warn: (m) => x.logs.push('W ' + m) };
        const signals = {
            watch: async (iface, inst, handlers) => { h[iface] = Object.assign(h[iface] || {}, handlers); return (x.subs[iface] = { proxy: car, shutdown() {} }); },
            call: async (p, m, v, ms) => { await x.turn; return p.callMethod(m, v, ms); },
            set: async (p, f, v, ms) => { await x.turn; return p.setValue(f, v, ms); },
        };
        const car = {
            callMethod: async (m, v) => { if (m !== 'requestHeating') return; if (!Array.isArray(v.requestor)) throw new Error('requestor: Not an array'); const n = v.heating ? 1 : 0; x.sent.push('driver.wheel=' + n); if (!x.deaf) x.level('driver', 'wheel', n); },
            setValue: async (field, v) => {
                Object.keys(SEATS).forEach((s) => Object.keys(KINDS).forEach((k) => {
                    const m = /^STUFE_(\d)$/.exec(v[KINDS[k].op + SEATS[s].op]);
                    if (m) { x.sent.push(s + '.' + k + '=' + m[1]); if (!x.deaf) x.level(s, k, Number(m[1])); }
                }));
            },
        };
        x.h = h;
        x.seats = new Seats({ signals, log, allowed: () => x.allowed, setTimer: (fn, ms) => { timers.push({ id: ++id, fn, at: x.t + ms }); return id; },
            clearTimer: (n) => { timers = timers.filter((q) => q.id !== n); } });
        await x.seats.start();
        x.auto = new Auto({ seats: x.seats, settings: x.settings ? x.settings() : { get: (k) => x.values[k], set: (k, v) => { x.values[k] = v; } }, file: x.file, log,
            allowed: () => x.allowed, clock: () => x.t, wall: () => x.wall + x.t });
        x.auto.load();
        PARTS.forEach((q) => x.level(q.seat, q.kind, x.lv[q.key] || 0));
        if (x.temp !== undefined) x.setTemp(x.temp);
        if (x.cabin !== undefined) x.setCabin(x.cabin);
        if (x.occ) x.sit(x.occ);
        if (x.car) x.state(x.car);
    };
    x.level = (s, k, n) => {
        x.lv[s + '.' + k] = n;
        if (k === 'wheel') { x.h[WHEEL].heatingState({ functionalityCoded: true, availability: true, heating: n === 1 }); return; }
        const f = KINDS[k].status + SEATS[s].field; x.h[CLIMATE][f]({ [KINDS[k].member + SEATS[s].field]: n });
    };
    x.setTemp = (c) => { x.temp = c; x.h['de.bmw.infrastructure.EnvironmentalInformation'].ExteriorTemperature({ temperatureExterior: c === null ? 255 : (c + 40) * 2 }); };
    x.setCabin = (c) => { x.cabin = c; x.h[CLIMATE2].statusTemperatureInside({ temperatureInside: Math.round((c - 6) * 10) }); };
    /** The car switched off for s seconds (its seats go off with it), then ready to drive again. */
    x.stopFor = async (s) => { x.state(5); Object.keys(x.lv).forEach((k) => { const q = k.split('.'); if (x.lv[k] < 4) x.level(q[0], q[1], 0); }); await x.run(s); x.state(10); };
    x.sit = (o) => { x.occ = o; const v = {}; Object.keys(o).forEach((s) => { v['statusSeatOccupying' + { driver: 'DR', passenger: 'PS', rearLeft: 'RLH', rearRight: 'RRH' }[s]] = o[s]; }); x.h['de.bmw.infotainment.vehicle.CDS2'].statusSeatOccupancy(v); };
    x.state = (n) => { x.car = n; x.h['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({ statusConditionVehicle: n }); };
    /** s seconds, a tick in each. */
    x.run = async (s) => {
        for (let i = 0; i < s; i++) {
            x.t += 1000;
            for (const q of x.timers().filter((k) => k.at <= x.t)) { x.drop(q); q.fn(); }
            if (x.t % 5000 === 0) PARTS.forEach((q) => x.level(q.seat, q.kind, x.lv[q.key]));        // the poll
            x.auto.tick(); await flush();
        }
    };
    x.phase = (k) => x.auto.st[k].phase;
    await x.boot();
    return x;
}
/** The kit's own Settings (cut from mgu.js, as hu-stub.js does) on a folder of its own, read again at each call: a start of the app. */
function saved() {
    const d = fs.mkdtempSync(path.join(dir, 'data-')), src = fs.readFileSync(path.join(__dirname, '..', 'runtime', 'mgu.js'), 'utf8').replace(/\r\n/g, '\n');
    const Settings = new Function('fs', 'path', 'DATA_DIR', 'log', src.match(/class Settings[\s\S]*?\n}\n/)[0] + '\nreturn Settings;')(fs, path, d, console);
    const schema = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).settings;
    const open = () => (open.now = new Settings(schema));
    return open;
}
const heat = { driverHeatAuto: true }, cool = { driverCoolAuto: true };
const take = (x) => x.sent.splice(0);

const tests = {
    async 'installed: nothing is switched on'() {
        const x = await make({}); x.setTemp(-15); x.state(10); await x.run(120); x.setTemp(35); await x.run(120);
        eq(x.sent, [], 'nothing sent'); eq(x.auto.conf('driver', 'heat'), { on: false, limit: 0, level: 2, minutes: 10, late: 'off' }, 'defaults');
        eq(x.auto.conf('driver', 'cool').limit, 18, 'ventilation above 18');
    },
    async 'heating below the limit at once, off after 10 minutes, not again in the drive'() {
        const x = await make(heat); x.setTemp(-0.5); x.state(10);
        await x.run(1); eq(take(x), ['driver.heat=2'], 'on at level 2 in the first second');
        eq(x.auto.text('driver', 'heat'), 'off in 10 min', 'text');
        await x.run(590); eq(x.sent, [], 'still on'); await x.run(15); eq(take(x), ['driver.heat=0'], 'off after 10 min');
        await x.run(1200); eq([x.sent, x.phase('driver.heat')], [[], 'done'], 'not again');
    },
    async 'ventilation above the limit; at the limit itself neither'() {
        const x = await make(Object.assign({}, heat, cool)); x.state(10); x.setTemp(18); await x.run(60); x.setTemp(0); await x.run(60);
        eq(x.sent, [], '18 and 0: nothing'); x.setTemp(18.5); await x.run(35); eq(take(x), ['driver.cool=2'], '18.5');
    },
    async 'the temperature going to and fro at the limit switches nothing to and fro'() {
        for (const min of [10, 0]) {
            const x = await make(Object.assign({ driverHeatMinutes: min }, heat)); x.state(10);
            for (let i = 0; i < 10; i++) { x.setTemp(-0.5); await x.run(20); x.setTemp(1); await x.run(20); }
            eq(x.sent, ['driver.heat=2'], 'on once, time ' + min);
        }
    },
    async 'colder only later in the drive: heating starts in a cold cabin, not in a warm one'() {
        const all = { driverHeatAuto: true, driverHeatLimit: 3, driverWheelAuto: true, driverWheelLimit: 3, passengerHeatAuto: true, passengerHeatLimit: 3, passengerHeatLate: 'on' };
        const ride = async (sets, cabin, wait) => { const x = await make(sets); x.sit({ passenger: 3 }); if (cabin !== undefined) x.setCabin(cabin); x.setTemp(3.5); x.state(10); await x.run(wait || 900); x.setTemp(2.5); await x.run(120); return x; };
        const x = await ride(all, 20); eq(x.sent, [], 'as on the user\'s drive: 15 min, 3.5 -> 2.5, the cabin warm: no seat, no steering wheel');
        eq([x.auto.text('driver', 'heat'), x.phase('driver.heat')], ['warm cabin: heats only below 15 °C inside', 'idle'], 'text');
        x.setCabin(14.5); await x.run(2); eq(take(x).sort(), ['driver.heat=2', 'driver.wheel=1', 'passenger.heat=2'], 'the cabin cold: all');
        eq((await ride(all, 15)).sent, [], 'at 15: warm'); eq((await ride(heat, 10)).sent, [], 'its own limit still counts');
        const u = await ride(all); eq([u.sent, u.auto.text('driver', 'heat')], [[], 'no cabin temperature: starts only early in the drive'], 'the cabin not known');
        eq((await ride(all, 20, 280)).sent.length, 3, 'in the first 5 min the cabin is not asked');
        eq((await ride({ driverHeatAuto: true, driverHeatLimit: 3, driverHeatMinutes: 0 }, 20)).sent, [], 'without a time limit too');
        const c = await make(cool); c.setCabin(22); c.setTemp(17); c.state(10); await c.run(900); c.setTemp(19); await c.run(3); eq(c.sent, ['driver.cool=2'], 'ventilation: as before');
    },
    async 'a warm cabin: asked for by the user it starts, and what a short stop cut short goes on'() {
        const x = await make({ driverHeatLimit: 1 }); x.setCabin(21); x.setTemp(0); x.state(10); await x.run(900);
        x.auto.change('driver', 'heat', 'on', true); await x.run(2); eq(take(x), ['driver.heat=2'], 'Auto switched on');
        const y = await make(heat); y.setCabin(21); y.setTemp(2); y.state(10); await y.run(900); y.auto.change('driver', 'heat', 'limit', 3); await y.run(2); eq(take(y), ['driver.heat=2'], 'the limit moved');
        const z = await make(Object.assign({ automation: false }, heat)); z.setCabin(21); z.setTemp(-2); z.state(10); await z.run(900); z.values.automation = true; await z.run(2); eq(take(z), ['driver.heat=2'], 'Automation switched on');
        const o = await make({}); o.setCabin(21); o.setTemp(2); o.state(10); await o.run(900); o.auto.change('driver', 'heat', 'on', true); await o.run(600); o.setTemp(-1); await o.run(60); eq(o.sent, [], 'asked for, and colder only 10 min later: no');
        const s = await make(heat); s.setCabin(21); s.setTemp(-2); s.state(10); await s.run(400); take(s); await s.stopFor(300); await s.run(3); eq(take(s), ['driver.heat=2'], 'the rest of its time after a short stop'); await s.run(600); eq(s.sent, ['driver.heat=0'], 'and off');
        const r = await make(heat); r.setCabin(21); r.setTemp(2); r.state(10); await r.run(900); await r.stopFor(300); r.setTemp(-1); await r.run(60); await r.boot(); await r.run(60); eq(r.sent, [], 'never on before a short stop or a restart: still warm, no');
        await r.stopFor(1000); await r.run(3); eq(r.sent, ['driver.heat=2'], 'a new drive: from its start');
    },
    async 'only when ready to drive; no temperature: nothing'() {
        const x = await make(heat); x.setTemp(-5); await x.run(60); x.state(7); await x.run(60); eq(x.sent, [], 'state unknown, then 7');
        x.setTemp(null); x.state(10); await x.run(60); eq(x.sent, [], 'no temperature'); eq(x.auto.text('driver', 'heat'), 'no outside temperature', 'text');
    },
    async 'time 0: off 2 degrees past the limit, and on again'() {
        const x = await make(Object.assign({ driverHeatMinutes: 0, driverHeatLevel: 3 }, heat)); x.setCabin(20); x.state(10); x.setTemp(-3); await x.run(35); eq(take(x), ['driver.heat=3'], 'on');
        await x.run(7200); eq(x.sent, [], 'two hours on'); x.setTemp(1.5); await x.run(60); eq(x.sent, [], '1.5: still on');
        x.setTemp(2); await x.run(35); eq(take(x), ['driver.heat=0'], '2: off'); x.setTemp(-1); await x.run(35); eq(take(x), [], 'cold again, the cabin warm: no'); x.setCabin(12); await x.run(2); eq(take(x), ['driver.heat=3'], 'the cabin cold: again');
        const v = await make(Object.assign({ driverCoolMinutes: 0 }, cool)); v.state(10); v.setTemp(20); await v.run(35); v.setTemp(16.5); await v.run(60); eq(take(v), ['driver.cool=2'], '16.5: on');
        v.setTemp(16); await v.run(35); eq(take(v), ['driver.cool=0'], '16: off');
    },
    async 'changed by hand in the car: paused until the next drive'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(35); take(x);
        x.level('driver', 'heat', 0); await x.run(900); eq([x.sent, x.phase('driver.heat')], [[], 'manual'], 'switched off: stays off');
        await x.stopFor(600); await x.run(35); eq(x.sent, [], 'a short stop: still the same drive'); await x.stopFor(910); await x.run(35); eq(take(x), ['driver.heat=2'], 'the next drive');
        x.level('driver', 'heat', 3); await x.run(900); eq([x.sent, x.lv['driver.heat']], [[], 3], 'turned up: left alone, not timed out');
    },
    async 'one late old value is no change by hand'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(35); take(x);
        x.level('driver', 'heat', 0); await x.run(3); x.level('driver', 'heat', 2); await x.run(600); eq(x.sent, ['driver.heat=0'], 'its time still ends it');
    },
    async 'set on the screen: paused; Auto off and on: goes on'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); x.auto.hand('driver', 'heat', 0); await x.run(100); eq(x.sent, [], 'paused');
        x.auto.change('driver', 'heat', 'on', false); x.auto.change('driver', 'heat', 'on', true); await x.run(35); eq(x.sent, ['driver.heat=2'], 'again');
    },
    async 'set on the screen while parked, long before the drive: does not count'() {
        const x = await make(heat); x.state(7); x.setTemp(-5); x.auto.hand('driver', 'heat', 0); await x.run(1000); x.state(10); await x.run(35); eq(x.sent, ['driver.heat=2'], 'started');
    },
    async 'already on: not touched; the other function on: waits'() {
        const x = await make(Object.assign({}, heat)); x.level('driver', 'heat', 1); x.state(10); x.setTemp(-5); await x.run(900); eq(x.sent, [], 'level 1 by hand stays');
        const y = await make(heat); y.level('driver', 'cool', 1); y.state(10); y.setTemp(-5); await y.run(100); eq(y.sent, [], 'ventilation on');
        y.level('driver', 'cool', 0); await y.run(35); eq(y.sent, ['driver.heat=2'], 'ventilation off');
    },
    async 'a function the car reports no level for is left alone'() {
        const x = await make(cool); x.level('driver', 'cool', 15); x.state(10); x.setTemp(30); await x.run(120); eq(x.sent, [], 'nothing sent');
        eq(x.auto.text('driver', 'cool'), 'the car reports no level here', 'text');
        const y = await make(heat); y.level('driver', 'cool', 15); y.state(10); y.setTemp(-5); await y.run(35); eq(y.sent, ['driver.heat=2'], 'heating works without ventilation');
    },
    async 'passenger: only a person; the seat left: off, and back with the time left'() {
        const x = await make({ passengerHeatAuto: true, passengerHeatLate: 'on' }); x.state(10); x.setTemp(-5); await x.run(60); eq(x.sent, [], 'sensor silent');
        x.sit({ passenger: 0 }); await x.run(60); x.sit({ passenger: 1 }); await x.run(60); x.sit({ passenger: 4 }); await x.run(60); eq(x.sent, [], 'empty, child seat, no sensor');
        x.sit({ passenger: 3 }); await x.run(35); eq(take(x), ['passenger.heat=2'], 'a person');
        await x.run(60); x.sit({ passenger: 0 }); await x.run(20); x.sit({ passenger: 3 }); await x.run(20); eq(x.sent, [], '20 s up: stays');
        x.sit({ passenger: 0 }); await x.run(35); eq(take(x), ['passenger.heat=0'], 'left'); x.sit({ passenger: 3 }); await x.run(35); eq(take(x), ['passenger.heat=2'], 'back');
        await x.run(380); eq(x.sent, [], 'still on'); await x.run(60); eq(take(x), ['passenger.heat=0'], 'the time left, not 10 min anew');
    },
    async 'rear seats: only when switched on in the settings'() {
        const x = await make({ rearLeftHeatAuto: true, rearRightCoolAuto: true, rearRightCoolLimit: -10, rearRightHeatLimit: -14 }); x.state(10); x.setTemp(-5); x.sit({ rearLeft: 3, rearRight: 3 });
        await x.run(60); eq(x.sent, [], 'left out'); x.values.rearSeats = true; await x.run(35); eq(take(x), ['rearLeft.heat=2'], 'heating only');
        x.values.rearCool = true; await x.run(35); eq(take(x), ['rearRight.cool=2'], 'ventilation too'); x.values.rearSeats = false; await x.run(3); eq(take(x).sort(), ['rearLeft.heat=0', 'rearRight.cool=0'], 'left out again');
    },
    async 'the car does not take it: three requests, then quiet'() {
        const x = await make(heat); x.deaf = true; x.state(10); x.setTemp(-5); await x.run(900);
        eq([x.sent, x.phase('driver.heat')], [['driver.heat=2', 'driver.heat=2', 'driver.heat=2'], 'failed'], 'three');
    },
    async 'Stop all: nothing is sent'() {
        const x = await make(heat); x.allowed = false; x.state(10); x.setTemp(-5); await x.run(100); eq(x.sent, [], 'stopped'); eq(x.auto.text('driver', 'heat'), 'Stop all is on', 'text');
        x.allowed = true; await x.run(35); eq(x.sent, ['driver.heat=2'], 'ended');
    },
    async 'choices changed while it runs'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(35); take(x);
        x.auto.step('driver', 'heat', 'level', 1); await x.run(3); eq(take(x), ['driver.heat=3'], 'another level at once');
        x.auto.change('driver', 'heat', 'minutes', 5); await x.run(255); eq(x.sent, [], 'not 5 min yet'); await x.run(20); eq(take(x), ['driver.heat=0'], '5 min from its start');
        const y = await make(heat); y.state(10); y.setTemp(-5); await y.run(35); take(y); y.auto.change('driver', 'heat', 'on', false); await y.run(3); eq(take(y), ['driver.heat=0'], 'Auto off switches it off');
    },
    async 'choices: ranges, steps, the limits kept apart'() {
        const x = await make({}), a = x.auto, c = (k) => a.conf('driver', k);
        for (let i = 0; i < 9; i++) a.step('driver', 'heat', 'level', 1); eq(c('heat').level, 3, 'level up to 3');
        for (let i = 0; i < 9; i++) a.step('driver', 'heat', 'level', -1); eq(c('heat').level, 1, 'down to 1');
        for (let i = 0; i < 20; i++) a.step('driver', 'heat', 'minutes', -1); eq(c('heat').minutes, 1, 'down to 1 min, not to no limit');
        for (let i = 0; i < 12; i++) a.step('driver', 'heat', 'minutes', 1); eq(c('heat').minutes, 60, 'up to 60');
        for (let i = 0; i < 9; i++) a.step('driver', 'heat', 'minutes', 1); eq(c('heat').minutes, 0, 'past 60: no limit'); a.step('driver', 'heat', 'minutes', -1); eq(c('heat').minutes, 60, 'and back');
        for (let i = 0; i < 60; i++) a.step('driver', 'heat', 'limit', 1); eq(c('heat').limit, 14, 'heating stays 4 below ventilation');
        for (let i = 0; i < 60; i++) a.step('driver', 'cool', 'limit', -1); eq(c('cool').limit, 18, 'and ventilation 4 above');
        for (let i = 0; i < 60; i++) a.step('driver', 'heat', 'limit', -1); eq(c('heat').limit, -20, 'down to -20');
        x.values.driverHeatLevel = 'x'; x.values.driverHeatMinutes = 7; eq([c('heat').level, c('heat').minutes], [2, 10], 'spoilt values: the defaults');
        eq(a.conf('passenger', 'heat').limit, 0, 'another seat untouched');
    },
    async 'the app restarted in a drive: its time goes on'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(35); take(x); await x.run(400);
        x.t += 20000; await x.boot(); await x.run(100); eq(x.sent, [], 'still on'); await x.run(160); eq(take(x), ['driver.heat=0'], 'about 10 min in all');
        await x.boot(); await x.run(300); eq([x.sent, x.phase('driver.heat')], [[], 'done'], 'done stays done');
        const y = await make(heat); y.state(10); y.setTemp(-5); await y.run(35); take(y); y.level('driver', 'heat', 0); await y.run(10); await y.boot(); await y.run(100); eq(y.sent, [], 'by hand stays by hand');
    },
    async 'restarted while a request was out'() {
        const x = await make(heat); x.deaf = true; x.state(10); x.setTemp(-5); await x.run(1); eq([take(x).length, x.phase('driver.heat')], [1, 'starting'], 'asked');
        x.deaf = false; x.lv['driver.heat'] = 2; await x.boot(); await x.run(3); eq(x.phase('driver.heat'), 'on', 'it was taken'); await x.run(600); eq(take(x), ['driver.heat=0'], 'and timed');
    },
    async 'a short stop: what was done stays done'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(700); eq(take(x), ['driver.heat=2', 'driver.heat=0'], 'done');
        await x.stopFor(300); await x.run(900); await x.stopFor(890); await x.run(100); eq(x.sent, [], 'not again'); await x.stopFor(901); await x.run(5); eq(x.sent, ['driver.heat=2'], 'after 15 min: a new drive');
    },
    async 'a short stop in the middle: the time left, whether the car goes on by itself or not'() {
        for (const byItself of [false, true]) {
            const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(241); take(x); await x.stopFor(300);
            if (byItself) { await x.run(0); x.level('driver', 'heat', 2); }
            await x.run(340); eq(take(x), byItself ? [] : ['driver.heat=2'], 'on, by itself ' + byItself); await x.run(40); eq(take(x), ['driver.heat=0'], '10 min in all');
        }
    },
    async 'a short stop with an old level still reported: on again, not taken for a hand'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(100); take(x); x.state(5); await x.run(60); x.state(10); await x.run(2); x.level('driver', 'heat', 0); await x.run(12); eq(x.sent, ['driver.heat=2'], 'on again');
        x.level('driver', 'heat', 0); await x.run(60); eq([x.sent.length, x.phase('driver.heat')], [1, 'manual'], 'later: by hand');
    },
    async 'the car switched off while a request is out: nothing failed'() {
        const x = await make(heat); x.deaf = true; x.state(10); x.setTemp(-5); await x.run(1); x.state(5); await x.run(60); x.deaf = false; x.state(10); take(x); await x.run(5); eq(take(x), ['driver.heat=2'], 'asked again');
        x.deaf = true; await x.run(596); eq(x.phase('driver.heat'), 'stopping', 'switching off'); await x.stopFor(60); await x.run(60); eq(x.phase('driver.heat'), 'done', 'done');
    },
    async 'the app ended at the stop: goes on with the time left; after a long stop anew'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(300); take(x); x.lv['driver.heat'] = 0; x.car = 5; x.t += 400000; await x.boot(); x.state(10); await x.run(290); eq(take(x), ['driver.heat=2'], 'on again'); await x.run(80); eq(take(x), ['driver.heat=0'], 'not 10 min anew');
        x.t += 1000000; await x.boot(); await x.run(5); eq(take(x), ['driver.heat=2'], 'a new drive');
    },
    async 'after 15 to 20 min the car may still go on by itself: ours, with the full time'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(100); take(x); await x.stopFor(1000); x.level('driver', 'heat', 2); await x.run(590); eq(x.sent, [], 'on'); await x.run(30); eq(take(x), ['driver.heat=0'], 'timed');
        const y = await make(heat); y.state(10); y.setTemp(-5); await y.run(100); take(y); await y.stopFor(1300); y.level('driver', 'heat', 2); await y.run(900); eq(y.sent, [], 'after more than 20 min: somebody else\'s');
    },
    async 'late entry: heating off, ventilation on, unless chosen otherwise'() {
        const x = await make({ passengerHeatAuto: true }); x.sit({ passenger: 0 }); x.state(10); x.setTemp(-5); await x.run(295); x.sit({ passenger: 3 }); await x.run(3); eq(x.sent, ['passenger.heat=2'], 'within 5 min: not late');
        const y = await make({ passengerHeatAuto: true, passengerCoolAuto: true }); y.sit({ passenger: 0 }); y.state(10); y.setTemp(-5); await y.run(600); y.sit({ passenger: 3 }); await y.run(60); eq(y.sent, [], 'late: no heating');
        eq(y.auto.text('passenger', 'heat'), 'got in later, Late entry is off', 'text'); y.auto.change('passenger', 'heat', 'late', 'on'); await y.run(2); eq(take(y), ['passenger.heat=2'], 'chosen: heating');
        const z = await make({ passengerCoolAuto: true }); z.sit({ passenger: 0 }); z.state(10); z.setTemp(25); await z.run(600); z.sit({ passenger: 3 }); await z.run(2); eq(z.sent, ['passenger.cool=2'], 'late: ventilation');
        const w = await make({ passengerCoolAuto: true, passengerCoolLate: 'off' }); w.sit({ passenger: 0 }); w.state(10); w.setTemp(25); await w.run(600); w.sit({ passenger: 3 }); await w.run(60); eq(w.sent, [], 'ventilation off too');
    },
    async 'late entry by the cabin: heating only while it is below 15'() {
        const x = await make({ passengerHeatAuto: true, passengerHeatLate: 'cold' }); x.sit({ passenger: 0 }); x.state(10); x.setTemp(-5); await x.run(600); x.sit({ passenger: 3 }); await x.run(30); eq(x.sent, [], 'cabin unknown');
        x.setCabin(15); await x.run(30); eq(x.sent, [], '15'); x.setCabin(14.9); await x.run(2); eq(take(x), ['passenger.heat=2'], '14.9'); x.setCabin(22); await x.run(300); eq(x.sent, [], 'warm later: its time still counts');
        const y = await make({ passengerHeatAuto: true, passengerHeatLate: 'cold' }); y.setCabin(25); y.sit({ passenger: 3 }); y.state(10); y.setTemp(-5); await y.run(2); eq(y.sent, ['passenger.heat=2'], 'from the start: the cabin is not asked');
        x.values.passengerCoolLate = 'cold'; eq(x.auto.conf('passenger', 'cool').late, 'on', 'not a choice of the ventilation');
    },
    async 'late is about getting in: on board from the start, cold later; the driver never'() {
        const x = await make({ passengerHeatAuto: true, driverHeatAuto: true }); x.setCabin(10); x.sit({ driver: 0, passenger: 3 }); x.state(10); x.setTemp(5); await x.run(1200); x.setTemp(-1); await x.run(2); eq(x.sent.sort(), ['driver.heat=2', 'passenger.heat=2'], 'both');
    },
    async 'late entry over a short stop and a restart'() {
        const x = await make({ passengerHeatAuto: true }); x.sit({ passenger: 0 }); x.state(10); x.setTemp(-5); await x.run(1200); await x.stopFor(120); x.sit({ passenger: 3 }); await x.run(60); eq(x.sent, [], 'picked up at a short stop after 20 min: late');
        await x.boot(); await x.run(60); eq(x.sent, [], 'late after a restart too'); await x.stopFor(1000); await x.run(2); eq(x.sent, ['passenger.heat=2'], 'a new drive: not late');
        const y = await make({ passengerHeatAuto: true }); y.sit({ passenger: 3 }); y.state(10); y.setTemp(-5); await y.run(400); take(y); await y.stopFor(200); await y.run(2); eq(y.sent, ['passenger.heat=2'], 'on board before the stop: the rest of the time');
    },
    async 'a glitch of the car state ends no drive'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(700); eq(take(x).length, 2, 'on and off'); x.state(8); await x.run(5); x.state(10); await x.run(100); eq(x.sent, [], 'same drive');
    },
    async 'the steering wheel: below its own limit, its own time, beside the seat'() {
        const x = await make({ driverWheelAuto: true, driverWheelLimit: 5, driverWheelMinutes: 5, driverHeatAuto: true, driverCoolAuto: true });
        eq(x.auto.conf('driver', 'wheel'), { on: true, limit: 5, level: 1, minutes: 5, late: 'on' }, 'conf');
        x.setTemp(5); x.state(10); await x.run(30); eq(x.sent, [], 'at the limit: nothing'); x.setTemp(4); await x.run(2); eq(take(x), ['driver.wheel=1'], 'on, the seat not yet');
        x.setTemp(-1); await x.run(2); eq(take(x), ['driver.heat=2'], 'the seat too, the wheel stays'); await x.run(300); eq(take(x), ['driver.wheel=0'], 'off after 5 min, the seat goes on');
        await x.run(120); eq([x.sent, x.phase('driver.wheel')], [[], 'done'], 'not again in the drive');
        x.auto.step('driver', 'wheel', 'limit', 1); eq([x.values.driverWheelLimit, x.auto.conf('driver', 'heat').limit], [6, 0], 'its limit is its own');
        x.auto.change('driver', 'wheel', 'limit', 30); eq(x.values.driverWheelLimit, 30, 'and not held by the ventilation');
        const y = await make({ driverWheelAuto: true, driverCoolAuto: true }); y.lv['driver.cool'] = 2; await y.boot(); y.setTemp(-3); y.state(10); await y.run(3); eq(y.sent, ['driver.wheel=1'], 'also with the seat ventilated');
    },
    async 'the steering wheel by hand, a short stop, off by default'() {
        const x = await make({ driverWheelAuto: true }); x.setTemp(-5); x.state(10); await x.run(60); eq(take(x), ['driver.wheel=1'], 'on');
        x.level('driver', 'wheel', 0); await x.run(60); eq([x.sent, x.phase('driver.wheel')], [[], 'manual'], 'the button on the car wins');
        const y = await make({ driverWheelAuto: true }); y.setTemp(-5); y.state(10); await y.run(240); take(y); await y.stopFor(120); await y.run(2); eq(take(y), ['driver.wheel=1'], 'on again after a short stop');
        await y.run(350); eq(y.sent, [], 'the rest'); await y.run(20); eq(y.sent, ['driver.wheel=0'], 'of its 10 minutes');
        const z = await make({}); z.setTemp(-20); z.state(10); await z.run(60); eq(z.sent, [], 'off until switched on');
    },
    async 'Auto on and paused: a limit moved so that more counts takes it up again'() {
        for (const why of ['by hand', 'done']) {
            const x = await make(heat); x.state(10); x.setTemp(why === 'done' ? -1 : 5);
            if (why === 'done') { await x.run(610); x.setTemp(5); } else { x.auto.hand('driver', 'heat', 2); await x.run(5); x.auto.hand('driver', 'heat', 0); }
            await x.run(30); take(x); eq(x.phase('driver.heat'), why === 'done' ? 'done' : 'manual', why + ': paused');
            for (let i = 0; i < 6; i++) { x.auto.step('driver', 'heat', 'limit', 1); await x.run(1); }
            eq([x.auto.conf('driver', 'heat').limit, take(x)], [6, ['driver.heat=2']], why + ': 5 outside, below 6: on at once'); await x.run(595); eq(take(x), [], 'its whole time');
            await x.run(15); eq(take(x), ['driver.heat=0'], 'then off');
        }
        const y = await make(heat); y.auto.change('driver', 'heat', 'limit', 10); y.state(10); y.setTemp(5); await y.run(5); y.level('driver', 'heat', 0); await y.run(20); take(y); y.auto.step('driver', 'heat', 'limit', -1); await y.run(30);
        eq([y.sent, y.phase('driver.heat')], [[], 'manual'], 'switched off by hand, then less: stays off');
        const v = await make(cool); v.state(10); v.setTemp(15); v.auto.hand('driver', 'cool', 0); await v.run(5); v.auto.change('driver', 'cool', 'limit', 14); await v.run(2); eq(v.sent, ['driver.cool=2'], 'ventilation: a lower limit');
        const w = await make({ driverWheelAuto: true }); w.state(10); w.setTemp(5); w.auto.hand('driver', 'wheel', 0); await w.run(5); w.auto.change('driver', 'wheel', 'limit', 6); await w.run(2); eq(w.sent, ['driver.wheel=1'], 'the steering wheel');
    },
    async 'done, then a longer time: the rest of it; a shorter one: nothing'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(610); take(x); x.auto.change('driver', 'heat', 'minutes', 5); await x.run(30); eq(x.sent, [], 'shorter');
        x.auto.change('driver', 'heat', 'minutes', 15); await x.run(2); eq(take(x), ['driver.heat=2'], '15 min: on'); await x.run(280); eq(x.sent, [], 'on'); await x.run(30); eq(take(x), ['driver.heat=0'], 'off after the 5 more');
        x.auto.change('driver', 'heat', 'minutes', 0); await x.run(2); eq(take(x), ['driver.heat=2'], 'no limit: on');
    },
    async 'every choice is kept when the car is switched off'() {
        const open = saved(), x = await make({}, { settings: open }), want = { heat: { on: true, limit: 3, level: 3, minutes: 15, late: 'on' }, cool: { on: true, limit: 22, level: 1, minutes: 5, late: 'off' } };
        const all = () => Object.keys(SEATS).map((s) => ({ heat: x.auto.conf(s, 'heat'), cool: x.auto.conf(s, 'cool') }));
        Object.keys(SEATS).forEach((s) => ['heat', 'cool'].forEach((k) => Object.keys(want[k]).forEach((f) => x.auto.change(s, k, f, want[k][f]))));
        x.auto.change('driver', 'wheel', 'on', true); x.auto.change('driver', 'wheel', 'limit', 7);
        open.now.set('rearSeats', true, 'user');
        eq(all(), Object.keys(SEATS).map(() => want), 'chosen'); x.t += 8 * 3600000; await x.boot();
        eq([all(), open.now.get('rearSeats')], [Object.keys(SEATS).map(() => want), true], 'the same after a night and a fresh start');
        eq(x.auto.conf('driver', 'wheel'), { on: true, limit: 7, level: 1, minutes: 10, late: 'on' }, 'the steering wheel too');
    },
    async 'Reset all: pressed twice, everything back to the defaults, also after a restart'() {
        const open = saved(), x = await make({}, { settings: open }); let now = 1e6;
        x.auto.change('driver', 'heat', 'on', true); x.auto.change('driver', 'heat', 'limit', 5); x.auto.change('passenger', 'cool', 'minutes', 0); x.auto.change('driver', 'wheel', 'limit', 9); open.now.set('rearSeats', true, 'user');
        x.setTemp(-5); x.state(10); await x.run(5); eq(take(x), ['driver.heat=2'], 'heating');
        const s = open.now, row = resetRow(s, () => now), quiet = row.value();
        eq(row.open(), null, 'stays in the settings'); eq(x.auto.conf('driver', 'heat').limit, 5, 'once: nothing yet'); eq(/again/.test(row.value()), true, 'asks');
        now += 5001; eq(row.value(), quiet, 'too late'); row.open(); eq(x.auto.conf('driver', 'heat').limit, 5, 'asks anew'); now += 1000; row.open();
        eq([x.auto.conf('driver', 'heat'), x.auto.conf('passenger', 'cool'), x.auto.conf('driver', 'wheel'), s.get('rearSeats')], [DEFAULTS.heat, DEFAULTS.cool, DEFAULTS.wheel, false], 'defaults');
        eq(/^Done/.test(row.value()), true, 'says so'); now += 1000; row.open(); eq(/again/.test(row.value()), true, 'a third press only asks'); now += 6000; eq(row.value(), quiet, 'quiet again');
        await x.run(5); eq(take(x), ['driver.heat=0'], 'what Auto had on goes off');
        eq(s.history()[0].before.driverHeatLimit, 5, 'the old ones are in the history');
        await x.boot(); eq([x.auto.conf('driver', 'heat'), open.now.get('rearSeats')], [DEFAULTS.heat, false], 'after a restart'); await x.run(60); eq(x.sent, [], 'nothing starts');
    },
    async 'Autostart: on by default; off: nothing runs until the app is opened'() {
        const open = saved(), start = () => { const w = [], ticks = []; const e = engine({ settings: open(), dataDir: dir, log: { info() {}, warn() {}, error() {} }, every: (fn) => ticks.push(fn),
            signals: { watch: async (iface) => { w.push(iface); return { proxy: {}, shutdown() {} }; } } }); return { e, w, ticks }; };
        const a = start(); eq([open.now.get('autostart'), a.w.length > 0, a.ticks.length], [true, true, 1], 'installed: runs with the car');
        a.e.begin(); eq(a.ticks.length, 1, 'opened: not a second time'); open.now.set('autostart', false, 'user');
        const b = start(); eq([b.w.length, b.ticks.length], [0, 0], 'off: the car is not even read'); b.e.begin(); b.e.begin(); eq([b.w.length, b.ticks.length], [a.w.length, 1], 'opened: runs, once');
        open.now.resetDefaults('reset'); eq(start().ticks.length, 1, 'Reset all: on again');
    },
    // --- what an audit of 0.4.1 found ---
    async 'a child seat from any service: never started, off at once, not by the belt either'() {
        const on = { passengerHeatAuto: true, passengerHeatMinutes: 0 }, model = (x, n) => x.h[MODEL].seatOccupancyStatusForEachSeat([{ seatLocation: { relativeSeatLocation: 3 }, seatOccupancy: n }]);
        const contact = (x, seat, belt) => x.h[CONTACT].StatusBeltContactSeatOccupying({ statusSeatOccupyingPS: seat, statusBeltBuckleSwitchPS: belt });
        for (const n of [2, 3, 8, 4]) for (const first of [0, 1]) {
            const x = await make(on); x.setTemp(-3); x.state(10); if (first) { contact(x, 3, 1); model(x, n); } else { model(x, n); contact(x, 3, 1); }
            await x.run(60); eq(x.sent, [], 'model ' + n + ', contact: person');
        }
        const x = await make(on, { occ: { passenger: 3 }, cabin: 10 }); x.setTemp(-3); x.state(10); await x.run(5); eq(take(x), ['passenger.heat=2'], 'a person'); model(x, 2); await x.run(1); eq(take(x), ['passenger.heat=0'], 'child seat: off in the same second');
        x.sit({ passenger: 7 }); model(x, 5); contact(x, 7, 1); await x.run(300); eq([x.sent, x.auto.text('passenger', 'heat')], [[], 'child seat'], 'the sensors silent, the belt fastened: still a child seat');
        x.sit({ passenger: 3 }); await x.run(28); eq(x.sent, [], 'a person again: not at once'); await x.run(4); eq(take(x), ['passenger.heat=2'], 'after 30 s');
        const y = await make(on, { occ: { passenger: 3 } }); y.setTemp(-3); y.state(10); await y.run(2); take(y); await y.stopFor(60); y.sit({ passenger: 1 }); y.level('passenger', 'heat', 2); y.auto.change('passenger', 'heat', 'level', 3); await y.run(4);
        eq(y.sent, ['passenger.heat=0'], 'a level the car restored under a child seat: off, no other level');
        const z = await make(on, { occ: { passenger: 3 }, deaf: true }); z.setTemp(-3); z.state(10); await z.run(1); z.sit({ passenger: 1 }); await z.run(20); eq(z.sent.filter((q) => q !== 'passenger.heat=0'), ['passenger.heat=2'], 'while it is being asked for: no second request');
    },
    async 'a belt that is not known any more is not a fastened one'() {
        const on = { passengerHeatAuto: true, passengerHeatMinutes: 0 }, belt = (x, n) => x.h[CDS2].statusBeltContacts2({ statusBeltBuckleSwitchPS: n });
        const x = await make(on); x.setTemp(-3); belt(x, 1); belt(x, 3); x.state(10); await x.run(120); eq([x.sent, x.auto.text('passenger', 'heat')], [[], 'the seat sensor is silent'], 'fastened, then not valid');
        belt(x, 1); await x.run(2); eq(take(x), ['passenger.heat=2'], 'fastened'); belt(x, 3); await x.run(118); eq(x.sent, [], 'silent for 2 min'); await x.run(5); eq(take(x), ['passenger.heat=0'], 'then off');
        const y = await make(on); y.setTemp(-3); belt(y, 1); y.h[CONTACT].StatusBeltContactSeatOccupying({ statusBeltBuckleSwitchPS: 0 }); y.state(10); await y.run(60); eq(y.sent, [], 'one service says open');
    },
    async 'no temperature: without a time limit off after 2 minutes, with one at its end'() {
        const x = await make({ driverHeatAuto: true, driverHeatMinutes: 0 }); x.setTemp(-3); x.state(10); await x.run(2); take(x); x.setTemp(null); await x.run(125); eq(take(x), ['driver.heat=0'], 'no limit');
        const y = await make(heat); y.setTemp(-3); y.state(10); await y.run(2); take(y); y.setTemp(null); await y.run(590); eq(y.sent, [], 'its time counts'); await y.run(12); eq(y.sent, ['driver.heat=0'], 'and ends it');
    },
    async 'a service that goes away: what it said does not count, and nothing is switched on'() {
        const on = { passengerHeatAuto: true, passengerHeatMinutes: 0 }, COND = 'de.bmw.infrastructure.VehicleCondition';
        const x = await make(on, { occ: { passenger: 3 } }); x.subs[CDS2].available = true; await x.run(1); x.subs[CDS2].available = false; x.setTemp(-3); x.state(10); await x.run(60); eq(x.sent, [], 'who sits there');
        x.subs[CDS2].available = true; await x.run(2); eq(take(x), ['passenger.heat=2'], 'back');
        const y = await make(heat); y.subs[COND].available = true; y.state(10); await y.run(1); y.subs[COND].available = false; y.setTemp(-3); await y.run(30); eq(y.sent, [], 'the car state');
        const z = await make(heat); z.subs[COND].available = true; z.state(10); z.setTemp(-3); await z.run(2); take(z); z.subs[COND].available = false; await z.run(610); eq(z.sent, ['driver.heat=0'], 'its time still ends it');
        for (const v of [{ statusConditionVehicle: 10, qualifierStatusConditionVehicle: 14 }, { statusConditionVehicle: 15 }]) { const w = await make(heat); w.setTemp(-3); w.state(10); w.h[COND].VehicleCondition(v); await w.run(30); eq(w.sent, [], 'not valid: ' + JSON.stringify(v)); }
        const u = await make(heat); u.setTemp(-3); u.state(10); u.h[COND].vehicleConditionNoCrc({ statusConditionVehicle: 15 }); await u.run(2); eq(u.sent, ['driver.heat=2'], 'the other field not filled in: no matter');
    },
    async 'what waits in the queue is not sent when Stop all, Auto or the car says no meanwhile'() {
        for (const why of ['stop', 'auto', 'state', 'seat']) {
            const x = await make({ passengerHeatAuto: true }, { occ: { passenger: 3 } }); x.setTemp(-3); x.state(10); let free; x.turn = new Promise((r) => { free = r; }); await x.run(3); eq(x.sent, [], 'the queue is held up');
            if (why === 'stop') x.allowed = false; else if (why === 'auto') x.auto.change('passenger', 'heat', 'on', false); else if (why === 'state') x.state(12); else x.sit({ passenger: 1 });
            free(); await flush(); await x.run(20); eq(x.sent, [], why);
        }
        const y = await make({}); y.state(10); let free; y.turn = new Promise((r) => { free = r; }); y.auto.hand('driver', 'heat', 3); await y.run(1); y.auto.hand('driver', 'heat', 0); free(); await y.run(10); eq(y.sent, [], 'pressed 3, then Off: nothing left to do');
    },
    async 'Auto off or the ignition going while it is asked for: no further try'() {
        const x = await make(heat, { deaf: true }); x.setTemp(-3); x.state(10); await x.run(1); x.auto.change('driver', 'heat', 'on', false); x.state(12); await x.run(30); eq(x.sent, ['driver.heat=2'], 'one');
        x.deaf = false; x.level('driver', 'heat', 2); x.state(10); await x.run(15); eq([x.sent.slice(1), x.lv['driver.heat']], [['driver.heat=0'], 0], 'it came on after all: off again, Auto is off');
        const y = await make(heat, { deaf: true }); y.setTemp(-3); y.state(10); await y.run(1); y.auto.change('driver', 'heat', 'on', false); await y.run(3); eq(y.sent.slice(0, 2), ['driver.heat=2', 'driver.heat=0'], 'the car may still take the first: switched off');
    },
    async 'taken late: timed like any other'() {
        const x = await make(Object.assign({ driverHeatMinutes: 1 }, heat), { deaf: true }); x.setTemp(-3); x.state(10); await x.run(8); eq(x.phase('driver.heat'), 'failed', 'given up'); x.deaf = false; x.level('driver', 'heat', 2); take(x); await x.run(70); eq([x.sent, x.phase('driver.heat')], [['driver.heat=0'], 'done'], 'off in time');
        const y = await make(Object.assign({ driverHeatMinutes: 2 }, heat)); y.setTemp(-3); y.state(10); await y.run(2); take(y); y.deaf = true; y.auto.change('driver', 'heat', 'level', 3); await y.run(20); eq([y.sent, y.phase('driver.heat')], [['driver.heat=3', 'driver.heat=3', 'driver.heat=3'], 'on'], 'another level not taken: still ours at 2, asked for once');
        y.deaf = false; take(y); await y.run(110); eq(y.sent, ['driver.heat=0'], 'and off in time');
        const z = await make(heat, { deaf: true }); z.setTemp(-3); z.state(10); await z.run(120); z.level('driver', 'heat', 2); await z.run(900); eq([z.sent.length, z.phase('driver.heat')], [3, 'manual'], 'minutes later: somebody else\'s');
    },
    async 'switching off not confirmed: said until it is off, asked again five times'() {
        const m = Object.assign({ driverHeatMinutes: 1 }, heat), text = 'switching off not confirmed, check the button in the car';
        const x = await make(m); x.setTemp(-3); x.state(10); await x.run(55); x.deaf = true; take(x); await x.run(20); eq([x.phase('driver.heat'), x.sent.length, x.auto.text('driver', 'heat')], ['stuck', 3, text], 'stuck');
        x.auto.change('driver', 'heat', 'on', false); eq([x.auto.text('driver', 'heat'), x.auto.stuck()], [text, ['driver.heat']], 'also with Auto off'); await x.run(1800); eq([x.sent.length, x.phase('driver.heat'), x.auto.text('driver', 'heat')], [18, 'stuck', text], 'then only said');
        await x.boot(); await x.run(3); eq([x.auto.text('driver', 'heat'), x.sent.length > 18], [text, true], 'after a restart still said, and asked again'); x.level('driver', 'heat', 0); await x.run(6); eq([x.auto.stuck(), x.auto.text('driver', 'heat')], [[], ''], 'off at last');
        const y = await make(m); y.setTemp(-3); y.state(10); await y.run(2); y.deaf = true; y.auto.hand('driver', 'heat', 0); await y.run(10); eq(y.auto.text('driver', 'heat'), text, 'Off on the screen too'); y.deaf = false; await y.run(70); eq([y.lv['driver.heat'], y.phase('driver.heat')], [0, 'manual'], 'off, and paused');
        const z = await make(m); z.setTemp(-3); z.state(10); await z.run(55); z.deaf = true; await z.run(20); z.level('driver', 'heat', 1); await z.run(2); eq([z.phase('driver.heat'), z.auto.stuck()], ['manual', []], 'another level by hand: the hand\'s');
        const w = await make(heat); w.setTemp(-3); w.state(10); await w.run(5); w.auto.change('driver', 'heat', 'on', false); w.deaf = true; await w.run(1); w.state(5); await w.run(3); w.state(10); w.deaf = false; await w.run(3); eq(w.lv['driver.heat'], 0, 'the ignition off and on meanwhile');
    },
    async 'Off is sent when a request before it may still be taken'() {
        const x = await make({}, { deaf: true }); x.state(10); x.auto.hand('driver', 'heat', 2); await x.run(8); take(x); x.auto.hand('driver', 'heat', 0); await x.run(1); eq(x.sent, ['driver.heat=0'], 'though the car still says 0');
    },
    async 'switched off by hand just after a short stop: stays off'() {
        const x = await make(heat); x.setTemp(-3); x.state(10); await x.run(2); await x.stopFor(20); await x.run(1); eq(take(x), ['driver.heat=2', 'driver.heat=2'], 'on again by Auto'); x.level('driver', 'heat', 0); await x.run(60); eq([x.sent, x.phase('driver.heat')], [[], 'manual'], 'the hand');
        const y = await make(heat); y.setTemp(-3); y.state(10); await y.run(1); await y.stopFor(5); y.level('driver', 'heat', 2); await y.run(1); y.level('driver', 'heat', 0); await y.run(60); eq([y.sent, y.phase('driver.heat')], [['driver.heat=2'], 'manual'], 'restored by the car, then the hand');
        const z = await make(heat); z.setTemp(-3); z.state(10); await z.run(3); z.auto.change('driver', 'heat', 'on', false); z.deaf = true; await z.run(1); z.deaf = false; z.lv['driver.heat'] = 3; take(z); await z.boot(); await z.run(20); eq([z.sent, z.lv['driver.heat']], [[], 3], 'a new level while the app was away: not switched off');
    },
    async 'the time goes on while the app hangs, is restarted or Stop all is on'() {
        const m = Object.assign({ driverHeatMinutes: 1 }, heat), go = async () => { const x = await make(m); x.setTemp(-3); x.state(10); await x.run(5); take(x); return x; };
        const x = await go(); x.t += 600000; await x.run(1); eq(x.sent, ['driver.heat=0'], 'a gap of 10 min');
        const y = await go(); await y.run(45); await y.boot(); await y.run(15); eq(y.sent, ['driver.heat=0'], 'a crash at 50 s'); const z = await go(); z.t += 120000; await z.boot(); await z.run(6); eq(z.sent, ['driver.heat=0'], 'away for 2 min');
        const w = await go(); w.allowed = false; await w.run(120); eq(w.sent, [], 'Stop all'); w.allowed = true; await w.run(1); eq(w.sent, ['driver.heat=0'], 'its end: off at once');
        const v = await go(); await v.run(60); eq(take(v), ['driver.heat=0'], 'done'); v.wall -= 3600000; await v.boot(); await v.run(60); eq(v.sent, [], 'the clock set back: still done');
        const u = await go(); fs.writeFileSync(u.file, JSON.stringify({ driving: true, parked: false, at: u.wall + u.t, st: { 'driver.heat': { phase: 'on', level: 2, ran: -3600000 } } })); await u.boot(); await u.run(70); eq(u.sent, ['driver.heat=0'], 'a time below 0 in the file');
    },
    async 'the ignition on without being ready to drive: what is still on is timed too'() {
        for (const s of [7, 12]) { const x = await make(Object.assign({ driverHeatMinutes: 5 }, heat)); x.setTemp(-3); x.state(10); await x.run(60); take(x); x.state(s); await x.run(235); eq(x.sent, [], 'state ' + s); await x.run(10); eq(take(x), ['driver.heat=0'], 'its end'); x.state(10); await x.run(60); eq([x.sent, x.phase('driver.heat')], [[], 'done'], 'and not again'); }
        const y = await make(Object.assign({ driverHeatMinutes: 0 }, heat)); y.setTemp(-3); y.state(10); await y.run(60); take(y); y.state(7); await y.run(1000); y.setTemp(5); await y.run(40); eq(y.sent, ['driver.heat=0'], 'no time limit: by the temperature, also after 15 min');
        const z = await make(heat); z.setTemp(-3); z.state(10); await z.run(60); take(z); z.state(8); z.level('driver', 'heat', 0); await z.run(20); z.state(10); await z.run(2); eq(z.sent, ['driver.heat=2'], 'switched off by the car meanwhile: goes on');
    },
    async 'never heating and ventilation together, whoever asks'() {
        const x = await make(heat); x.setTemp(-3); x.state(10); await x.run(2); take(x); x.auto.hand('driver', 'cool', 1); await x.run(2); eq([take(x), x.phase('driver.heat')], [['driver.heat=0', 'driver.cool=1'], 'manual'], 'ventilation on the screen: first the heating off');
        x.auto.hand('driver', 'heat', 3); await x.run(2); eq(take(x), ['driver.cool=0', 'driver.heat=3'], 'and the other way round');
        x.deaf = true; x.auto.hand('driver', 'cool', 2); await x.run(10); eq([take(x), x.seats.job('driver', 'cool').why], [['driver.heat=0', 'driver.heat=0', 'driver.heat=0'], 'heating is still on'], 'not off: the other one is not sent');
        const y = await make(heat); y.setTemp(-3); y.state(10); await y.run(2); take(y); y.level('driver', 'cool', 2); await y.run(10); eq([y.sent, y.phase('driver.heat')], [['driver.heat=0'], 'manual'], 'ventilation on the seat\'s button: heating goes off');
        const z = await make(heat, { deaf: true }); z.state(10); z.setTemp(5); z.auto.hand('driver', 'cool', 1); await z.run(1); z.setTemp(-3); await z.run(2); eq(z.sent.filter((q) => /heat/.test(q)), [], 'Auto waits for a level asked for by hand');
        const w = await make({}); w.state(10); w.auto.hand('driver', 'heat', 2); await w.run(1); take(w); w.deaf = true; w.auto.hand('driver', 'cool', 1); w.auto.hand('driver', 'cool', 0); w.deaf = false; await w.run(8); eq(w.sent.filter((q) => /cool=[1-3]/.test(q)), [], 'pressed, then Off: not sent later');
    },
    async 'the level it has pressed again: its time goes on'() {
        const x = await make(Object.assign({ driverHeatMinutes: 1 }, heat)); x.setTemp(-3); x.state(10); await x.run(5); take(x); x.auto.hand('driver', 'heat', 2); await x.run(60); eq(x.sent, ['driver.heat=0'], 'off in time');
    },
    async 'a limit moved right after a change by hand counts as one moved later'() {
        for (const wait of [2, 8]) { const x = await make(heat); x.setTemp(-3); x.state(10); await x.run(2); take(x); x.level('driver', 'heat', 0); await x.run(wait); x.auto.change('driver', 'heat', 'limit', 1); await x.run(3); eq(x.sent, ['driver.heat=2'], wait + ' s later'); }
    },
    async 'Automation off in the settings: what it had on goes off, nothing starts'() {
        const x = await make(Object.assign({ driverWheelAuto: true }, heat)); x.setTemp(-3); x.state(10); await x.run(2); take(x); x.values.automation = false; await x.run(60); eq([x.sent.sort(), x.auto.text('driver', 'heat')], [['driver.heat=0', 'driver.wheel=0'], 'switched off in the settings'], 'off');
        x.values.automation = true; await x.run(2); eq(x.sent.length, 4, 'on again');
    },
    async 'a spoilt file is a fresh start'() {
        const x = await make(heat); fs.writeFileSync(x.file, '{"driving":true,"at":1,"st":{"driver.heat":{"phase":"x"}}}'); await x.boot(); fs.writeFileSync(x.file, 'null'); await x.boot(); fs.writeFileSync(x.file, '{'); await x.boot();
        x.state(10); x.setTemp(-5); await x.run(35); eq(x.sent, ['driver.heat=2'], 'works');
    },
};

(async () => {
    let bad = 0;
    for (const name of Object.keys(tests)) {
        try { await tests[name](); } catch (e) { bad++; console.error('FAIL ' + name + ': ' + e.message + '\n' + String(e.stack).split('\n').filter((l) => /test_seat_climate_auto|auto\.js/.test(l)).slice(0, 2).join('\n')); }
    }
    const clear = (d) => { fs.readdirSync(d).forEach((f) => { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) clear(p); else fs.unlinkSync(p); }); fs.rmdirSync(d); };
    clear(dir);
    console.log('seat climate automation: ' + Object.keys(tests).length + ' cases, ' + checks + ' checks, ' + bad + ' failed');
    process.exit(bad ? 1 : 0);
})();
