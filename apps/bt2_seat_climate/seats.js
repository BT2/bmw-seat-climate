'use strict';
/**
 * seats.js - Seat Climate: the seats' heating and ventilation levels and the steering wheel's heating, read from the
 * car and set in it.
 *
 *   const s = new Seats({ signals, log, allowed }); s.start();
 *   s.level(seat, kind)        0 (off) .. 3, undefined: the car has not said (kind: 'heat' | 'cool')
 *   s.level('driver', 'wheel') the steering wheel's heating: 0 or 1; s.wheelFitted: false when the car says it has none
 *   s.set(seat, kind, level, when)   -> { ok, why, sent }; when(): why it may not be sent any more, or '' (asked again right
 *                              before each request leaves); sent: something went out, so the car may still take it
 *   s.job(seat, kind)          the last request { level, status, why } or null
 *   s.check()                  once a second: which services are gone. Nothing they said counts then
 *   s.occupancy(seat)          who sits there, s.byBelt(seat): only the seat belt says so (occupancy.js)
 *   s.cabinC()                 temperature in the cabin (6 .. 31 °C, 6 also stands for colder)
 *   s.tempC(), s.state         outside temperature; the car's state (10 = ready to drive, 7 and up = ignition on)
 *   s.stateLost()              the car does not say its state any more, s.state is the last one it said
 *
 * Names, types and default values are those of the car's own catalog (/etc/oap/someip/someip-interfaces.json).
 * A request changes one level of one seat: every other field says "no action" (KEINE_AKTION; the heat distribution has
 * no such name, its catalog default 31 is sent). Whether the car took it is read back from the seat's status, never
 * assumed: at most TRIES requests, TRY_MS apart, a newer request for the same seat and kind replaces the older one. The kit
 * queues what is sent to the car (signals.js), so whether a request is still wanted is asked when its turn comes.
 * The steering wheel is a service of its own: on or off, asked for with a method; the five bytes that name who asks are
 * zeros (known to work on a G82), the answer is again its status.
 * BMW's own seat automation (seatAutoClimate*, operationAutomaticSwitchDriverSeat, the AUTO fields of statusAURAPerso) is
 * neither read nor written.
 */
const { Occupancy, CONTACT, CDS2, MODEL } = require('./occupancy');

const CLIMATE = 'de.bmw.infotainment.climate.Climate';
const CLIMATE2 = 'de.bmw.infotainment.climate.Climate2';
const ENV = 'de.bmw.infrastructure.EnvironmentalInformation';
const CONDITION = 'de.bmw.infrastructure.VehicleCondition';
const WHEEL = 'de.bmw.body.steeringwheelcomfort.SteeringWheelClimate';
const WRITE = 'operationStratificationSeatHeating', WHEEL_WRITE = 'requestHeating';
const TRIES = 3, TRY_MS = 2000, POLL_MS = 5000, IGNITION = 7, REPORT_MS = 20000;

// field: the suffix of the status fields; op: of the request's fields
const SEATS = {
    driver: { field: 'DR', op: 'Driver' },
    passenger: { field: 'PS', op: 'Passenger' },
    rearLeft: { field: 'DRR', op: 'DriverRear' },
    rearRight: { field: 'PSR', op: 'PassengerRear' },
};
const KINDS = {
    heat: { status: 'statusSeatHeating', member: 'statusSeatHeater', op: 'oPFunctionStageSeatHeaterAIC' },
    cool: { status: 'statusSeatClimate', member: 'statusSeatClimate', op: 'oPFunctionStageSeatClimateAIC' },
};
// everything that can be set: both kinds of every seat, and the steering wheel, the driver's
const PARTS = [];
Object.keys(SEATS).forEach((seat) => Object.keys(KINDS).forEach((kind) => PARTS.push({ seat, kind })));
PARTS.push({ seat: 'driver', kind: 'wheel' });
PARTS.forEach((p) => { p.key = p.seat + '.' + p.kind; });
const DISTRIBUTION = 'oPStratificationSeatHeaterAIC', DISTRIBUTION_NONE = 31, NONE = 'KEINE_AKTION';
const OTHERS = ['oPFunctionStageNeckHeaterAICDriver', 'oPFunctionStageNeckHeaterAICPassenger', 'oPFunctionNeckHeaterAICDriver',
    'oPFunctionNeckHeaterAICPassenger', 'operationSeatHeaterAIC3Tier'];
