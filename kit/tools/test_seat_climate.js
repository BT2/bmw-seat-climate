'use strict';
// Seat Climate (apps/bt2_seat_climate): what is written to the car for one seat, how the car's answers are read, a request
// confirmed from the status, at most 3 tries, the newest request wins, nothing sent with the ignition off or during
// Stop all. Fake signals and clock, no car needed:  node kit/tools/test_seat_climate.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', '..', 'apps', 'bt2_seat_climate');
const { Seats, SEATS, levelOf, request, CLIMATE, CLIMATE2, TRIES, TRY_MS } = require(path.join(APP, 'seats.js'));

let checks = 0;
const eq = (a, b, m) => { checks++; assert.deepStrictEqual(a, b, m); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const flush = () => new Promise((r) => setImmediate(() => setImmediate(r)));

function make(opts) {
    opts = opts || {};
    let t = 0, timers = [], id = 0;
    const h = {}, sent = [], logs = [];
    const signals = {
        watch: async (iface, inst, handlers) => { h[iface] = Object.assign(h[iface] || {}, handlers); return { proxy: { iface }, shutdown() {} }; },
        set: async (p, field, v) => { sent.push({ iface: p.iface, field, v }); if (opts.reject) throw new Error('no answer'); },
    };
    const x = { h, sent, logs, allowed: true };
    x.seats = new Seats({ signals, allowed: () => x.allowed, now: () => t,
        log: { info: (m) => logs.push(m), warn: (m) => logs.push('W ' + m) },
        setTimer: (fn, ms) => { timers.push({ id: ++id, fn, at: t + ms }); return id; },
        clearTimer: (n) => { timers = timers.filter((q) => q.id !== n); } });
    x.at = async (ms) => {
        const end = t + ms;
        for (;;) {
            const q = timers.filter((k) => k.at <= end).sort((a, b) => a.at - b.at)[0];
            if (!q) break;
            timers = timers.filter((k) => k !== q); t = q.at; q.fn(); await flush();
        }
        t = end; await flush();
    };
    x.feed = (iface, field, v) => h[iface][field](v);
    x.heat = (v) => x.feed(CLIMATE, 'statusSeatHeatingDR', { statusSeatHeaterDR: v });
    x.state = (s) => x.feed('de.bmw.infrastructure.VehicleCondition', 'VehicleCondition', { statusConditionVehicle: s });
    return x;
}

(async () => {
    // levels as a number or by name; not filled in, invalid and unknown: no data
    eq([0, 3, 'STUFE_0', 'STUFE_2', 15, 'SIGNAL_UNGUELTIG', undefined, 4].map(levelOf), [0, 3, 0, 2, undefined, undefined, undefined, undefined], 'levels');

    // one level of one seat; everything else no action, the heat distribution at the catalog's own default
    const r = request('rearLeft', 'cool', 3);
    eq(r.oPFunctionStageSeatClimateAICDriverRear, 'STUFE_3', 'the one level');
    eq(Object.keys(r).filter((k) => /^oPStrat/.test(k)).map((k) => r[k]), [31, 31, 31, 31], 'heat distribution left alone');
    eq(Object.keys(r).filter((k) => !/^oPStrat/.test(k) && r[k] !== 'KEINE_AKTION'), ['oPFunctionStageSeatClimateAICDriverRear'], 'the rest: no action');
    const seen = new Set();
    Object.keys(SEATS).forEach((s) => ['heat', 'cool'].forEach((k) => {
        const q = request(s, k, 1), on = Object.keys(q).filter((f) => q[f] === 'STUFE_1');
        eq(on.length, 1, s + ' ' + k); seen.add(on[0]);
    }));
    eq(seen.size, 8, 'eight different fields');
    [['driver', 'heat', 4], ['driver', 'heat', -1], ['driver', 'heat', 1.5], ['roof', 'heat', 1], ['driver', 'wheel', 1]]
        .forEach((a) => { checks++; assert.throws(() => request(a[0], a[1], a[2]), 'refused: ' + a); });

    // against the car's own catalog, where it is there (reference/, never committed)
    const cat = path.join(__dirname, '..', '..', 'reference', 'someip-interfaces.json');
    if (fs.existsSync(cat)) {
        const db = JSON.parse(fs.readFileSync(cat, 'utf8')), T = db.datatypes;
        const m = T[db.interfaces[CLIMATE].fields.operationStratificationSeatHeating.dataRef].members;
        eq(Object.keys(r).sort(), m.map((q) => q.name).sort(), 'every field of the car\'s struct, no other');
        m.forEach((q) => { const e = T[q.dataRef]; if (e) ok(r[q.name] in e.items, q.name + ' knows ' + r[q.name]); else eq(r[q.name], q.defaultValue, q.name); });
    } else console.log('(no catalog in reference/: struct not compared with the car)');

    // reading
    let x = make(); await x.seats.start();
    eq([x.seats.level('driver', 'heat'), x.seats.tempC(), x.seats.occupancy('passenger')], [undefined, undefined, undefined], 'nothing known yet');
    x.heat(2); x.feed(CLIMATE, 'statusSeatClimatePSR', { statusSeatClimatePSR: 'STUFE_1' });
    x.feed('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: 87 });
    x.feed('de.bmw.infotainment.vehicle.CDS2', 'statusSeatOccupancy', { statusSeatOccupyingDR: 'SITZ_BELEGT', statusSeatOccupyingPS: 1, statusSeatOccupyingRLH: 0, statusSeatOccupyingRRH: 4 });
    eq([x.seats.level('driver', 'heat'), x.seats.level('rearRight', 'cool'), x.seats.tempC()], [2, 1, 3.5], 'levels and 87 = 3.5 C');
    eq(Object.keys(SEATS).map((s) => x.seats.occupancy(s)), ['person', 'child', 'empty', 'none'], 'occupancy');
    x.feed('de.bmw.infrastructure.EnvironmentalInformation', 'ExteriorTemperature', { temperatureExterior: 255 });
    eq(x.seats.tempC(), undefined, '255: no temperature');
    eq([0, 146, 250, 251, 255, undefined].map((r) => { x.feed(CLIMATE2, 'statusTemperatureInside', { temperatureInside: r }); return x.seats.cabinC(); }), [6, 20.6, 31, undefined, undefined, undefined], 'cabin');

    // a request, confirmed from the status
    x = make(); await x.seats.start(); x.state('FAHREN'); x.heat(0);
    let p = x.seats.set('driver', 'heat', 2); await flush();
    eq([x.sent.length, x.sent[0].field, x.sent[0].v], [1, 'operationStratificationSeatHeating', request('driver', 'heat', 2)], 'one request');
    eq(x.seats.job('driver', 'heat').status, 'sending', 'sending');
    x.heat(2);
    eq(await p, { ok: true, why: '' }, 'confirmed'); await x.at(60000);
    eq([x.sent.length, x.seats.job('driver', 'heat').status], [1, 'ok'], 'nothing more sent');

    // never confirmed: 3 tries, then it says so and stays quiet
    p = x.seats.set('driver', 'heat', 3); await flush(); await x.at(TRY_MS * 10);
    const res = await p;
    eq([TRIES, x.sent.length, res.ok, x.seats.job('driver', 'heat').status], [3, 4, false, 'failed'], '3 tries');
    ok(/did not confirm/.test(res.why), res.why);

    // the car answers the write with an error but takes it: no failure
    x = make({ reject: true }); await x.seats.start(); x.state(10); x.heat(0);
    p = x.seats.set('driver', 'heat', 1); await flush(); x.heat('STUFE_1');
    eq((await p).ok, true, 'the status is the answer');

    // 3, then at once 1: the last one wins, the first is not sent again
    x = make(); await x.seats.start(); x.state(10); x.heat(0);
    const a = x.seats.set('driver', 'heat', 3), b = x.seats.set('driver', 'heat', 1); await flush();
    x.heat(3); eq(x.seats.job('driver', 'heat').status, 'sending', 'the old level does not confirm the new');
    await x.at(TRY_MS + 1); x.heat(1);
    eq([(await a).ok, (await b).ok], [false, true], 'replaced, taken');
    eq(x.sent[x.sent.length - 1].v.oPFunctionStageSeatHeaterAICDriver, 'STUFE_1', 'last sent: 1');

    // two seats at once do not disturb each other
    x = make(); await x.seats.start(); x.state(10);
    x.seats.set('driver', 'heat', 1); x.seats.set('passenger', 'cool', 2); await flush();
    eq(x.sent.length, 2, 'both sent');

    // ignition off or unknown, Stop all: nothing sent; switched off between tries: no further try
    x = make(); await x.seats.start();
    eq([(await x.seats.set('driver', 'heat', 1)).ok, x.sent.length], [false, 0], 'car state unknown');
    x.state(5); eq([(await x.seats.set('driver', 'heat', 1)).ok, x.sent.length], [false, 0], 'ignition off');
    x.state(10); x.allowed = false; eq([(await x.seats.set('driver', 'heat', 1)).ok, x.sent.length], [false, 0], 'Stop all');
    x.allowed = true; p = x.seats.set('driver', 'heat', 1); await flush(); x.state(5); await x.at(TRY_MS * 5);
    eq([(await p).ok, x.sent.length], [false, 1], 'switched off meanwhile');

    // the app's signals: one setter, none of BMW's own seat automation
    const sig = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).signals, w = [];
    Object.keys(sig).forEach((i) => Object.keys(sig[i]).forEach((f) => { if (f[0] !== '_' && /w/.test(sig[i][f])) w.push(f); ok(!/AutoClimate|AutomaticSwitch/i.test(f), f); }));
    eq(w, ['operationStratificationSeatHeating'], 'the only field written');

    // the pages: rear seats only when switched on, and back to the driver when their page goes
    const { pages, pageFor } = require(path.join(APP, 'pages.js'));
    eq(pages(false), ['driver', 'passenger'], 'two pages'); eq(pages(true).length, 4, 'four pages');
    eq([pageFor(pages(true), 'rearLeft'), pageFor(pages(false), 'rearLeft')], [2, 0], 'back to the driver');
    console.log('seat climate: ' + checks + ' checks passed');
})().catch((e) => { console.error('FAIL ' + e.message + '\n' + e.stack.split('\n').slice(1, 4).join('\n')); process.exit(1); });
