'use strict';
/**
 * auto.js - Seat Climate's own automation: heating below, ventilation above an outside temperature, per seat.
 *
 *   const a = new Auto({ seats, settings, file, log, allowed }); a.load(); setInterval(() => a.tick(), 1000);
 *   a.conf(seat, kind)                  { on, limit (°C), level 1..3, minutes (0: no limit), late 'off' | 'cold' | 'on' }
 *   a.change(seat, kind, field, value)  a choice of the user's, saved with the app's settings
 *   a.step(seat, kind, field, dir)      the same, one step up (1) or down (-1)
 * The driver's seat has a third kind, 'wheel': the steering wheel's heating, below its own limit, on or off (level 1).
 *
 *   a.hand(seat, kind, level)           the user presses a level on the app's screen: sends it too
 *   a.text(seat, kind)                  what it is doing, for the screen
 *   a.stuck()                           ['driver.heat', ..]: to be off, and the car has not confirmed it
 *
 * A drive is the time the car is ready to drive (state 10); a stop shorter than STOP is part of it: what is done stays
 * done, and what the stop cut short goes on with the time it had left. Someone who gets in after the first EARLY of a
 * drive (not the driver) is late: "late" says whether the function still starts by itself for them: never ('off'), always
 * ('on'), or heating only while the cabin is below COLD_CABIN ('cold'). Heating, of any seat and of the steering wheel, is
 * for a cold start: later than EARLY after the drive began, the person got in or the user asked for it, it starts only
 * while the cabin is below COLD_CABIN (warmNo). In a drive each function of each seat is:
 *   idle      waiting: starts as soon as the temperature is past the limit, someone sits there (not asked of the
 *             driver's seat), and neither heating nor ventilation of the seat is on
 *   starting  asked for, not confirmed yet       on     running, "ran" counts its time
 *   stopping  asked to switch off, "then" says what follows
 *   stuck     the car did not confirm the switching off: asked again RETRIES times, said on the screen until it is off
 *   done      its time is over                   manual changed by hand          failed   the car did not take it
 * The last three stay until the drive ends, Auto is switched off and on again, or the user asks for more: a limit moved
 * so that it covers more temperatures starts it afresh, a longer time after "done" gives it the rest of that time. A level
 * the car takes after all is timed like any other. Whether it may start is asked again right before every request
 * (startNo). A child seat stops it at once, whatever else is known. The levels are set by seats.js; BMW's own seat
 * automation is not used. The state is kept in a file, so an app restarted in a drive goes on where it was.
 */
const fs = require('fs');
const { SEATS, PARTS } = require('./seats');

const DRIVE = 10, IGNITION = 7;         // the car's state: ready to drive; from 7 up the ignition is on
const HOLD = 30000;                     // before it goes off: the seat empty, or the temperature back, for this long
const BACK = 2;                         // °C past the limit before a function without a time goes off
const APART = 4;                        // °C between heating's limit and ventilation's
const DIFFERS = 6500;                   // another level for longer than one poll (seats.js): changed by hand
const STOP = 900000;                    // not ready to drive for less than this: still the same drive
const EARLY = 300000;                   // the start of a drive: who gets in now is not late, and heating does not ask for the cabin
const COLD_CABIN = 15;                  // °C in the cabin: below it heating may start later in the drive too
const TAKE_OVER = 1200000, TAKE_IN = 60000; // the car switches the seats back on itself after a stop: ours again
const UNKNOWN = 120000;                 // it was on, and what it depends on is not known any more: off after this long
const LATE_OK = 60000;                  // a request given up on that the car takes after all within this: ours, not a hand's
const RETRY = 60000, RETRIES = 5;       // switching off not confirmed: asked again this often, so many times
const CLOCK_BACK = 7200000;             // the clock set back by less than this in a stop: the same drive
const SAVE = 60000, MAX_TICK = 5000;    // (MAX_TICK: a gap between two ticks says nothing of what was so in between)
const DEFAULTS = { heat: { on: false, limit: 0, level: 2, minutes: 10, late: 'off' }, cool: { on: false, limit: 18, level: 2, minutes: 10, late: 'on' },
    wheel: { on: false, limit: 0, level: 1, minutes: 10, late: 'on' } };
