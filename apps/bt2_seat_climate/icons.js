'use strict';
/**
 * icons.js - the icons beside the titles, drawn with lines and circles (no pictures): a seat with warm air, a seat with a
 * fan, a steering wheel. icon(cv, kind, x, y, s, c, accent): the top left corner, the size, the colour, the colour of the
 * air (of the wheel: its hub and spokes).
 */
function wave(cv, x, y, h, w, c) {
    const p = [];
    for (let i = 0; i <= 8; i++) p.push([x + Math.sin((i / 8) * Math.PI * 2) * w, y + (h * i) / 8]);
    cv.polyline(p, w * 1.3, c);
}

function seat(cv, x, y, u, c) {
    cv.circle(x + 5 * u, y + 4 * u, 3.4 * u, c);                                         // headrest
    cv.polyline([[x + 6 * u, y + 11 * u], [x + 10 * u, y + 26 * u], [x + 26 * u, y + 26 * u]], 5 * u, c);    // back, cushion
    [[6, 11], [10, 26], [26, 26]].forEach((p) => cv.circle(x + p[0] * u, y + p[1] * u, 2.5 * u, c));
}

function icon(cv, kind, x, y, s, c, accent) {
    const u = s / 32;
    if (kind === 'wheel') {
        const cx = x + s / 2, cy = y + s / 2;
        cv.arc(cx, cy, 11.6 * u, 15 * u, 0, 360, c);
        [[-12, 0], [12, 0], [0, 12]].forEach((p) => cv.line(cx, cy, cx + p[0] * u, cy + p[1] * u, 3.4 * u, accent));
        cv.circle(cx, cy, 4.6 * u, accent);
        return;
    }
    seat(cv, x, y, u, c);
    if (kind === 'heat') { [15, 21, 27].forEach((k) => wave(cv, x + k * u, y + 5 * u, 14 * u, 1.7 * u, accent)); return; }
    const cx = x + 22 * u, cy = y + 11 * u;                                              // a fan of three blades
    [-90, 30, 150].forEach((a) => {
        const r = (a * Math.PI) / 180, at = (d, turn) => [cx + Math.cos(r + turn) * d * u, cy + Math.sin(r + turn) * d * u];
        cv.quad([[cx, cy], at(9, -0.15), at(9, 0.3), at(8, 0.75)], accent);
        const tip = at(7, 0.3); cv.circle(tip[0], tip[1], 2.6 * u, accent);
    });
    cv.circle(cx, cy, 2.2 * u, c);
}

module.exports = { icon };