const STATES = { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5, PRUEFEN_ANALYSE_DIAGNOSE: 7,
    FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12 };
const NOT_VALID = [6, 14, 'RESERVIERT_FUER_DIE_NICHT_UMGESETZTE_KENNUNG__FEHLER', 'WERT_NICHT_VERFUEGBAR'];     // the state's qualifier
// written to the log only: the heat distribution, which a request must leave as it is
const LOGGED = ['statusSeatHeatingLamination'];

/** A level as the car sends it, a number or its name: 0..3, else undefined (not filled in, invalid). */
function levelOf(raw) {
    const m = /^STUFE_([0-3])$/.exec(raw), n = m ? Number(m[1]) : raw;
    return n === 0 || n === 1 || n === 2 || n === 3 ? n : undefined;
}

/** The request that sets one level of one seat and leaves everything else alone. */
function request(seat, kind, level) {
    if (!SEATS[seat] || !KINDS[kind] || typeof level !== 'number' || levelOf(level) === undefined) throw new Error('no such request: ' + [seat, kind, level]);
    const r = {}, seats = Object.keys(SEATS);
    seats.forEach((s) => { r[DISTRIBUTION + SEATS[s].op] = DISTRIBUTION_NONE; });
    seats.forEach((s) => Object.keys(KINDS).forEach((k) => { r[KINDS[k].op + SEATS[s].op] = NONE; }));
    OTHERS.forEach((f) => { r[f] = NONE; });
    r[KINDS[kind].op + SEATS[seat].op] = 'STUFE_' + level;
    return r;
}

/** The request that switches the steering wheel's heating on (1) or off (0). The bytes as a list: the car refuses a Buffer here ("Not an array"). */
function wheelRequest(level) {
    if (level !== 0 && level !== 1) throw new Error('no such request: wheel ' + level);
    return { requestor: [0, 0, 0, 0, 0], heating: level === 1 };
}

class Seats {
    constructor(o) {
        this.signals = o.signals; this.log = o.log;
        this.allowed = o.allowed || (() => true);          // false: Stop all is on
        this.setTimer = o.setTimer || setTimeout; this.clearTimer = o.clearTimer || clearTimeout;
        this.levels = {}; this.jobs = {}; this.raw = {};
        this.sitting = new Occupancy({ log: this.log, note: (name, v) => this.note(name, v), changed: () => this.changed(), gone: (iface) => this.gone(iface) });
        this.temp = this.cabin = undefined; this.state = undefined; this.stateOk = {}; this.reports = {}; this.before = {}; this.up = {};
        this.wheelFitted = undefined;
        this.climate = this.wheel = null; this.subs = []; this.listeners = [];
    }

    onChange(fn) { this.listeners.push(fn); return this; }
    changed() { this.listeners.forEach((fn) => { try { fn(); } catch (e) { this.log.warn('seats: ' + e); } }); }

    /** A raw value into the log when it is a new one. */
    note(name, v) {
        const s = JSON.stringify(v);
        if (this.raw[name] === s) return;
        this.raw[name] = s; this.log.info('car: ' + name + ' ' + s);
    }

