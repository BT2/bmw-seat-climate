'use strict';
/**
 * occupancy.js - who sits where. Cars differ in which service says it, so all of them are read. A child seat, then a thing
 * on the seat, counts whichever service says it; else the first in ORDER that knows the seat is believed. The seat belts
 * only when no seat sensor knows it, and an open one before a fastened one. A value that is not valid any more, or of a
 * service that is gone, is no value: it is not remembered.
 *
 *   const o = new Occupancy({ note, log, changed, gone });      // gone(interface): the service was there and is not now
 *   o.watches()     [[interface, { field: handler }]] to subscribe to
 *   o.get(seat)     'person', 'child', 'object', 'empty', 'unbelted' (only its belt is known, and it is open), 'none' (no
 *                   sensor), undefined
 *   o.byBelt(seat)  only the belt says so: a child seat held by the belt looks like a person
 */
const CONTACT = 'de.bmw.dass.BeltContactSeatOccupancy';                     // the airbag unit's own message
const CDS2 = 'de.bmw.infotainment.vehicle.CDS2';
const MODEL = 'de.bmw.infrastructure.occupantmodel.SeatInformation';
const ORDER = ['contact', 'cds2', 'model'], BELTS = ['contact', 'cds2'], IFACE = { contact: CONTACT, cds2: CDS2, model: MODEL };
const FIELD = { driver: 'DR', passenger: 'PS', rearLeft: 'RLH', rearRight: 'RRH' }, SEATS = Object.keys(FIELD);
const SENSOR = { 0: 'empty', 1: 'child', 3: 'person', 4: 'none', SITZ_NICHT_BELEGT: 'empty', SITZ_MIT_KINDERSITZ_BELEGT: 'child',
    SITZ_BELEGT: 'person', ERKENNUNGSSYSTEM_NICHT_VORHANDEN: 'none' };
const BELT = { 0: 'unbelted', 1: 'person', SCHALTER_GURTSCHLOSS_NICHT_GESTECKT: 'unbelted', SCHALTER_GURTSCHLOSS_GESTECKT: 'person' };
// "not empty" without saying what is not known
const MODELLED = { 0: 'empty', 1: 'person', 2: 'child', 3: 'child', 4: 'object', 6: 'none', 8: 'child', SEATEMPTY: 'empty', SEATOCCUPIEDPERSON: 'person',
    CHILDSEATOCCUPIEDPERSON: 'child', CHILDSEATOCCUPATIONUNKNOWN: 'child', SEATOCCUPIEDOBJECT: 'object', SEATNOTAVAILABLEWITHINTHEVEHICLE: 'none', CHILDSEATEMPTY: 'child' };
const PLACE = { 1: 'driver', 3: 'passenger', 4: 'rearLeft', 6: 'rearRight', DRIVERSEATROW1: 'driver', PASSENGERSEATROW1: 'passenger',
    DRIVERREARSEATROW2: 'rearLeft', PASSENGERREARSEATROW2: 'rearRight' };

/** The objects in v that have key, however the list is wrapped. */
function entries(v, key, out) {
    out = out || [];
    if (v && typeof v === 'object') { if (key in v) out.push(v); else Object.keys(v).forEach((k) => entries(v[k], key, out)); }
    return out;
}

class Occupancy {
    constructor(o) {
        this.note = o.note; this.log = o.log; this.changed = o.changed; this.gone = o.gone || (() => false);
        this.from = { contact: {}, cds2: {}, model: {} }; this.belt = { contact: {}, cds2: {} }; this.last = {};
    }

    watches() {
        return [
            // (sent all the time with a counter: only what it says of the seats goes to the log)
            [CONTACT, { StatusBeltContactSeatOccupying: (v) => { this.seats('contact', v); this.belts(v, 'contact'); } }],
            [CDS2, { statusSeatOccupancy: (v) => this.seats('cds2', v), statusBeltContacts2: (v) => this.belts(v, 'cds2') }],
            [MODEL, { seatOccupancyStatusForEachSeat: (v) => {
                const raw = {};
                entries(v, 'seatLocation').forEach((e) => { const s = PLACE[e.seatLocation && e.seatLocation.relativeSeatLocation]; if (s) raw[s] = e.seatOccupancy; });
                this.got('model', raw, MODELLED);
            } }],
        ];
    }

    seats(source, v) { this.got(source, this.pick(v, 'statusSeatOccupying'), SENSOR); }
    belts(v, source) { this.got(source, this.pick(v, 'statusBeltBuckleSwitch'), BELT, true); }
    pick(v, name) { const raw = {}; SEATS.forEach((s) => { raw[s] = v ? v[name + FIELD[s]] : undefined; }); return raw; }

    got(source, raw, names, belt) {
        this.note('occupancy ' + (belt ? 'belt ' : '') + source, raw);
        SEATS.forEach((s) => { (belt ? this.belt : this.from)[source][s] = names[raw[s]]; });
        const now = {};
        SEATS.forEach((s) => { now[s] = this.get(s); });
        if (SEATS.every((s) => now[s] === this.last[s])) return;
        this.last = now;
        this.log.info('seats: ' + SEATS.map((s) => s + ' ' + (now[s] || '?') + (this.byBelt(s) ? ' (belt)' : '')).join(', '));
        this.changed();
    }

    said(of, order, seat) { return order.filter((k) => !this.gone(IFACE[k])).map((k) => of[k][seat]).filter((n) => n !== undefined); }
    sensor(seat) {
        const all = this.said(this.from, ORDER, seat).filter((n) => n !== 'none');
        return ['child', 'object'].find((n) => all.indexOf(n) >= 0) || all[0];
    }
    buckle(seat) { const all = this.said(this.belt, BELTS, seat); return all.indexOf('unbelted') >= 0 ? 'unbelted' : all[0]; }
    byBelt(seat) { return this.sensor(seat) === undefined && this.buckle(seat) !== undefined; }
    get(seat) { return this.sensor(seat) || this.buckle(seat) || (this.said(this.from, ORDER, seat).indexOf('none') >= 0 ? 'none' : undefined); }
}

module.exports = { Occupancy, CONTACT, CDS2, MODEL };
