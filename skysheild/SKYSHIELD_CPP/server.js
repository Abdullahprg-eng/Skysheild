// SKYSHIELD single-EXE server bridge.
// In the packaged EXE, pkg embeds the frontend and C++ engine; the engine is
// extracted to a temporary folder because Windows cannot spawn a binary from
// inside the executable's virtual snapshot.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const readline = require('readline');

const ROOT = __dirname;
const FRONTEND = path.join(ROOT, 'frontend');
const packaged = Boolean(process.pkg);
const bundledEngine = path.join(ROOT, 'backend', 'skyshield.exe');
const nativeEngine = path.join(ROOT, 'backend', 'skyshield'); // produced by compile.sh on Linux/macOS
let EXE = (!packaged && !fs.existsSync(bundledEngine) && fs.existsSync(nativeEngine)) ? nativeEngine : bundledEngine;

if (packaged) {
  const tempDir = path.join(os.tmpdir(), 'SKYSHIELD');
  fs.mkdirSync(tempDir, { recursive: true });
  EXE = path.join(tempDir, 'skyshield-engine.exe');
  // Refresh the extracted engine from the EXE's embedded asset.
  fs.copyFileSync(bundledEngine, EXE);
}

if (!fs.existsSync(EXE)) {
  console.error('C++ engine not found. Build the project using package.bat.');
  process.exit(1);
}

const engine = spawn(EXE, [], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
const lines = readline.createInterface({ input: engine.stdout });
let pending = [];
lines.on('line', line => {
  const resolve = pending.shift();
  if (resolve) {
    try { resolve(JSON.parse(line)); }
    catch (e) { console.error('Invalid C++ response:', line); resolve({ error: 'Invalid C++ response' }); }
  }
});
engine.on('exit', code => {
  console.error('C++ engine exited:', code);
  while (pending.length) pending.shift()({ error: 'C++ engine stopped' });
});
function command(text) {
  return new Promise(resolve => {
    pending.push(resolve);
    engine.stdin.write(text + '\n');
  });
}
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json' };
function send(res, status, data, type='application/json; charset=utf-8') {
  res.writeHead(status, {'Content-Type':type,'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'});
  res.end(typeof data === 'string' ? data : JSON.stringify(data));
}
const server = http.createServer(async (req,res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Content-Type'}); return res.end();
  }
  if (req.url.startsWith('/api/')) {
    try {
      if (req.method === 'GET' && req.url.startsWith('/api/state')) {
        const state = await command('TICK 1');
        return send(res, 200, state);
      }
      if (req.method === 'POST' && req.url === '/api/action') {
        let body=''; req.on('data',chunk=>body+=chunk);
        req.on('end', async () => {
          try {
            const data=JSON.parse(body||'{}');
            const allowed = ['START','PAUSE','RESUME','RESET'];
            let cmd = allowed.includes(data.action) ? data.action : '';
            if (data.action==='SEND') {
              const x=Number(data.x), y=Number(data.y);
              if (!Number.isFinite(x) || !Number.isFinite(y) || x<0 || x>1 || y<0 || y>1) return send(res,400,{error:'Invalid map destination'});
              cmd='SEND '+x+' '+y;
            }
            if (data.action==='SHIELD') {
              const target=Number(data.target);
              if (!Number.isInteger(target) || target<0 || target>4) return send(res,400,{error:'Invalid zone'});
              cmd='SHIELD '+target;
            }
            if (!cmd) return send(res,400,{error:'Unknown action'});
            const state=await command(cmd);
            return send(res,200,state);
          } catch(e) { return send(res,400,{error:'Bad request'}); }
        });
        return;
      }
      return send(res,404,{error:'API route not found'});
    } catch(e) { return send(res,500,{error:String(e)}); }
  }
  const pathname = decodeURIComponent((req.url||'/').split('?')[0]);
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const full = path.resolve(FRONTEND, relative);
  if (!full.startsWith(FRONTEND + path.sep) && full !== path.join(FRONTEND,'index.html')) return send(res,403,'Forbidden','text/plain');
  fs.readFile(full,(err,buffer)=>{
    if(err)return send(res,404,'Not found','text/plain; charset=utf-8');
    send(res,200,buffer.toString(),mime[path.extname(full)]||'application/octet-stream');
  });
});
const PORT=Number(process.env.PORT)||3000;
server.on('connection',sock=>sock.setNoDelay(true));
server.listen(PORT,'127.0.0.1',()=>{
  const url = `http://127.0.0.1:${PORT}`;
  console.log(`SKYSHIELD running at ${url}`);
  if (process.env.SKYSHIELD_NO_BROWSER !== '1') {
    const { exec } = require('child_process');
    const opener = process.platform === 'win32' ? 'start' : (process.platform === 'darwin' ? 'open' : 'xdg-open');
    exec(`${opener} "" "${url}"`);
  }
});
function shutdown() {
  try { engine.kill(); } catch (_) {}
  server.close(() => process.exit(0));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