const LIMITS = { min: -20, max: 35 };
const MINUTES = [1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50, 60, 0];   // as - and + go through them; 0, no limit, is past the longest
const FIELDS = { on: 'Auto', limit: 'Limit', level: 'Level', minutes: 'Minutes', late: 'Late' };
const LATE = { heat: ['off', 'cold', 'on'], cool: ['off', 'on'], wheel: ['on'] };
const OTHER = { heat: 'cool', cool: 'heat' };
const SUFFIX = { heat: 'Heat', cool: 'Cool', wheel: 'Wheel' };
const NAME = { heat: 'heating', cool: 'ventilation' };
const EMPTY = { empty: 'nobody on the seat', unbelted: 'the seat belt is not fastened', child: 'child seat', object: 'a thing on the seat', none: 'no seat sensor' };

const setting = (seat, kind, field) => seat + SUFFIX[kind] + FIELDS[field];
const isPast = (kind, t, limit) => (kind === 'cool' ? t > limit : t < limit);      // cold enough to heat, warm enough to ventilate
const valid = {
    on: (v) => typeof v === 'boolean',
    limit: (v) => Number.isInteger(v) && v >= LIMITS.min && v <= LIMITS.max,
    level: (v, kind) => v === 1 || (kind !== 'wheel' && (v === 2 || v === 3)),
    minutes: (v) => MINUTES.indexOf(v) >= 0,
    late: (v, kind) => LATE[kind].indexOf(v) >= 0,
};
const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);              // from the file
const isRear = (seat) => seat === 'rearLeft' || seat === 'rearRight';
const BUSY = ['starting', 'on', 'stopping', 'stuck'];
// held: ours and confirmed while another level is asked for; refused: the level the car did not take instead of it;
// prev: ours before a stop, gap: ms the app was not running
const fresh = () => ({ phase: 'idle', ran: 0, level: 0, then: '', held: 0, refused: 0, tries: 0, time: 0, away: 0, unknown: 0, differs: 0, other: 0, past: 0, check: false, prev: 0, gap: 0 });
// seconds of a process clock: the head unit's own clock can jump
const steady = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };

class Auto {
    constructor(o) {
        this.seats = o.seats; this.settings = o.settings; this.file = o.file; this.log = o.log;
        this.allowed = o.allowed || (() => true);          // false: Stop all is on
        this.clock = o.clock || steady; this.wall = o.wall || Date.now;
        this.keys = PARTS; this.st = {};
        this.reset();
        this.driving = false; this.parked = false; this.leftAt = 0; this.driveMs = 0; this.sinceMs = 0; this.unsaved = 0; this.last = null; this.ended = null;
        this.handAt = {}; this.pressed = {}; this.booted = null;
    }

    reset() {
        this.keys.forEach((k) => { this.st[k.key] = fresh(); });
        this.wished = {};               // when the user asked for it, or a stop cut it short (ms into the drive)
        this.was = {};                  // active at the last tick
        this.sat = {};                  // who sits where: { in, at (ms into the drive), away, child (ms it still counts as a child seat) }
        Object.keys(SEATS).forEach((seat) => { this.sat[seat] = { in: false, at: 0, away: 0, child: 0 }; });
    }

    /* ---------- the user's choices ---------- */
    conf(seat, kind) {
        const c = {};
        Object.keys(FIELDS).forEach((f) => { const v = this.settings.get(setting(seat, kind, f)); c[f] = valid[f](v, kind) ? v : DEFAULTS[kind][f]; });
        return c;
    }

    change(seat, kind, field, value) {
        if (!valid[field](value, kind)) return;
        if (field === 'limit' && OTHER[kind]) {
            const o = this.conf(seat, OTHER[kind]).limit;
            value = kind === 'heat' ? Math.min(value, o - APART) : Math.max(value, o + APART);
            if (!valid.limit(value)) return;
        }
        const was = this.conf(seat, kind)[field], key = seat + '.' + kind;
        this.settings.set(setting(seat, kind, field), value, 'user');
        if ((field === 'on' && value) || (field === 'limit' && (kind === 'cool' ? value < was : value > was))) { this.wished[key] = this.driveMs; this.again(key, 0); }
        if (field === 'minutes' && was && (!value || value > was) && this.st[key].phase === 'done') this.again(key, this.st[key].ran);
    }

