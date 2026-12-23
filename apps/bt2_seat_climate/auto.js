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
 *   a.byHand(seat, kind)                the user set this level on the app's screen
 *   a.text(seat, kind)                  what it is doing, for the screen
 *
 * A drive is the time the car is ready to drive (state 10); a stop shorter than STOP is part of it: what is done stays
 * done, and what the stop cut short goes on with the time it had left. Someone who gets in after the first EARLY of a
 * drive (not the driver) is late: "late" says whether the function still starts by itself for them: never ('off'), always
 * ('on'), or heating only while the cabin is below COLD_CABIN ('cold'). In a drive each function of each seat is:
 *   idle      waiting: starts as soon as the temperature is past the limit, someone sits there (not asked of the
 *             driver's seat), and neither heating nor ventilation of the seat is on
 *   starting  asked for, not confirmed yet       on     running, "ran" counts its time
 *   stopping  asked to switch off, "then" says what follows
 *   done      its time is over                   manual changed by hand          failed   the car did not take it
 * The last three stay until the drive ends, Auto is switched off and on again, or the user asks for more: a limit moved
 * so that it covers more temperatures starts it afresh, a longer time after "done" gives it the rest of that time. The levels are set by seats.js; BMW's
 * own seat automation is not used. The state is kept in a file, so an app restarted in a drive goes on where it was.
 */
const fs = require('fs');
const { SEATS, PARTS } = require('./seats');

const DRIVE = 10;                       // the car's state: ready to drive
const HOLD = 30000;                     // before it goes off: the seat empty, or the temperature back, for this long
const BACK = 2;                         // °C past the limit before a function without a time goes off
const APART = 4;                        // °C between heating's limit and ventilation's
const DIFFERS = 6500;                   // another level for longer than one poll (seats.js): changed by hand
const STOP = 900000;                    // not ready to drive for less than this: still the same drive
const EARLY = 300000;                   // the start of a drive: who gets in now is not late
const COLD_CABIN = 15;                  // °C in the cabin: below it 'cold' heats for someone late too
const TAKE_OVER = 1200000, TAKE_IN = 60000; // the car switches the seats back on itself after a stop: ours again
const DROPPED = 15000;                  // a level gone this soon after a stop: the car dropped it, nobody's hand
const SAVE = 60000, MAX_TICK = 5000;
const DEFAULTS = { heat: { on: false, limit: 0, level: 2, minutes: 10, late: 'off' }, cool: { on: false, limit: 18, level: 2, minutes: 10, late: 'on' },
    wheel: { on: false, limit: 0, level: 1, minutes: 10, late: 'on' } };
const LIMITS = { min: -20, max: 35 };
const MINUTES = [0, 1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50, 60];
const FIELDS = { on: 'Auto', limit: 'Limit', level: 'Level', minutes: 'Minutes', late: 'Late' };
const LATE = { heat: ['off', 'cold', 'on'], cool: ['off', 'on'], wheel: ['on'] };
const OTHER = { heat: 'cool', cool: 'heat' };
const SUFFIX = { heat: 'Heat', cool: 'Cool', wheel: 'Wheel' };
const NAME = { heat: 'heating', cool: 'ventilation' };
const EMPTY = { empty: 'nobody on the seat', unbelted: 'the seat belt is not fastened', child: 'child seat', none: 'no seat sensor' };

const setting = (seat, kind, field) => seat + SUFFIX[kind] + FIELDS[field];
const isPast = (kind, t, limit) => (kind === 'cool' ? t > limit : t < limit);      // cold enough to heat, warm enough to ventilate
const valid = {
    on: (v) => typeof v === 'boolean',
    limit: (v) => Number.isInteger(v) && v >= LIMITS.min && v <= LIMITS.max,
    level: (v, kind) => v === 1 || (kind !== 'wheel' && (v === 2 || v === 3)),
    minutes: (v) => MINUTES.indexOf(v) >= 0,
    late: (v, kind) => LATE[kind].indexOf(v) >= 0,
};
const isRear = (seat) => seat === 'rearLeft' || seat === 'rearRight';
const fresh = () => ({ phase: 'idle', ran: 0, level: 0, then: '', away: 0, differs: 0, past: 0, check: false, prev: 0 });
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
        this.handAt = {};
    }

    reset() {
        this.keys.forEach((k) => { this.st[k.key] = fresh(); });
        this.sat = {};                  // who sits where: { in, at (ms into the drive), away }
        Object.keys(SEATS).forEach((seat) => { this.sat[seat] = { in: false, at: 0, away: 0 }; });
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
        if ((field === 'on' && value) || (field === 'limit' && (kind === 'cool' ? value < was : value > was))) this.again(key, 0);
        if (field === 'minutes' && was && (!value || value > was) && this.st[key].phase === 'done') this.again(key, this.st[key].ran);
    }

    /** Paused or done in this drive, and the user wants it after all: waiting again, ran of its time used up. */
    again(key, ran) {
        const phase = this.st[key].phase;
        if (phase !== 'manual' && phase !== 'done' && phase !== 'failed') return;
        this.st[key] = Object.assign(fresh(), { ran });
        delete this.handAt[key];
        this.log.info('auto: ' + key + ' ' + phase + ' -> idle, asked for again');
        this.save();
    }

    step(seat, kind, field, dir) {
        const v = this.conf(seat, kind)[field];
        this.change(seat, kind, field, field === 'minutes' ? MINUTES[MINUTES.indexOf(v) + dir] : v + dir);
    }

    byHand(seat, kind) { this.handAt[seat + '.' + kind] = this.wall(); this.to(seat + '.' + kind, 'manual', 'set on the screen'); }

    /** Switched on, and the seat (or its ventilation) not left out in the settings. */
    active(seat, kind) {
        if (isRear(seat) && (!this.settings.get('rearSeats') || (kind === 'cool' && !this.settings.get('rearCool')))) return false;
        return this.conf(seat, kind).on;
    }

    /* ---------- the drive ---------- */
    /** Once a second. */
    tick() {
        const now = this.clock(), dt = this.last === null ? 0 : Math.min(MAX_TICK, Math.max(0, now - this.last));
        this.last = now;
        const state = this.seats.state;
        if (state === undefined) return;
        if (state !== DRIVE) {
            if (this.driving && !this.parked) { this.parked = true; this.leftAt = this.wall(); this.save(); }
            if (this.driving && !this.shortStop()) this.endDrive();
            return;
        }
        if (this.driving && this.parked) { if (this.shortStop()) this.resume(); else this.endDrive(); }
        if (!this.driving) this.beginDrive();
        this.driveMs += dt; this.sinceMs += dt;
        Object.keys(SEATS).forEach((seat) => this.sits(seat, dt));
        if (this.allowed()) this.keys.forEach((k) => this.one(k, dt));
        this.unsaved += dt;
        if (this.unsaved >= SAVE) this.save();
    }

    shortStop() { const ago = this.wall() - this.leftAt; return ago >= 0 && ago < STOP; }

    beginDrive() {
        const st = Object.assign({}, this.st);
        this.reset(); this.driving = true; this.parked = false; this.driveMs = this.sinceMs = 0;
        // set by hand just before driving off: that counts for this drive; long ago in the parked car: not
        this.keys.forEach((k) => { const ago = this.wall() - this.handAt[k.key]; if (ago >= 0 && ago < STOP) this.st[k.key] = st[k.key]; });
        const e = this.ended, ago = e ? this.wall() - e.at : -1;
        if (e && ago >= 0 && ago < TAKE_OVER) this.keys.forEach((k) => { this.st[k.key].prev = e.levels[k.key] || 0; });
        this.ended = null;
        this.log.info('auto: a drive begins'); this.save();
    }

    /** Ready to drive again after a short stop (or the app is back): what was on goes on with the time it had left. */
    resume() {
        this.parked = false; this.sinceMs = 0;
        this.log.info('auto: the drive goes on');
        this.keys.forEach((k) => {
            const s = this.st[k.key], was = s.phase;
            if (was === 'on' || was === 'starting') { this.to(k.key, 'idle', 'after a stop'); s.prev = s.level; }
            if (was === 'stopping') s.check = true;
        });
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
        if (o === 'person') { if (!p.in) { p.in = true; p.at = this.driveMs; } p.away = 0; } else if (p.in && (p.away += dt) >= HOLD) p.in = false;
    }

    /** '', or why this function does not start by itself for someone who got in later. */
    lateNo(seat, kind) {
        const p = this.sat[seat], late = this.conf(seat, kind).late, cabin = this.seats.cabinC();
        if (seat === 'driver' || !p.in || p.at <= EARLY || late === 'on') return '';
        if (late === 'off') return 'got in later, Late entry is off';
        return cabin === undefined ? 'got in later, no cabin temperature' : cabin < COLD_CABIN ? '' : 'got in later, the cabin is warm';
    }

    to(key, phase, why) {
        const s = this.st[key];
        if (s.phase === phase) return;
        this.log.info('auto: ' + key + ' ' + s.phase + ' -> ' + phase + (why ? ', ' + why : ''));
        s.phase = phase; s.away = s.differs = s.past = 0; s.check = false;
        this.save();
    }

    /* ---------- one function of one seat ---------- */
    one(k, dt) {
        const s = this.st[k.key], c = this.conf(k.seat, k.kind), n = this.seats.level(k.seat, k.kind), active = this.active(k.seat, k.kind);
        // a stop of the car or a restart of the app came between while it was switching off: the seat says how it went
        if (s.check) {
            if (n === undefined) return;
            s.check = false;
            if (n) this.stop(k, s.then, 'still on after a stop'); else this.to(k.key, s.then, 'off after a stop');
        }
        if (s.phase === 'on') this.whileOn(k, s, c, n, active, dt);
        else if (s.phase === 'idle' && active) this.whileIdle(k, s, c, n);
    }

    whileIdle(k, s, c, n) {
        if (n) {
            // on, but not by us in this drive: the car's own memory of what we had on before a short stop, or the user
            if (s.prev === n && this.sinceMs <= TAKE_IN) { s.level = n; this.to(k.key, 'on', 'the car went on with it'); } else this.to(k.key, 'manual', 'already on');
            return;
        }
        const t = this.seats.tempC(), wanted = t !== undefined && isPast(k.kind, t, c.limit);
        const free = n === 0 && !this.otherOn(k.seat, k.kind);
        if (!wanted || !free || !this.seated(k.seat) || this.lateNo(k.seat, k.kind)) return;
        if (c.minutes && s.ran >= c.minutes * 60000) this.to(k.key, 'done', 'no time left'); else this.start(k, c.level, t + ' °C');
    }

    whileOn(k, s, c, n, active, dt) {
        if (n !== undefined && n !== s.level) {
            if ((s.differs += dt) < DIFFERS) return;
            if (n === 0 && s.prev && this.sinceMs <= DROPPED) this.to(k.key, 'idle', 'the car dropped it at the stop');
            else this.to(k.key, 'manual', 'level ' + n + ' set by hand');
            return;
        }
        s.differs = 0;
        s.ran += dt;
        if (!active) { this.stop(k, 'idle', 'Auto switched off'); return; }
        const o = this.seats.occupancy(k.seat);
        s.away = k.seat !== 'driver' && o !== undefined && o !== 'person' ? s.away + dt : 0;
        if (s.away >= HOLD) { this.stop(k, 'idle', EMPTY[o]); return; }
        if (c.minutes) {
            if (s.ran >= c.minutes * 60000) { this.stop(k, 'done', c.minutes + ' min over'); return; }
        } else {
            const t = this.seats.tempC();
            s.past = t !== undefined && (k.kind === 'cool' ? t <= c.limit - BACK : t >= c.limit + BACK) ? s.past + dt : 0;
            if (s.past >= HOLD) { this.stop(k, 'idle', t + ' °C'); return; }
        }
        if (c.level !== s.level) this.start(k, c.level, 'another level chosen');
    }

    /** The seat's other function is on or about to be: never both. The steering wheel has no other. */
    otherOn(seat, kind) { const o = OTHER[kind]; return !!o && (this.seats.level(seat, o) > 0 || this.busy(seat, o)); }
    busy(seat, kind) { const p = this.st[seat + '.' + kind].phase; return p === 'starting' || p === 'on' || p === 'stopping'; }
    seated(seat) { return seat === 'driver' || this.seats.occupancy(seat) === 'person'; }

    start(k, level, why) {
        this.st[k.key].level = level;
        this.to(k.key, 'starting', 'level ' + level + ', ' + why);
        this.ask(k, level, 'on');
    }

    stop(k, then, why) {
        this.st[k.key].then = then;
        this.to(k.key, 'stopping', why);
        this.ask(k, 0, then);
    }

    /** The request; its answer counts only while the same request is still the one waited for. */
    ask(k, level, then) {
        const s = this.st[k.key], phase = s.phase, id = s.asked = (s.asked || 0) + 1;
        s.check = false;
        this.seats.set(k.seat, k.kind, level).then((r) => {
            if (this.st[k.key] !== s || s.phase !== phase || s.asked !== id) return;
            // no time left over for the next start in this drive when the temperature, not the time, ended it
            if (r.ok && then === 'idle' && !this.conf(k.seat, k.kind).minutes) s.ran = 0;
            // the car switched off meanwhile: nothing failed, the seats are off with it
            const off = !r.ok && this.seats.state !== DRIVE;
            this.to(k.key, r.ok ? then : off ? (phase === 'starting' ? 'idle' : then) : 'failed', r.ok ? '' : r.why);
        });
    }

    /* ---------- kept over a restart of the app ---------- */
    save() {
        this.unsaved = 0;
        if (!this.file) return;
        const st = {};
        this.keys.forEach((k) => { const s = this.st[k.key]; if (s.phase !== 'idle' || s.ran) st[k.key] = { phase: s.phase, ran: Math.round(s.ran), level: s.level, then: s.then }; });
        try {
            fs.writeFileSync(this.file + '.tmp', JSON.stringify({ at: this.parked ? this.leftAt : this.wall(), driving: this.driving, driveMs: Math.round(this.driveMs), st, sat: this.sat, ended: this.ended }));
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
            if (!v || ['idle', 'starting', 'on', 'stopping', 'done', 'manual', 'failed'].indexOf(v.phase) < 0) return;
            Object.assign(this.st[k.key], { phase: v.phase, ran: Number(v.ran) || 0, level: Number(v.level) || 0,
                then: v.then === 'done' ? 'done' : 'idle' });
        });
        Object.keys(SEATS).forEach((seat) => { const p = d.sat && d.sat[seat]; if (p) this.sat[seat] = { in: p.in === true, at: Number(p.at) || 0, away: 0 }; });
        // as after a stop: tick() goes on with it, or ends it when it was too long
        this.driving = this.parked = true; this.leftAt = Number(d.at) || 0; this.driveMs = Number(d.driveMs) || 0;
    }

    /* ---------- for the screen ---------- */
    text(seat, kind) {
        const c = this.conf(seat, kind), s = this.st[seat + '.' + kind], t = this.seats.tempC(), n = this.seats.level(seat, kind), o = this.seats.occupancy(seat);
        if (!c.on) return '';
        if (!this.allowed()) return 'Stop all is on';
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
        if (!this.seated(seat)) return EMPTY[o] || 'the seat sensor is silent';
        if (this.otherOn(seat, kind)) return NAME[OTHER[kind]] + ' is on';
        if (this.lateNo(seat, kind)) return this.lateNo(seat, kind);
        if (isPast(kind, t, c.limit)) return 'switching on';
        return 'waits for ' + (kind === 'cool' ? 'above ' : 'below ') + c.limit + ' °C';
    }
}

module.exports = { Auto, DEFAULTS, MINUTES, LATE, COLD_CABIN };
