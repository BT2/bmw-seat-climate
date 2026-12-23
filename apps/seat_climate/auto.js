'use strict';
/**
 * auto.js - Seat Climate's own automation: heating below, ventilation above an outside temperature, per seat.
 *
 *   const a = new Auto({ seats, settings, file, log, allowed }); a.load(); setInterval(() => a.tick(), 1000);
 *   a.conf(seat, kind)                  { on, limit (°C), level 1..3, minutes (0: no limit) }
 *   a.change(seat, kind, field, value)  a choice of the user's, saved with the app's settings
 *   a.step(seat, kind, field, dir)      the same, one step up (1) or down (-1)
 *   a.byHand(seat, kind)                the user set this level on the app's screen
 *   a.text(seat, kind)                  what it is doing, for the screen
 *
 * A drive is the time the car is ready to drive (state 10). In a drive each function of each seat is:
 *   idle      waiting: starts once the temperature is past the limit for HOLD, someone sits there (not asked of the
 *             driver's seat), and neither heating nor ventilation of the seat is on
 *   starting  asked for, not confirmed yet       on     running, "ran" counts its time
 *   stopping  asked to switch off, "then" says what follows
 *   done      its time is over                   manual changed by hand          failed   the car did not take it
 * The last three stay until the drive ends, or Auto is switched off and on again. The levels are set by seats.js; BMW's
 * own seat automation is not used. The state is kept in a file, so an app restarted in a drive goes on where it was.
 */
const fs = require('fs');
const { SEATS, KINDS } = require('./seats');

const DRIVE = 10;                       // the car's state: ready to drive
const HOLD = 30000;                     // the temperature past the limit, or the seat empty, this long before it counts
const BACK = 2;                         // °C past the limit before a function without a time goes off
const APART = 4;                        // °C between heating's limit and ventilation's
const DIFFERS = 6500;                   // another level for longer than one poll (seats.js): changed by hand
const DRIVE_OVER = 10000;               // not ready to drive for this long: the drive is over
const SAME_DRIVE = 600000;              // the app back after less than this: still the same drive
const TAKE_OVER = 1200000, TAKE_IN = 60000; // the car switches the seats back on after a short stop: ours again
const SAVE = 60000, MAX_TICK = 5000;
const DEFAULTS = { heat: { on: false, limit: 0, level: 2, minutes: 10 }, cool: { on: false, limit: 18, level: 2, minutes: 10 } };
const LIMITS = { min: -20, max: 35 };
const MINUTES = [0, 1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50, 60];
const FIELDS = { on: 'Auto', limit: 'Limit', level: 'Level', minutes: 'Minutes' };
const OTHER = { heat: 'cool', cool: 'heat' };
const NAME = { heat: 'heating', cool: 'ventilation' };
const EMPTY = { empty: 'nobody on the seat', child: 'child seat', none: 'no seat sensor' };

const setting = (seat, kind, field) => seat + (kind === 'heat' ? 'Heat' : 'Cool') + FIELDS[field];
const valid = {
    on: (v) => typeof v === 'boolean',
    limit: (v) => Number.isInteger(v) && v >= LIMITS.min && v <= LIMITS.max,
    level: (v) => v === 1 || v === 2 || v === 3,
    minutes: (v) => MINUTES.indexOf(v) >= 0,
};
const isRear = (seat) => seat === 'rearLeft' || seat === 'rearRight';
const fresh = () => ({ phase: 'idle', ran: 0, level: 0, then: '', held: 0, away: 0, differs: 0, past: 0, check: false, prev: 0 });
// seconds of a process clock: the head unit's own clock can jump
const steady = () => { const h = process.hrtime(); return h[0] * 1000 + h[1] / 1e6; };

class Auto {
    constructor(o) {
        this.seats = o.seats; this.settings = o.settings; this.file = o.file; this.log = o.log;
        this.allowed = o.allowed || (() => true);          // false: Stop all is on
        this.clock = o.clock || steady; this.wall = o.wall || Date.now;
        this.keys = []; this.st = {};
        Object.keys(SEATS).forEach((seat) => Object.keys(KINDS).forEach((kind) => this.keys.push({ seat, kind, key: seat + '.' + kind })));
        this.reset();
        this.driving = false; this.driveMs = 0; this.gone = 0; this.unsaved = 0; this.last = null; this.ended = null;
        this.handAt = {};
    }

    reset() { this.keys.forEach((k) => { this.st[k.key] = fresh(); }); }

    /* ---------- the user's choices ---------- */
    conf(seat, kind) {
        const c = {};
        Object.keys(FIELDS).forEach((f) => { const v = this.settings.get(setting(seat, kind, f)); c[f] = valid[f](v) ? v : DEFAULTS[kind][f]; });
        return c;
    }

