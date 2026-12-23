'use strict';
// Seat Climate's automation (apps/bt2_seat_climate/auto.js) on a simulated car and clock: when it starts, its time, the
// temperature way back, changes by hand, the passenger, the rear seats, the end of a drive, restarts of the app.
// No car needed:  node kit/tools/test_seat_climate_auto.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const APP = path.join(__dirname, '..', '..', 'apps', 'bt2_seat_climate');
const { Seats, SEATS, KINDS, CLIMATE, CLIMATE2 } = require(path.join(APP, 'seats.js'));
const { Auto } = require(path.join(APP, 'auto.js'));

let checks = 0;
const eq = (a, b, m) => { checks++; assert.deepStrictEqual(a, b, m); };
const flush = () => new Promise((r) => setImmediate(() => setImmediate(r)));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-auto-'));
let files = 0;

/** A car that takes what it is sent (car.deaf: it does not), with every seat's functions fitted and off. */
async function make(sets, opts) {
    const x = Object.assign({ t: 0, wall: 1e12, sent: [], logs: [], values: Object.assign({}, sets), lv: {}, deaf: false, allowed: true, file: path.join(dir, 's' + (++files) + '.json') }, opts);
    x.boot = async () => {
        const h = {};
        let timers = [], id = 0;
        x.timers = () => timers; x.drop = (q) => { timers = timers.filter((k) => k !== q); };
        const log = { info: (m) => x.logs.push(m), warn: (m) => x.logs.push('W ' + m) };
        const signals = {
            watch: async (iface, inst, handlers) => { h[iface] = Object.assign(h[iface] || {}, handlers); return { proxy: {}, shutdown() {} }; },
            set: async (p, field, v) => {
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
        x.auto = new Auto({ seats: x.seats, settings: { get: (k) => x.values[k], set: (k, v) => { x.values[k] = v; } }, file: x.file, log,
            allowed: () => x.allowed, clock: () => x.t, wall: () => x.wall + x.t });
        x.auto.load();
        Object.keys(SEATS).forEach((s) => Object.keys(KINDS).forEach((k) => x.level(s, k, x.lv[s + '.' + k] || 0)));
        if (x.temp !== undefined) x.setTemp(x.temp);
        if (x.cabin !== undefined) x.setCabin(x.cabin);
        if (x.occ) x.sit(x.occ);
        if (x.car) x.state(x.car);
    };
    x.level = (s, k, n) => {
        x.lv[s + '.' + k] = n;
        const f = KINDS[k].status + SEATS[s].field; x.h[CLIMATE][f]({ [KINDS[k].member + SEATS[s].field]: n });
    };
    x.setTemp = (c) => { x.temp = c; x.h['de.bmw.infrastructure.EnvironmentalInformation'].ExteriorTemperature({ temperatureExterior: c === null ? 255 : (c + 40) * 2 }); };
    x.setCabin = (c) => { x.cabin = c; x.h[CLIMATE2].statusTemperatureInside({ temperatureInside: Math.round((c - 6) * 10) }); };
    /** The car switched off for s seconds (its seats go off with it), then ready to drive again. */
    x.stopFor = async (s) => { x.state(5); Object.keys(x.lv).forEach((k) => { const q = k.split('.'); if (x.lv[k] < 4) x.level(q[0], q[1], 0); }); await x.run(s); x.state(10); };
    x.sit = (o) => { x.occ = o; const v = {}; Object.keys(o).forEach((s) => { v['statusSeatOccupying' + SEATS[s].occ] = o[s]; }); x.h['de.bmw.infotainment.vehicle.CDS2'].statusSeatOccupancy(v); };
    x.state = (n) => { x.car = n; x.h['de.bmw.infrastructure.VehicleCondition'].VehicleCondition({ statusConditionVehicle: n }); };
    /** s seconds, a tick in each. */
    x.run = async (s) => {
        for (let i = 0; i < s; i++) {
            x.t += 1000;
            for (const q of x.timers().filter((k) => k.at <= x.t)) { x.drop(q); q.fn(); }
            x.auto.tick(); await flush();
        }
    };
    x.phase = (k) => x.auto.st[k].phase;
    await x.boot();
    return x;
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
    async 'it can start in the middle of a drive'() {
        const x = await make(heat); x.state(10); x.setTemp(4); await x.run(600); x.setTemp(-2); await x.run(35); eq(x.sent, ['driver.heat=2'], 'started');
    },
    async 'only when ready to drive; no temperature: nothing'() {
        const x = await make(heat); x.setTemp(-5); await x.run(60); x.state(7); await x.run(60); eq(x.sent, [], 'state unknown, then 7');
        x.setTemp(null); x.state(10); await x.run(60); eq(x.sent, [], 'no temperature'); eq(x.auto.text('driver', 'heat'), 'no outside temperature', 'text');
    },
    async 'time 0: off 2 degrees past the limit, and on again'() {
        const x = await make(Object.assign({ driverHeatMinutes: 0, driverHeatLevel: 3 }, heat)); x.state(10); x.setTemp(-3); await x.run(35); eq(take(x), ['driver.heat=3'], 'on');
        await x.run(7200); eq(x.sent, [], 'two hours on'); x.setTemp(1.5); await x.run(60); eq(x.sent, [], '1.5: still on');
        x.setTemp(2); await x.run(35); eq(take(x), ['driver.heat=0'], '2: off'); x.setTemp(-1); await x.run(35); eq(take(x), ['driver.heat=3'], 'again');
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
        const x = await make(heat); x.state(10); x.setTemp(-5); x.auto.byHand('driver', 'heat'); await x.run(100); eq(x.sent, [], 'paused');
        x.auto.change('driver', 'heat', 'on', false); x.auto.change('driver', 'heat', 'on', true); await x.run(35); eq(x.sent, ['driver.heat=2'], 'again');
    },
    async 'set on the screen while parked, long before the drive: does not count'() {
        const x = await make(heat); x.state(7); x.setTemp(-5); x.auto.byHand('driver', 'heat'); await x.run(1000); x.state(10); await x.run(35); eq(x.sent, ['driver.heat=2'], 'started');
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
        for (let i = 0; i < 20; i++) a.step('driver', 'heat', 'minutes', 1); eq(c('heat').minutes, 60, 'up to 60');
        for (let i = 0; i < 20; i++) a.step('driver', 'heat', 'minutes', -1); eq(c('heat').minutes, 0, 'down to 0');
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
        const x = await make({ passengerHeatAuto: true, driverHeatAuto: true }); x.sit({ driver: 0, passenger: 3 }); x.state(10); x.setTemp(5); await x.run(1200); x.setTemp(-1); await x.run(2); eq(x.sent.sort(), ['driver.heat=2', 'passenger.heat=2'], 'both');
    },
    async 'late entry over a short stop and a restart'() {
        const x = await make({ passengerHeatAuto: true }); x.sit({ passenger: 0 }); x.state(10); x.setTemp(-5); await x.run(1200); await x.stopFor(120); x.sit({ passenger: 3 }); await x.run(60); eq(x.sent, [], 'picked up at a short stop after 20 min: late');
        await x.boot(); await x.run(60); eq(x.sent, [], 'late after a restart too'); await x.stopFor(1000); await x.run(2); eq(x.sent, ['passenger.heat=2'], 'a new drive: not late');
        const y = await make({ passengerHeatAuto: true }); y.sit({ passenger: 3 }); y.state(10); y.setTemp(-5); await y.run(400); take(y); await y.stopFor(200); await y.run(2); eq(y.sent, ['passenger.heat=2'], 'on board before the stop: the rest of the time');
    },
    async 'a glitch of the car state ends no drive'() {
        const x = await make(heat); x.state(10); x.setTemp(-5); await x.run(700); eq(take(x).length, 2, 'on and off'); x.state(8); await x.run(5); x.state(10); await x.run(100); eq(x.sent, [], 'same drive');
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
    fs.readdirSync(dir).forEach((f) => fs.unlinkSync(path.join(dir, f))); fs.rmdirSync(dir);
    console.log('seat climate automation: ' + Object.keys(tests).length + ' cases, ' + checks + ' checks, ' + bad + ' failed');
    process.exit(bad ? 1 : 0);
})();