    /** Paused or done in this drive, and the user wants it after all: waiting again, ran of its time used up. */
    again(key, ran) {
        const phase = this.st[key].phase;
        // (on, and the car says another level: just changed by hand, not noticed as that yet)
        if (phase !== 'manual' && phase !== 'done' && phase !== 'failed' && !(phase === 'on' && this.st[key].differs)) return;
        this.st[key] = Object.assign(fresh(), { ran });
        delete this.handAt[key];
        this.wished[key] = this.driveMs;
        this.log.info('auto: ' + key + ' ' + phase + ' -> idle, asked for again');
        this.save();
    }

    step(seat, kind, field, dir) {
        const v = this.conf(seat, kind)[field];
        this.change(seat, kind, field, field === 'minutes' ? MINUTES[MINUTES.indexOf(v) + dir] : v + dir);
    }

    /**
     * A level pressed on the screen. The hand wins: Auto pauses. Off is seen through like Auto's own (stuck when the car
     * does not confirm it). The seat's other function goes off first, and only then this one is sent.
     */
    hand(seat, kind, level) {
        const key = seat + '.' + kind, k = this.keys.find((q) => q.key === key), s = this.st[key], o = OTHER[kind];
        const id = this.pressed[seat] = (this.pressed[seat] || 0) + 1;
        if (level && s.phase === 'on' && s.level === level && this.seats.level(seat, kind) === level) return;    // Auto has it at that level: its time goes on
        this.handAt[key] = this.wall();
        if (!level) { this.stop(k, 'manual', 'switched off on the screen'); return; }
        this.to(key, 'manual', 'set on the screen');
        const go = () => { if (this.pressed[seat] === id) this.seats.set(seat, kind, level, () => (o && this.seats.level(seat, o) > 0 ? NAME[o] + ' is still on' : '')); };
        if (!this.otherOn(seat, kind)) { go(); return; }
        this.handAt[seat + '.' + o] = this.wall();
        this.stop(this.keys.find((q) => q.key === seat + '.' + o), 'manual', NAME[kind] + ' chosen on the screen').then(go);
    }

    /** Switched on, and the seat (or its ventilation) not left out in the settings. */
    active(seat, kind) {
        if (this.settings.get('automation') === false) return false;
        if (isRear(seat) && (!this.settings.get('rearSeats') || (kind === 'cool' && !this.settings.get('rearCool')))) return false;
        return this.conf(seat, kind).on;
    }

    /* ---------- the drive ---------- */
    /** Once a second. */
    tick() {
        const now = this.clock(), gone = this.last === null ? 0 : Math.max(0, now - this.last), dt = Math.min(MAX_TICK, gone);
        this.last = now;
        this.seats.check();
        const state = this.seats.state;
        if (state === undefined) return;
        if (state !== DRIVE) {
            if (this.driving && !this.parked) { this.parked = true; this.leftAt = this.wall(); this.save(); }
            // the ignition still on, and with it what we switched on: its time goes on, and it is switched off as in the drive
            const on = this.driving && state >= IGNITION ? this.keys.filter((k) => { const s = this.st[k.key]; return s.phase === 'on' && this.seats.level(k.seat, k.kind) === s.level; }) : [];
            on.forEach((k) => { this.st[k.key].ran += gone; if (this.allowed()) this.one(k, dt); });
            if (this.driving && !on.length && !this.shortStop()) this.endDrive();
            return;
        }
        if (this.driving && this.parked) { if (this.shortStop()) this.resume(); else this.endDrive(); }
        if (!this.driving) this.beginDrive();
        this.driveMs += gone; this.sinceMs += gone;
        Object.keys(SEATS).forEach((seat) => this.sits(seat, dt));
        // what heats goes on heating while the app hangs or Stop all is on: that is part of its time
        this.keys.forEach((k) => { const s = this.st[k.key]; if (s.phase === 'on' || s.phase === 'starting') s.ran += gone; });
        if (this.allowed()) this.keys.forEach((k) => this.one(k, dt));
        this.unsaved += dt;
        if (this.unsaved >= SAVE) this.save();
    }

    shortStop() { const ago = this.wall() - this.leftAt; return ago > -CLOCK_BACK && ago < STOP; }

