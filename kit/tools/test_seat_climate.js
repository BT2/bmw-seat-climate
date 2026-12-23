'use strict';
// Seat Climate (apps/bt2_seat_climate): what is written to the car for one seat, how the car's answers are read, a request
// confirmed from the status, at most 3 tries, the newest request wins, nothing sent with the ignition off or during
// Stop all. Fake signals and clock, no car needed:  node kit/tools/test_seat_climate.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const APP = path.join(__dirname, '..', '..', 'apps', 'bt2_seat_climate');
const { Seats, SEATS, levelOf, request, wheelRequest, CLIMATE, CLIMATE2, WHEEL, TRIES, TRY_MS } = require(path.join(APP, 'seats.js'));

let checks = 0;
const eq = (a, b, m) => { checks++; assert.deepStrictEqual(a, b, m); };
const ok = (c, m) => { checks++; assert.ok(c, m); };
const flush = () => new Promise((r) => setImmediate(() => setImmediate(r)));

function make(opts) {
    opts = opts || {};
    let t = 0, timers = [], id = 0;
    const h = {}, subs = {}, sent = [], logs = [];
    const signals = {
        watch: async (iface, inst, handlers) => { h[iface] = Object.assign(h[iface] || {}, handlers); return (subs[iface] = { proxy: { callMethod: async (method, v) => { if (!Array.isArray(v.requestor)) throw new Error('requestor: Not an array'); /* as the car's own binding does (its log, 0.4.2) */ sent.push({ iface, method, v }); }, setValue: async (field, v) => { sent.push({ iface, field, v }); if (opts.reject) throw new Error('no answer'); } }, shutdown() {} }); },
        // (as the kit's: the proxy is called when the turn comes)
        call: async (p, method, v, ms) => { await x.turn; return p.callMethod(method, v, ms); },
        set: async (p, field, v, ms) => { await x.turn; return p.setValue(field, v, ms); },
    };
    const x = { h, subs, sent, logs, allowed: true, turn: null };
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

    // who sits where: the first service that knows it, whichever this car has; the belts only when no sensor does
    const { CONTACT, CDS2, MODEL } = require(path.join(APP, 'occupancy.js'));
    const who = () => Object.keys(SEATS).map((s) => x.seats.occupancy(s)), by = () => Object.keys(SEATS).filter((s) => x.seats.byBelt(s));
    x = make(); await x.seats.start(); eq([who(), by()], [[undefined, undefined, undefined, undefined], []], 'silent');
    x.feed(CDS2, 'statusSeatOccupancy', { statusSeatOccupyingDR: 7, statusSeatOccupyingPS: 6, statusSeatOccupyingRLH: 4, statusSeatOccupyingRRH: 'SIGNAL_UNGUELTIG' }); eq(who(), [undefined, undefined, 'none', undefined], 'not filled in');
    x.feed(CDS2, 'statusBeltContacts2', { statusBeltBuckleSwitchDR: 1, statusBeltBuckleSwitchPS: 0, statusBeltBuckleSwitchRLH: 'SCHALTER_GURTSCHLOSS_GESTECKT', statusBeltBuckleSwitchRRH: 3 });
    eq([who(), by()], [['person', 'unbelted', 'person', undefined], ['driver', 'passenger', 'rearLeft']], 'by the belts');
    x.feed(MODEL, 'seatOccupancyStatusForEachSeat', [[3, 3], [1, 1], ['PASSENGERREARSEATROW2', 'SEATEMPTY'], [4, 5]].map((q) => ({ seatLocation: { absoluteSeatLocation: 10, relativeSeatLocation: q[0] }, seatOccupancy: q[1], confidenceSeatOccupancy: 90 })));
    eq([who(), by()], [['person', 'child', 'person', 'empty'], ['rearLeft']], 'the occupant model');
    const contact = (n, ps) => x.feed(CONTACT, 'StatusBeltContactSeatOccupying', { aliveCounterStatusBeltContactSeatOccupying: n, statusSeatOccupyingDR: 'SITZ_BELEGT', statusSeatOccupyingPS: ps, statusSeatOccupyingRLH: 0, statusSeatOccupyingRRH: 7, statusBeltBuckleSwitchDR: 1 });
    contact(1, 3); eq([who(), by()], [['person', 'child', 'empty', 'empty'], []], 'the airbag unit before the others, a child seat before all');
    x.feed(MODEL, 'seatOccupancyStatusForEachSeat', [{ seatLocation: { relativeSeatLocation: 3 }, seatOccupancy: 5 }]); contact(1, 3); eq(who()[1], 'person', 'the airbag unit');
    const lines = x.logs.length; for (let i = 2; i < 15; i++) contact(i, 3); eq(x.logs.length, lines, 'its counter does not fill the log');
    contact(1, 0); eq(who()[1], 'empty', 'got out'); await x.at(20001); ok(x.logs.some((l) => /^services: /.test(l)), 'the services in the log');

    // a request, confirmed from the status
    x = make(); await x.seats.start(); x.state('FAHREN'); x.heat(0);
    let p = x.seats.set('driver', 'heat', 2); await flush();
    eq([x.sent.length, x.sent[0].field, x.sent[0].v], [1, 'operationStratificationSeatHeating', request('driver', 'heat', 2)], 'one request');
    eq(x.seats.job('driver', 'heat').status, 'sending', 'sending');
    x.heat(2);
    eq(await p, { ok: true, why: '', sent: true }, 'confirmed'); await x.at(60000);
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

    // the steering wheel: on or off, over its own service, confirmed from its status
    x = make(); await x.seats.start(); x.state(10);
    const wheel = (coded, avail, on) => { x.feed(WHEEL, 'heatingState', { functionalityCoded: coded, availability: avail, heating: on }); return x.seats.level('driver', 'wheel'); };
    eq([x.seats.level('driver', 'wheel'), x.seats.wheelFitted], [undefined, undefined], 'not said yet');
    eq([wheel(true, true, true), wheel(true, false, true), wheel(true, true, false), x.seats.wheelFitted], [1, undefined, 0, true], 'on, not available, off');
    p = x.seats.set('driver', 'wheel', 1); await flush();
    eq(x.sent, [{ iface: WHEEL, method: 'requestHeating', v: { requestor: [0, 0, 0, 0, 0], heating: true } }], 'one call'); wheel(true, true, true);
    eq((await p).ok, true, 'confirmed'); p = x.seats.set('driver', 'wheel', 0); await flush(); eq(x.sent[1].v.heating, false, 'off'); await x.at(TRY_MS * 10);
    eq([(await p).ok, x.sent.length], [false, 4], 'never confirmed: 3 tries');
    x.state(5); eq([(await x.seats.set('driver', 'wheel', 0)).ok, x.sent.length], [false, 4], 'ignition off: nothing sent');
    eq([wheel(false, false, false), x.seats.wheelFitted], [undefined, false], 'a car without it');
    [2, -1, true].forEach((v) => { checks++; assert.throws(() => wheelRequest(v)); }); checks++; assert.throws(() => x.seats.set('passenger', 'wheel', 1));
    if (fs.existsSync(cat)) {
        const m = JSON.parse(fs.readFileSync(cat, 'utf8')).interfaces[WHEEL].methods.requestHeating.inputs;
        eq([m.map((q) => q.name), m[0].arrayMinLength], [Object.keys(wheelRequest(1)), wheelRequest(1).requestor.length], 'as in the car\'s catalog');
    }

    // ignition off or unknown, Stop all: nothing sent; switched off between tries: no further try
    x = make(); await x.seats.start();
    eq([(await x.seats.set('driver', 'heat', 1)).ok, x.sent.length], [false, 0], 'car state unknown');
    x.state(5); eq([(await x.seats.set('driver', 'heat', 1)).ok, x.sent.length], [false, 0], 'ignition off');
    x.state(10); x.allowed = false; eq([(await x.seats.set('driver', 'heat', 1)).ok, x.sent.length], [false, 0], 'Stop all');
    x.allowed = true; p = x.seats.set('driver', 'heat', 1); await flush(); x.state(5); await x.at(TRY_MS * 5);
    eq([(await p).ok, x.sent.length], [false, 1], 'switched off meanwhile');

    // the app's signals: one setter, none of BMW's own seat automation
    const sig = JSON.parse(fs.readFileSync(path.join(APP, 'app.json'), 'utf8')).signals, w = [];
    Object.keys(sig).forEach((i) => Object.keys(sig[i]).forEach((f) => { if (f[0] !== '_' && /w/.test(sig[i][f])) w.push(f); ok(!/AutoClimate|AutomaticSwitch|AURA/i.test(f), f); }));
    eq(w, ['operationStratificationSeatHeating'], 'the only field written');
    eq(Object.keys(sig).filter((i) => sig[i]._methods).map((i) => [i, sig[i]._methods]), [[WHEEL, ['requestHeating']]], 'the only method called');

    // and nothing of BMW's AUTO inside the structs that are read
    if (fs.existsSync(cat)) {
        const db = JSON.parse(fs.readFileSync(cat, 'utf8'));
        Object.keys(sig).forEach((i) => Object.keys(sig[i]).filter((f) => /[rs]/.test(sig[i][f]) && f[0] !== '_').forEach((f) => ((db.datatypes[db.interfaces[i].fields[f].dataRef] || {}).members || []).forEach((m) => ok(!/AUTO/.test(m.name), f + '.' + m.name))));
    }

    // the screen itself (main.js), with the kit's buttons: which seat a confirmation is for, no buttons without the kit's touch
    {
        const RT = path.join(__dirname, '..', 'runtime'), rt = (f) => require(path.join(RT, f)), { Recorder } = rt('record'), { Auto } = require(path.join(APP, 'auto.js'));
        x = make(); await x.seats.start(); x.state(10);
        const values = { rearSeats: true }, settings = { get: (k) => values[k], set: (k, v) => { values[k] = v; } }, auto = new Auto({ settings, seats: x.seats, log: { info() {}, warn() {} } });
        let spec, tab, cv, own = true;
        new Function('require', fs.readFileSync(path.join(APP, 'main.js'), 'utf8'))((k) => (k === './kit/mgu' ? { run: (v) => { spec = v; } } : k === './kit/gauges' ? rt('gauges') : require(path.join(APP, k))));
        await spec.start({ settings, background: { auto, seats: x.seats, allowed: () => true, begin() {} }, onTab: (f) => { tab = f; }, loop() {}, theme: () => rt('themes').theme('m_tricolour'),
            canvas: (w, h) => Object.assign(new Recorder(w, h), { own }), ui: { onClick() {}, image: (id, c) => { cv = c; } } });
        const tap = (re) => cv.targets.find((q) => re.test(q.key)).run(), ons = () => Object.keys(values).filter((k) => /Auto$/.test(k) && values[k]);
        tab(1); tap(/heatauto$/); eq(ons(), [], 'nothing known of who sits there: asked first'); tab(2); tap(/heatauto$/); tab(3); tap(/heatauto$/); eq(ons(), [], 'one press on each seat: none of them on');
        tap(/heatauto$/); eq(ons(), ['rearRightHeatAuto'], 'twice on the same one'); tab(0); tap(/heatauto$/); eq(ons().length, 2, 'the driver: at once');
        x.feed(CDS2, 'statusSeatOccupancy', { statusSeatOccupyingPS: 3 }); tab(1); tap(/coolauto$/); eq(ons().length, 3, 'a sensor says a person: at once');
        own = false; tab(0); eq(cv.targets.length, 0, 'no buttons without the kit\'s touch');
    }

    // the pages: rear seats only when switched on, and back to the driver when their page goes
    const { pages, pageFor } = require(path.join(APP, 'pages.js'));
    eq(pages(false), ['driver', 'passenger'], 'two pages'); eq(pages(true).length, 4, 'four pages');
    eq([pageFor(pages(true), 'rearLeft'), pageFor(pages(false), 'rearLeft')], [2, 0], 'back to the driver');
    // the icons, on the GPU's recorder and on the software canvas (they do not know the same shapes)
    const { icon } = require(path.join(APP, 'icons.js')), RT = path.join(__dirname, '..', 'runtime');
    const { Recorder } = require(path.join(RT, 'record.js')), { Canvas } = require(path.join(RT, 'canvas.js'));
    ['heat', 'cool', 'wheel'].forEach((k) => [new Recorder(100, 100), new Canvas(100, 100)].forEach((cv) => { checks++; icon(cv, k, 10, 10, 34, '#ffffff', '#ff5a4a'); }));

    console.log('seat climate: ' + checks + ' checks passed');
})().catch((e) => { console.error('FAIL ' + e.message + '\n' + e.stack.split('\n').slice(1, 4).join('\n')); process.exit(1); });