    async start() {
        const climate = {};
        Object.keys(SEATS).forEach((seat) => Object.keys(KINDS).forEach((kind) => {
            const f = KINDS[kind].status + SEATS[seat].field, m = KINDS[kind].member + SEATS[seat].field;
            climate[f] = (v) => { this.note(f, v); this.gotLevel(seat, kind, levelOf(v && v[m])); };
        }));
        LOGGED.forEach((f) => { climate[f] = (v) => this.note(f, v); });
        const watch = async (iface, handlers, opts) => {
            const s = await this.signals.watch(iface, '1', handlers, this.log, opts);
            this.log.info('watch ' + iface + ': ' + (s && s.error ? 'error ' + s.error : 'ok'));
            if (s) { this.subs.push(s); s.name = iface; }
            return s;
        };
        // (two fields say it; one that is not filled in does not count against the other)
        const state = (field) => (v) => {
            const raw = v && v.statusConditionVehicle, n = typeof raw === 'number' ? raw : STATES[raw];
            this.stateOk[field] = n >= 1 && n <= 12 && NOT_VALID.indexOf(v.qualifierStatusConditionVehicle) < 0;
            if (!this.stateOk[field] || n === this.state) return;
            // (the levels of an app just started are all new)
            this.before = this.state === undefined ? {} : Object.assign({}, this.reports);
            this.state = n; this.log.info('car: state ' + n); this.changed();
        };
        await Promise.all([
            watch(CLIMATE, climate, { pollMs: POLL_MS }).then((s) => { this.climate = s; }),
            watch(WHEEL, { heatingState: (v) => {
                this.note('heatingState', v);
                if (v && typeof v.functionalityCoded === 'boolean') this.wheelFitted = v.functionalityCoded;
                this.gotLevel('driver', 'wheel', v && v.functionalityCoded && v.availability && typeof v.heating === 'boolean' ? Number(v.heating) : undefined);
            } }, { pollMs: POLL_MS }).then((s) => { this.wheel = s; }),
            watch(ENV, { ExteriorTemperature: (v) => {
                const raw = v && v.temperatureExterior;
                this.temp = typeof raw === 'number' && raw >= 0 && raw < 255 ? raw * 0.5 - 40 : undefined;
                this.changed();
            } }),
            // 0.1 °C steps from 6 °C, 251 and up: no value
            watch(CLIMATE2, { statusTemperatureInside: (v) => {
                const raw = v && v.temperatureInside;
                this.cabin = typeof raw === 'number' && raw >= 0 && raw < 251 ? Math.round(raw + 60) / 10 : undefined;
                this.changed();
            } }, { pollMs: POLL_MS }),
            watch(CONDITION, { VehicleCondition: state('VehicleCondition'), vehicleConditionNoCrc: state('vehicleConditionNoCrc') }),
        ].concat(this.sitting.watches().map((w) => watch(w[0], w[1], { pollMs: POLL_MS }))));
        // once, for the log: which of the services this car has
        this.report = this.setTimer(() => { this.report = null; this.log.info('services: ' + this.subs.map((s) => s.name.split('.').pop() + (s.available ? ' yes' : ' no')).join(', ')); }, REPORT_MS);
        return this;
    }

    stop() {
        Object.keys(this.jobs).forEach((k) => this.finish(this.jobs[k], false, 'the app stopped'));
        if (this.report) { this.clearTimer(this.report); this.report = null; }
        this.subs.forEach((s) => { if (s.shutdown) s.shutdown(); });
        this.subs = []; this.climate = this.wheel = null;
    }

    /** A service that was there and is not any more; one that never said whether it is there is not gone. */
    gone(iface) { return this.up[iface] === false; }
    check() {
        let news = false;
        this.subs.forEach((s) => {
            const now = !!s.available;
            if (now === !!this.up[s.name]) return;
            this.up[s.name] = now; news = true;
            this.log.info('service ' + s.name.split('.').pop() + (now ? ' is there' : ' is gone'));
        });
        if (news) this.changed();
    }

    level(seat, kind) { return this.gone(kind === 'wheel' ? WHEEL : CLIMATE) ? undefined : this.levels[seat + '.' + kind]; }
    /** Whether the car has said this level since its state last changed: else it may be the one from before a stop. */
    isNew(seat, kind) { const key = seat + '.' + kind; return (this.reports[key] || 0) > (this.before[key] || 0); }
    stateLost() { return this.gone(CONDITION) || !Object.keys(this.stateOk).some((f) => this.stateOk[f]); }
    occupancy(seat) { return this.sitting.get(seat); }
    byBelt(seat) { return this.sitting.byBelt(seat); }
    tempC() { return this.gone(ENV) ? undefined : this.temp; }
    cabinC() { return this.gone(CLIMATE2) ? undefined : this.cabin; }
    job(seat, kind) { return this.jobs[seat + '.' + kind] || null; }