    beginDrive() {
        const st = Object.assign({}, this.st);
        this.reset(); this.driving = true; this.parked = false; this.driveMs = this.sinceMs = 0;
        // set by hand just before driving off: that counts for this drive; long ago in the parked car: not
        this.keys.forEach((k) => { const ago = this.wall() - this.handAt[k.key]; if (ago >= 0 && ago < STOP) this.st[k.key] = st[k.key]; });
        const e = this.ended, ago = e ? this.wall() - e.at : -1;
        if (e && ago >= 0 && ago < TAKE_OVER) this.keys.forEach((k) => { this.st[k.key].prev = e.levels[k.key] || 0; });
        this.ended = this.booted = null;
        this.log.info('auto: a drive begins'); this.save();
    }

    /** Ready to drive again after a short stop (or the app is back): what was on goes on with the time it had left. */
    resume() {
        this.parked = false; this.sinceMs = 0;
        this.log.info('auto: the drive goes on');
        this.keys.forEach((k) => {
            const s = this.st[k.key], was = s.phase;
            if (was === 'on' || was === 'starting') {
                this.wished[k.key] = this.driveMs;
                this.to(k.key, 'idle', 'after a stop'); s.prev = s.held || s.level; s.held = 0;
                // the app ended in the middle of the drive: if it is still on, it was on all the time
                if (this.booted && this.booted.driving) s.gap = Math.max(0, this.wall() - this.leftAt);
            }
            if (was === 'stopping' || was === 'stuck') s.check = true;
        });
        this.booted = null;
        this.save();
    }

    endDrive() {
        this.ended = this.running(this.leftAt);
        this.driving = this.parked = false; this.reset();
        this.log.info('auto: the drive is over'); this.save();
    }

    running(at) {
        const levels = {};
        this.keys.forEach((k) => { const s = this.st[k.key]; if (s.phase === 'on' || s.phase === 'starting') levels[k.key] = s.level; });
        return { at, levels };
    }

    /** Who sits there, and since when: up for less than HOLD is not gone; a silent sensor changes nothing. */
    sits(seat, dt) {
        const o = this.seats.occupancy(seat), p = this.sat[seat];
        if (o === undefined) return;
        // a child seat counts until a seat sensor (the belt cannot tell) has said something else for HOLD
        if (o === 'child') p.child = HOLD; else if (o !== 'none' && !this.seats.byBelt(seat)) p.child = Math.max(0, p.child - dt);
        if (o === 'person') { if (!p.in) { p.in = true; p.at = this.driveMs; } p.away = 0; } else if (p.in && (p.away += dt) >= HOLD) p.in = false;
    }

    /** '', or why this function does not start by itself for someone who got in later. */
    lateNo(seat, kind) {
        const p = this.sat[seat], late = this.conf(seat, kind).late, cabin = this.seats.cabinC();
        if (seat === 'driver' || !p.in || p.at <= EARLY || late === 'on') return '';
        if (late === 'off') return 'got in later, Late entry is off';
        return cabin === undefined ? 'got in later, no cabin temperature' : cabin < COLD_CABIN ? '' : 'got in later, the cabin is warm';
    }

    /** '', or why this heating does not start any more: not at the start of the drive, and the cabin warm by now. */
    warmNo(seat, kind) {
        const p = this.sat[seat], cabin = this.seats.cabinC(), since = Math.max(this.wished[seat + '.' + kind] || 0, seat !== 'driver' && p.in ? p.at : 0);
        if (kind === 'cool' || this.driveMs - since <= EARLY || cabin < COLD_CABIN) return '';
        return cabin === undefined ? 'no cabin temperature: starts only early in the drive' : 'warm cabin: heats only below ' + COLD_CABIN + ' °C inside';
    }

    to(key, phase, why) {
        const s = this.st[key];
        if (s.phase === phase) return;
        this.log.info('auto: ' + key + ' ' + s.phase + ' -> ' + phase + (why ? ', ' + why : ''));
        s.phase = phase; s.time = s.away = s.unknown = s.differs = s.other = s.past = 0; s.check = false;
        this.save();
    }

