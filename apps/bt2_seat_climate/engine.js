'use strict';
/**
 * engine.js - what Seat Climate does with or without its screen: the seats watched (seats.js), the automation (auto.js).
 *
 *   const e = engine(bg);    // begins at once with the setting "Autostart" on, else it waits for:
 *   e.begin();               // the app is on the screen: from here on it runs until the car stops the app
 *
 * The head unit starts the app by itself either way (app.json "autostart" is fixed when the app is installed); with the
 * setting off this start reads nothing of the seats and sends nothing (the kit may still read the car's clock).
 * Stop all: nothing is sent any more, also what already waits in the kit's queue; reading goes on.
 */
const path = require('path');
const { Seats } = require('./seats');
const { Auto } = require('./auto');

function engine(bg) {
    const { settings, signals, log } = bg, every = bg.every || setInterval;
    let stopped = false, running = false;
    const allowed = () => !stopped;
    if (bg.onPanic) bg.onPanic((on) => { stopped = !!on; });
    const seats = new Seats({ signals, log, allowed });
    const auto = new Auto({ seats, settings, log, allowed, file: path.join(bg.dataDir, 'auto.json') });
    const begin = () => {
        if (running) return;
        running = true;
        auto.load();
        seats.start().catch((e) => log.error('seats: ' + ((e && e.stack) || e)));
        every(() => { try { auto.tick(); } catch (e) { log.error('auto: ' + ((e && e.stack) || e)); } }, 1000);
    };
    if (settings.get('autostart') === false) log.info('Autostart is off: nothing runs until the app is opened'); else begin();
    return { seats, auto, allowed, begin };
}

module.exports = { engine };
