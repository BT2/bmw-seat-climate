'use strict';
/**
 * reset.js - "Reset all" at the bottom of the app's settings: pressed twice within ASK, every setting of the app goes
 * back to its default. Auto is off then for every seat, so auto.js switches off what it had on. The settings as they
 * were stay in the kit's Settings history.
 */
const RED = '#e5332a', ASK = 5000;

function resetRow(settings, now) {
    const clock = now || Date.now, within = (t) => { const ago = clock() - t; return ago >= 0 && ago < ASK; };
    let asked = -Infinity, done = -Infinity;
    return {
        label: 'Reset all', color: RED,
        value: () => (within(asked) ? 'Press again to reset every seat and setting' : within(done) ? 'Done: everything is back to the defaults' : 'Every seat and setting back to the defaults'),
        open: () => {
            if (!within(asked)) { asked = clock(); return null; }
            asked = -Infinity; done = clock();
            settings.resetDefaults('reset');
            return null;
        },
    };
}

module.exports = { resetRow };