    /* ---------- one function of one seat ---------- */
    one(k, dt) {
        const s = this.st[k.key], c = this.conf(k.seat, k.kind), n = this.seats.level(k.seat, k.kind), active = this.active(k.seat, k.kind);
        s.time += dt;
        if (active && this.was[k.key] === false) this.wished[k.key] = this.driveMs;         // switched on in the settings
        this.was[k.key] = active;
        // a stop of the car or a restart of the app came between while it was switching off: the seat says how it went
        if (s.check) {
            if (n === undefined) return;
            s.check = false;
            if (!n) this.to(k.key, s.then, 'off after a stop');
            else if (this.ours(s, n)) { const tries = s.tries; this.stop(k, s.then, 'still on after a stop'); s.tries = tries; }
            else this.to(k.key, 'manual', 'level ' + n + ' set by hand');
            return;
        }
        if (s.phase === 'on') this.whileOn(k, s, c, n, active, dt);
        else if (s.phase === 'starting') { const no = !s.held && this.startNo(k, true); if (no) this.stop(k, 'idle', no); }
        else if (s.phase === 'stuck') this.whileStuck(k, s, n);
        else if (s.phase === 'failed' && n) {
            if (n === s.level && s.time <= LATE_OK) this.to(k.key, 'on', 'the car took it late'); else this.to(k.key, 'manual', 'level ' + n + ' set by hand');
        } else if (s.phase === 'idle' && (active || s.prev)) this.whileIdle(k, s, c, n, active);
    }
    ours(s, n) { return n === s.level || (s.held > 0 && n === s.held) || (s.refused > 0 && n === s.refused); }

    /** '', or why it may not be switched on (anew: not only to another level) at this moment. */
    startNo(k, anew) {
        const seat = k.seat, o = this.seats.occupancy(seat), t = this.seats.tempC();
        if (this.seats.state !== DRIVE || this.seats.stateLost()) return 'the car is not ready to drive';
        if (!this.active(seat, k.kind)) return 'Auto switched off';
        if (this.child(seat)) return EMPTY.child;
        if (this.otherOn(seat, k.kind)) return NAME[OTHER[k.kind]] + ' is on';
        if (!anew) return '';
        if (!this.seated(seat)) return EMPTY[o] || 'the seat sensor is silent';
        return t === undefined ? 'no outside temperature' : isPast(k.kind, t, this.conf(seat, k.kind).limit) ? '' : t + ' °C';
    }
    child(seat) { return seat !== 'driver' && (this.sat[seat].child > 0 || this.seats.occupancy(seat) === 'child'); }

    whileIdle(k, s, c, n, active) {
        if (n) {
            // on, but not by us in this drive: the car's own memory of what we had on before a short stop, or the user
            if (s.prev === n && this.sinceMs <= TAKE_IN) {
                if (!this.seats.isNew(k.seat, k.kind)) return;       // still what it said before the stop
                s.level = n; s.ran += s.gap; s.gap = s.prev = 0;
                this.to(k.key, 'on', 'the car went on with it');
            } else if (active) this.to(k.key, 'manual', 'already on');
            return;
        }
        if (n !== 0 || this.startNo(k, true) || this.lateNo(k.seat, k.kind) || this.warmNo(k.seat, k.kind)) return;
        if (c.minutes && s.ran >= c.minutes * 60000) this.to(k.key, 'done', 'no time left'); else this.start(k, c.level, this.seats.tempC() + ' °C');
    }

