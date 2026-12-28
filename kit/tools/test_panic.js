'use strict';
// Stop all (kit/runtime/panic.js, mgu.js onPanic): one app presses it, every other app sees it within 200 ms; the
// newest press of any app wins; mgu.js hands it to the app (at once if it is on already).
// No SDK or car needed:
//   node kit/tools/test_panic.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.MGU_PANIC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'panic-'));
process.env.MGU_SAFE_OK_MS = '30';
const ROOT = path.join(__dirname, '..', '..'), KIT = path.join(ROOT, 'kit', 'runtime');
const { Panic, POLL_MS } = require(path.join(KIT, 'panic'));
const { harness } = require('./kit_harness');

let n = 0;
const ok = (c, m) => { assert(c, m); n++; console.log('ok   ' + m); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ticks = async (k) => { for (let i = 0; i < (k || 20); i++) await new Promise((r) => setImmediate(r)); };

(async () => {
    /* ---------- the flag between apps ---------- */
    {
        const a = new Panic('blackbox'), b = new Panic('ambient_config');
        const heard = [];
        b.watch((on, by) => heard.push([on, by]));
        ok(!a.on && !b.on, 'off at first');
        a.set(true);
        await wait(POLL_MS + 80);
        ok(b.on && b.by === 'blackbox' && heard.length === 1 && heard[0][0] === true, 'one app presses Stop all, the other sees it within 200 ms');
        b.set(false);
        a.poll();
        ok(!a.on && a.by === 'ambient_config', 'the newest press of any app wins: resumed from the other one');
        a.set(true);
        const late = [];
        new Panic('service').watch((on) => late.push(on));
        ok(late[0] === true, 'an app that starts while it is on hears it at once');
        a.set(false);
        ok(fs.readdirSync(process.env.MGU_PANIC_DIR).filter((f) => /^mgu-panic-/.test(f)).length === 2, 'each app writes only its own file');
        a.close(); b.close();
    }

    /* ---------- mgu.js: bg.onPanic ---------- */
    {
        const h = harness({ id: 'writer', settings: [] });
        const calls = [];
        await h.start({ background(bg) { bg.onPanic((on, by) => calls.push([on, by])); return {}; } });
        new Panic('other').set(true);
        await wait(POLL_MS + 80);
        ok(calls.length === 1 && calls[0][0] === true && calls[0][1] === 'other', 'the kit hands Stop all from another app to the app\'s onPanic');
        new Panic('other').set(false);
        await wait(POLL_MS + 80);
        ok(calls.length === 2 && calls[1][0] === false, 'and the resume');
        new Panic('other').set(true);
        const h2 = harness({ id: 'late', settings: [] });
        const c2 = [];
        await h2.start({ background(bg) { bg.onPanic((on) => c2.push(on)); return {}; } });
        ok(c2[0] === true, 'an app started while it is on is told at registration');
        new Panic('other').set(false);
        await wait(POLL_MS + 80);
    }

    console.log('panic: ' + n + ' checks pass');
    process.exit(0);
})().catch((e) => { console.log('FAIL ' + (e && e.stack || e)); process.exit(1); });