    gotLevel(seat, kind, n) {
        const key = seat + '.' + kind, j = this.jobs[key];
        this.levels[key] = n; this.reports[key] = (this.reports[key] || 0) + 1;
        // (the level before the request went out is no answer to it)
        if (j && j.status === 'sending' && j.sent && j.level === n) this.finish(j, true, '');
        this.changed();
    }

    /** Why this may not be sent to the seats (or the steering wheel) now, or ''. */
    blocked(kind, level) {
        if (!this.allowed()) return 'Stop all is on';
        if (this.state === undefined) return 'the car state is not known yet';
        if (this.state < IGNITION) return 'the ignition is off';
        if (level && this.stateLost()) return 'the car state is not known';          // (switching off may still go)
        const wheel = kind === 'wheel', service = wheel ? this.wheel : this.climate;
        return service && service.proxy && !this.gone(wheel ? WHEEL : CLIMATE) ? '' : wheel ? 'no steering wheel service' : 'no climate service';
    }
    refused(j) { return this.blocked(j.kind, j.level) || (j.when && j.when()) || ''; }

    set(seat, kind, level, when) {
        const wheel = seat === 'driver' && kind === 'wheel', value = wheel ? wheelRequest(level) : request(seat, kind, level), key = seat + '.' + kind, old = this.jobs[key];
        if (old) this.finish(old, false, 'replaced by a newer request');
        // something went out that the car has not answered: what it says now may still change
        const unsure = !!old && old.sent && old.status === 'failed';
        return new Promise((resolve) => {
            const j = this.jobs[key] = { key, kind, level, value, when, status: 'sending', why: '', tries: 0, timer: null, queued: false, sent: false, resolve };
            if (this.level(seat, kind) === level && !unsure) this.finish(j, true, 'already at this level');
            else this.attempt(j);
            this.changed();
        });
    }

    attempt(j) {
        j.timer = null;
        if (j.status !== 'sending') return;
        const why = this.refused(j);
        if (why) { this.finish(j, false, why); return; }
        if (j.tries >= TRIES) { this.finish(j, false, 'the car did not confirm it' + (j.error ? ' (' + j.error + ')' : '')); return; }
        j.tries++;
        // (still waiting in the kit's queue: not a second one behind it)
        if (!j.queued) this.send(j);
        j.timer = this.setTimer(() => this.attempt(j), TRY_MS);
    }

    /** One request. The kit calls it when its turn comes, and only then is it known whether it is still wanted. */
    send(j) {
        const wheel = j.kind === 'wheel', real = (wheel ? this.wheel : this.climate).proxy;
        const go = (call) => {
            j.queued = false;
            if (j.status !== 'sending') return null;
            const why = this.refused(j);
            if (why) { this.finish(j, false, why); return null; }
            j.sent = true;
            this.log.info('set ' + j.key + ' to ' + j.level + ', request ' + j.tries);
            return call();
        };
        const proxy = { callMethod: (m, v, ms) => go(() => real.callMethod(m, v, ms)), setValue: (f, v, ms) => go(() => real.setValue(f, v, ms)) };
        j.queued = true;
        // an error here is only noted: the status decides
        Promise.resolve().then(() => (wheel ? this.signals.call(proxy, WHEEL_WRITE, j.value, TRY_MS) : this.signals.set(proxy, WRITE, j.value, TRY_MS)))
            .then(() => { if (j.sent) this.log.info('set ' + j.key + ': request sent'); },
                (e) => { j.queued = false; j.error = String((e && e.message) || e); this.log.warn('set ' + j.key + ': ' + j.error); });
    }

    finish(j, ok, why) {
        if (j.status !== 'sending') return;
        if (j.timer !== null) this.clearTimer(j.timer);
        j.timer = null; j.status = ok ? 'ok' : 'failed'; j.why = why; j.at = Date.now();
        this.log.info('set ' + j.key + ' to ' + j.level + ': ' + j.status + (why ? ', ' + why : ''));
        j.resolve({ ok, why, sent: j.sent });
        this.changed();
    }
}

module.exports = { Seats, SEATS, KINDS, PARTS, levelOf, request, wheelRequest, CLIMATE, CLIMATE2, WHEEL, WRITE, WHEEL_WRITE, TRIES, TRY_MS };