    whileOn(k, s, c, n, active, dt) {
        if (n && n === s.refused) { s.level = n; s.refused = 0; }                   // another level, taken late
        if (n !== undefined && n !== s.level) {
            if ((s.differs += dt) >= DIFFERS) this.to(k.key, 'manual', 'level ' + n + ' set by hand');
            return;
        }
        s.differs = 0;
        if (!active) { this.stop(k, 'idle', 'Auto switched off'); return; }
        const o = this.seats.occupancy(k.seat), other = OTHER[k.kind];
        if (this.child(k.seat)) { this.stop(k, 'idle', EMPTY.child); return; }
        s.away = k.seat !== 'driver' && o !== undefined && o !== 'person' ? s.away + dt : 0;
        if (s.away >= HOLD) { this.stop(k, 'idle', EMPTY[o]); return; }
        const t = this.seats.tempC(), blind = k.seat !== 'driver' && o === undefined ? 'the seat sensor is silent' : !c.minutes && t === undefined ? 'no outside temperature' : '';
        s.unknown = blind ? s.unknown + dt : 0;
        if (s.unknown >= UNKNOWN) { this.stop(k, 'idle', blind); return; }
        // the seat's other function switched on by hand in the car: never both
        s.other = other && this.seats.level(k.seat, other) > 0 ? s.other + dt : 0;
        if (s.other >= DIFFERS) { this.stop(k, 'manual', NAME[other] + ' set by hand'); return; }
        if (c.minutes) {
            if (s.ran >= c.minutes * 60000) { this.stop(k, 'done', c.minutes + ' min over'); return; }
        } else {
            s.past = t !== undefined && (k.kind === 'cool' ? t <= c.limit - BACK : t >= c.limit + BACK) ? s.past + dt : 0;
            if (s.past >= HOLD) { this.stop(k, 'idle', t + ' °C'); return; }
        }
        if (c.level !== s.level && c.level !== s.refused && !this.startNo(k, false)) this.start(k, c.level, 'another level chosen');
    }

    /** To be off, and not confirmed: the screen says so until the car reports it off or somebody sets another level. */
    whileStuck(k, s, n) {
        if (n === 0) this.to(k.key, s.then, 'off at last');
        else if (n && !this.ours(s, n)) this.to(k.key, 'manual', 'level ' + n + ' set by hand');
        else if (s.tries < RETRIES && s.time >= RETRY) { const tries = s.tries + 1; this.stop(k, s.then, 'asked again'); s.tries = tries; }
    }
    stuck() { return this.keys.map((k) => k.key).filter((key) => { const s = this.st[key]; return s.phase === 'stuck' || (s.phase === 'stopping' && s.tries > 0); }); }

    /** The seat's other function is on or about to be: never both. The steering wheel has no other. */
    otherOn(seat, kind) { const o = OTHER[kind]; return !!o && (this.seats.level(seat, o) > 0 || this.busy(seat, o)); }
    busy(seat, kind) {
        const j = this.seats.job(seat, kind);          // (asked for by hand, not confirmed yet)
        return BUSY.indexOf(this.st[seat + '.' + kind].phase) >= 0 || (!!j && j.status === 'sending' && j.level > 0);
    }
    seated(seat) { return seat === 'driver' || this.seats.occupancy(seat) === 'person'; }

    start(k, level, why) {
        const s = this.st[k.key];
        s.held = s.phase === 'on' ? s.level : 0; s.level = level; s.prev = s.refused = s.gap = s.tries = 0;
        this.to(k.key, 'starting', 'level ' + level + ', ' + why);
        this.ask(k, level, 'on');
    }

    stop(k, then, why) {
        const s = this.st[k.key];
        s.then = then; s.tries = 0;
        this.to(k.key, 'stopping', why);
        return this.ask(k, 0, then);
    }

    /** The request; its answer counts only while the same request is still the one waited for. */
    ask(k, level, then) {
        const s = this.st[k.key], phase = s.phase, id = s.asked = (s.asked || 0) + 1;
        s.check = false;
        return this.seats.set(k.seat, k.kind, level, level ? () => this.startNo(k, !s.held) : null).then((r) => {
            if (this.st[k.key] !== s || s.phase !== phase || s.asked !== id) return;
            if (r.ok) {
                // no time left over for the next start in this drive when the temperature, not the time, ended it
                if (then === 'idle' && !this.conf(k.seat, k.kind).minutes) s.ran = 0;
                s.held = s.refused = 0;
                this.to(k.key, then, ''); return;
            }
            const off = this.seats.state !== DRIVE;             // the car switched off meanwhile: nothing failed
            if (phase === 'stopping') { if (off) s.check = true; else this.to(k.key, 'stuck', r.why); return; }
            if (off) { s.prev = s.held || (r.sent ? level : 0); s.held = 0; this.wished[k.key] = this.driveMs; this.to(k.key, 'idle', r.why); return; }
            if (s.held) { if (r.sent || this.allowed()) s.refused = level; s.level = s.held; s.held = 0; this.to(k.key, 'on', 'still at ' + s.level + ', ' + r.why); return; }
            const no = this.startNo(k, true);
            if (no) this.stop(k, 'idle', no); else this.to(k.key, !r.sent && !this.allowed() ? 'idle' : 'failed', r.why);
        });
    }

