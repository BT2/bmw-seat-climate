'use strict';
/** pages.js - Seat Climate's pages: one a seat, the rear ones only with the setting "Rear seats" on. */
const NAMES = { driver: 'Driver', passenger: 'Passenger', rearLeft: 'Rear left', rearRight: 'Rear right' };
const pages = (rear) => (rear ? ['driver', 'passenger', 'rearLeft', 'rearRight'] : ['driver', 'passenger']);
/** The page of seat id in list, the driver's when it is not there. */
const pageFor = (list, id) => Math.max(0, list.indexOf(id));
const isRear = (id) => id === 'rearLeft' || id === 'rearRight';

module.exports = { NAMES, pages, pageFor, isRear };
