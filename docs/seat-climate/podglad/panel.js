'use strict';
// Podglad Seat Climate na PC: http://localhost:8078 pokazuje aplikacje (emulator z zestawu, port 8077) i pod nia panel udawanego
// auta: temperatury, zaplon, kto siedzi i czy ma zapiety pas. Panel zapisuje preview/udawane-auto.json, czyta go auto-na-niby.js.
// Uruchamia to podglad.cmd; tylko na tym komputerze (127.0.0.1).
const http = require('http'), fs = require('fs'), path = require('path'), { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..', '..', '..'), FILE = path.join(ROOT, 'preview', 'udawane-auto.json'), PORT = 8078, EMU = 8077;
const START = { ignition: true, obeys: true, outside: 5, cabin: 12, driver: 'belted', passenger: 'unbelted', rearLeft: 'unbelted', rearRight: 'unbelted' };
const SITS = ['unbelted', 'belted', 'empty', 'person', 'child', 'silent'], SEATS = ['driver', 'passenger', 'rearLeft', 'rearRight'];

let car = Object.assign({}, START);
const save = () => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE + '.tmp', JSON.stringify(car, null, 1)); fs.renameSync(FILE + '.tmp', FILE); };
/** Only known fields, with values the car could have. */
function change(o) {
    ['ignition', 'obeys'].forEach((k) => { if (typeof o[k] === 'boolean') car[k] = o[k]; });
    [['outside', -40, 50], ['cabin', 6, 31]].forEach((q) => { if (typeof o[q[0]] === 'number' && isFinite(o[q[0]])) car[q[0]] = Math.max(q[1], Math.min(q[2], o[q[0]])); });
    SEATS.forEach((s) => { if (SITS.indexOf(o[s]) >= 0) car[s] = o[s]; });
    save();
}

const PAGE = `<!doctype html><html lang="pl"><meta charset="utf-8"><title>Seat Climate - podgląd</title>
<style>
body{margin:0;background:#15171b;color:#e8eaee;font:15px system-ui,sans-serif;display:flex;flex-direction:column;height:100vh}
iframe{flex:1;border:0;min-height:300px}
#car{display:flex;flex-wrap:wrap;gap:10px 26px;padding:12px 18px;background:#20242b;border-top:2px solid #3a414d;align-items:end}
label,fieldset{display:flex;flex-direction:column;gap:5px;border:0;margin:0;padding:0;color:#aeb6c4;font-size:13px}
.row{display:flex;gap:6px;align-items:center}
button,select{background:#343b47;color:#fff;border:1px solid #566173;border-radius:6px;padding:8px 12px;font-size:15px;cursor:pointer}
button:hover,select:hover{background:#434c5b} button:focus-visible,select:focus-visible{outline:2px solid #7ab4ff}
b{min-width:70px;text-align:center;font-size:17px;color:#fff} .on{background:#1f7a46;border-color:#2fa566}
</style>
<iframe id="app" title="Aplikacja"></iframe>
<div id="car">
<fieldset><span>Zapłon</span><button id="ignition"></button></fieldset>
<fieldset><span>Na zewnątrz</span><span class="row"><button data-k="outside" data-d="-1">−</button><b id="outside"></b><button data-k="outside" data-d="1">+</button></span></fieldset>
<fieldset><span>W kabinie</span><span class="row"><button data-k="cabin" data-d="-1">−</button><b id="cabin"></b><button data-k="cabin" data-d="1">+</button></span></fieldset>
${[['driver', 'Kierowca'], ['passenger', 'Pasażer'], ['rearLeft', 'Tył lewy'], ['rearRight', 'Tył prawy']].map((q) => `<fieldset><span>${q[1]}</span><span class="row"><button data-s="${q[0]}" data-v="belted">Pas zapięty</button><button data-s="${q[0]}" data-v="unbelted">Pas odpięty</button><select id="${q[0]}" aria-label="${q[1]}: czujnik"></select></span></fieldset>`).join('\n')}
<fieldset><span>Fotele i kierownica</span><button id="obeys"></button></fieldset>
<fieldset><span>&nbsp;</span><button id="reset">Auto od nowa</button></fieldset>
</div>
<script>
const NAMES={'':'Czujnik: brak',empty:'Czujnik: pusty',person:'Czujnik: osoba',child:'Czujnik: fotelik',silent:'Brak danych (--)'};
const SEATS=['driver','passenger','rearLeft','rearRight'],$=(i)=>document.getElementById(i);let car={};
SEATS.forEach(s=>{for(const k in NAMES)$(s).add(new Option(NAMES[k],k));$(s).onchange=()=>send({[s]:$(s).value||'unbelted'})});
document.querySelectorAll('[data-s]').forEach(b=>b.onclick=()=>send({[b.dataset.s]:b.dataset.v}));
function show(){$('outside').textContent=car.outside+' °C';$('cabin').textContent=car.cabin+' °C';SEATS.forEach(s=>{$(s).value=NAMES[car[s]]?car[s]:''});
 document.querySelectorAll('[data-s]').forEach(b=>{b.className=car[b.dataset.s]===b.dataset.v?'on':''});
 $('ignition').textContent=car.ignition?'Włączony':'Wyłączony';$('ignition').className=car.ignition?'on':'';$('obeys').textContent=car.obeys?'Słuchają aplikacji':'Nie reagują';$('obeys').className=car.obeys?'on':''}
async function send(o){car=await(await fetch('/car',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(o)})).json();show()}
document.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>send({[b.dataset.k]:car[b.dataset.k]+Number(b.dataset.d)}));
$('ignition').onclick=()=>send({ignition:!car.ignition});$('obeys').onclick=()=>send({obeys:!car.obeys});$('reset').onclick=()=>send(${JSON.stringify(START)});
send({});$('app').src='http://localhost:${EMU}/';
</script></html>`;

const HOSTS = ['localhost:' + PORT, '127.0.0.1:' + PORT];
const server = http.createServer((req, res) => {
    // this computer's own page only
    if (HOSTS.indexOf(String(req.headers.host)) < 0 || (req.headers.origin && !HOSTS.some((h) => req.headers.origin === 'http://' + h))) { res.writeHead(403); res.end(); return; }
    if (req.method === 'POST' && req.url === '/car') {
        let body = '';
        req.on('data', (d) => { body += d; if (body.length > 2000) req.destroy(); });
        req.on('end', () => { try { change(JSON.parse(body) || {}); } catch (e) { res.writeHead(400); res.end(); return; } res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(car)); });
        return;
    }
    if (req.url !== '/') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE);
});

save();
let emu = null;
const end = (code) => { if (emu) emu.kill(); process.exit(code || 0); };
server.on('error', (e) => { console.log(e.code === 'EADDRINUSE' ? 'Podglad juz dziala: http://localhost:' + PORT : String(e)); end(1); });
server.listen(PORT, '127.0.0.1', () => {
    const preload = path.join(__dirname, 'auto-na-niby.js').replace(/\\/g, '/');
    emu = spawn(process.execPath, ['kit/tools/emu.js', 'bt2_seat_climate'], { cwd: ROOT, stdio: 'inherit', env: Object.assign({}, process.env, { NODE_OPTIONS: '--require "' + preload + '"' }) });
    emu.on('exit', (c) => end(c));
    console.log('Podglad: http://localhost:' + PORT + '  (Ctrl+C konczy)');
});
process.on('SIGINT', () => end(0)); process.on('SIGTERM', () => end(0));