    /* ---------- kept over a restart of the app ---------- */
    save() {
        this.unsaved = 0;
        if (!this.file) return;
        const st = {};
        this.keys.forEach((k) => { const s = this.st[k.key]; if (s.phase !== 'idle' || s.ran) st[k.key] = { phase: s.phase, ran: Math.round(s.ran), level: s.level, then: s.then, held: s.held, refused: s.refused, tries: s.tries }; });
        try {
            fs.writeFileSync(this.file + '.tmp', JSON.stringify({ at: this.parked ? this.leftAt : this.wall(), driving: this.driving, parked: this.parked, driveMs: Math.round(this.driveMs), wished: this.wished, st, sat: this.sat, ended: this.ended }));
            fs.renameSync(this.file + '.tmp', this.file);
        } catch (e) { this.log.warn('auto: not saved: ' + e); }
    }

    load() {
        let d = null;
        try { d = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { return; }
        if (!d || typeof d !== 'object') return;
        this.ended = d.ended && d.ended.levels ? d.ended : null;
        if (!d.driving || !d.st) return;
        this.keys.forEach((k) => {
            const v = d.st[k.key];
            if (!v || ['idle', 'starting', 'on', 'stopping', 'stuck', 'done', 'manual', 'failed'].indexOf(v.phase) < 0) return;
            Object.assign(this.st[k.key], { phase: v.phase, ran: num(v.ran), level: num(v.level), held: num(v.held), refused: num(v.refused), tries: num(v.tries),
                then: v.then === 'done' || v.then === 'manual' ? v.then : 'idle' });
        });
        Object.keys(SEATS).forEach((seat) => { const p = d.sat && d.sat[seat]; if (p) this.sat[seat] = { in: p.in === true, at: num(p.at), away: 0, child: Math.min(HOLD, num(p.child)) }; });
        this.keys.forEach((k) => { const v = num(d.wished && d.wished[k.key]); if (v) this.wished[k.key] = v; });
        // as after a stop: tick() goes on with it, or ends it when it was too long
        this.driving = this.parked = true; this.leftAt = Number(d.at) || 0; this.driveMs = num(d.driveMs);
        this.booted = { driving: d.parked === false };
    }

    /* ---------- for the screen ---------- */
    text(seat, kind) {
        const c = this.conf(seat, kind), s = this.st[seat + '.' + kind], t = this.seats.tempC(), n = this.seats.level(seat, kind), o = this.seats.occupancy(seat);
        if (this.stuck().indexOf(seat + '.' + kind) >= 0) return 'switching off not confirmed, check the button in the car';
        if (!c.on) return '';
        if (!this.allowed()) return 'Stop all is on';
        if (this.settings.get('automation') === false) return 'switched off in the settings';
        if (this.seats.state !== DRIVE) return 'waits until the car is ready to drive';
        switch (s.phase) {
            case 'starting': return 'switching on';
            case 'stopping': return 'switching off';
            case 'done': return 'done for this drive';
            case 'manual': return 'set by hand, paused for this drive';
            case 'failed': return 'the car did not take it, paused for this drive';
            case 'on': {
                if (!c.minutes) return 'on, off at ' + (kind === 'cool' ? c.limit - BACK : c.limit + BACK) + ' °C';
                return 'off in ' + Math.max(1, Math.ceil((c.minutes * 60000 - s.ran) / 60000)) + ' min';
            }
            default:
        }
        if (n === undefined) return 'the car reports no level here';
        if (t === undefined) return 'no outside temperature';
        if (this.child(seat)) return EMPTY.child;
        if (!this.seated(seat)) return EMPTY[o] || 'the seat sensor is silent';
        if (this.otherOn(seat, kind)) return NAME[OTHER[kind]] + ' is on';
        if (this.lateNo(seat, kind)) return this.lateNo(seat, kind);
        if (this.warmNo(seat, kind)) return this.warmNo(seat, kind);
        if (isPast(kind, t, c.limit)) return 'switching on';
        return 'waits for ' + (kind === 'cool' ? 'above ' : 'below ') + c.limit + ' °C';
    }
}

module.exports = { Auto, DEFAULTS, MINUTES, LATE, COLD_CABIN };