    change(seat, kind, field, value) {
        if (!valid[field](value)) return;
        if (field === 'limit') {
            const o = this.conf(seat, OTHER[kind]).limit;
            value = kind === 'heat' ? Math.min(value, o - APART) : Math.max(value, o + APART);
            if (!valid.limit(value)) return;
        }
        const s = this.st[seat + '.' + kind];
        if (field === 'on' && value && (s.phase === 'manual' || s.phase === 'done' || s.phase === 'failed')) this.st[seat + '.' + kind] = fresh();
        this.settings.set(setting(seat, kind, field), value, 'user');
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
            if (this.driving && (this.gone += dt) >= DRIVE_OVER) this.endDrive();
            return;
        }
        this.gone = 0;
        if (!this.driving) this.beginDrive();
        this.driveMs += dt;
        if (this.allowed()) this.keys.forEach((k) => this.one(k, dt));
        this.unsaved += dt;
        if (this.unsaved >= SAVE) this.save();
    }

    beginDrive() {
        this.driving = true; this.driveMs = 0;
        // set by hand just before driving off: that counts for this drive; long ago in the parked car: not
        this.keys.forEach((k) => { const ago = this.wall() - this.handAt[k.key]; if (!(ago >= 0 && ago < SAME_DRIVE)) this.st[k.key] = fresh(); });
        const e = this.ended, ago = e ? this.wall() - e.at : -1;
        if (e && ago >= 0 && ago < TAKE_OVER) this.keys.forEach((k) => { this.st[k.key].prev = e.levels[k.key] || 0; });
        this.ended = null;
        this.log.info('auto: a drive begins'); this.save();
    }

    endDrive() {
        this.ended = this.running(this.wall());
        this.driving = false; this.gone = 0; this.reset();
        this.log.info('auto: the drive is over'); this.save();
    }

    running(at) {
        const levels = {};
        this.keys.forEach((k) => { const s = this.st[k.key]; if (s.phase === 'on' || s.phase === 'starting') levels[k.key] = s.level; });
        return { at, levels };
    }

    to(key, phase, why) {
        const s = this.st[key];
        if (s.phase === phase) return;
        this.log.info('auto: ' + key + ' ' + s.phase + ' -> ' + phase + (why ? ', ' + why : ''));
        s.phase = phase; s.held = s.away = s.differs = s.past = 0; s.check = false;
        this.save();
    }

    /* ---------- one function of one seat ---------- */
    one(k, dt) {
        const s = this.st[k.key], c = this.conf(k.seat, k.kind), n = this.seats.level(k.seat, k.kind), active = this.active(k.seat, k.kind);
        // the app was restarted while a request was out: the seat says how it went
        if (s.check) {
            if (n === undefined) return;
            if (s.phase === 'starting') this.to(k.key, n === s.level ? 'on' : 'idle', 'after a restart');
            else if (s.phase === 'stopping') { if (n) this.stop(k, s.then, 'after a restart'); else this.to(k.key, s.then, 'after a restart'); }
            s.check = false;
        }
        if (s.phase === 'on') this.whileOn(k, s, c, n, active, dt);
        else if (s.phase === 'idle' && active) this.whileIdle(k, s, c, n, dt);
    }

    whileIdle(k, s, c, n, dt) {
        if (n) {
            // on, but not by us in this drive: the car's own memory of what we had on before a short stop, or the user
            if (s.prev === n && this.driveMs <= TAKE_IN) { s.level = n; s.ran = 0; this.to(k.key, 'on', 'the car went on with it'); } else this.to(k.key, 'manual', 'already on');
            return;
        }
        const t = this.seats.tempC(), wanted = t !== undefined && (k.kind === 'heat' ? t < c.limit : t > c.limit);
        const free = n === 0 && !this.seats.level(k.seat, OTHER[k.kind]) && !this.busy(k.seat, OTHER[k.kind]);
        if (!wanted || !free || !this.seated(k.seat)) { s.held = 0; return; }
        s.held += dt;
        if (s.held >= HOLD) this.start(k, c.level, t + ' °C');
    }

    whileOn(k, s, c, n, active, dt) {
        if (n !== undefined && n !== s.level) {
            if ((s.differs += dt) >= DIFFERS) this.to(k.key, 'manual', 'level ' + n + ' set by hand');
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
            s.past = t !== undefined && (k.kind === 'heat' ? t >= c.limit + BACK : t <= c.limit - BACK) ? s.past + dt : 0;
            if (s.past >= HOLD) { this.stop(k, 'idle', t + ' °C'); return; }
        }
        if (c.level !== s.level) this.start(k, c.level, 'another level chosen');
    }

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
            this.to(k.key, r.ok ? then : 'failed', r.ok ? '' : r.why);
        });
    }

    /* ---------- kept over a restart of the app ---------- */
    save() {
        this.unsaved = 0;
        if (!this.file) return;
        const st = {};
        this.keys.forEach((k) => { const s = this.st[k.key]; if (s.phase !== 'idle' || s.ran) st[k.key] = { phase: s.phase, ran: Math.round(s.ran), level: s.level, then: s.then }; });
        try {
            fs.writeFileSync(this.file + '.tmp', JSON.stringify({ at: this.wall(), driving: this.driving, st, ended: this.ended }));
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
                then: v.then === 'done' ? 'done' : 'idle', check: v.phase === 'starting' || v.phase === 'stopping' });
        });
        const ago = this.wall() - d.at;
        if (ago >= 0 && ago < SAME_DRIVE) { this.driving = true; this.driveMs = TAKE_IN + 1; this.log.info('auto: the drive goes on after a restart'); } else { this.ended = this.running(d.at); this.reset(); }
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
                if (!c.minutes) return 'on, off at ' + (kind === 'heat' ? c.limit + BACK : c.limit - BACK) + ' °C';
                return 'off in ' + Math.max(1, Math.ceil((c.minutes * 60000 - s.ran) / 60000)) + ' min';
            }
            default:
        }
        if (n === undefined) return 'the car reports no level here';
        if (t === undefined) return 'no outside temperature';
        if (!this.seated(seat)) return EMPTY[o] || 'the seat sensor is silent';
        if (this.seats.level(seat, OTHER[kind]) || this.busy(seat, OTHER[kind])) return NAME[OTHER[kind]] + ' is on';
        if (kind === 'heat' ? t < c.limit : t > c.limit) return 'starts in ' + Math.max(1, Math.ceil((HOLD - s.held) / 1000)) + ' s';
        return 'waits for ' + (kind === 'heat' ? 'below ' : 'above ') + c.limit + ' °C';
    }
}

module.exports = { Auto, DEFAULTS, MINUTES };
