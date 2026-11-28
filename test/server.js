// Local test harness: runs apps-script/Code.gs in Node against in-memory fakes of
// SpreadsheetApp, PropertiesService, LockService, CacheService, ContentService, and Utilities,
// and serves the site so the real front end can be exercised end to end.
// Usage: node test/server.js [port]
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.argv[2] || 8765);

/* ---------- Apps Script fakes ---------- */
function makeSheet() {
  const data = [];
  const sheet = {
    data,
    getLastRow() { for (let i = data.length - 1; i >= 0; i--) if (data[i].some(v => v !== '' && v !== null && v !== undefined)) return i + 1; return 0; },
    appendRow(row) { const r = this.getLastRow(); data[r] = row.slice(); },
    setFrozenRows() {},
    getRange(row, col, nr, nc) {
      return {
        getValues() { const out = []; for (let i = 0; i < nr; i++) { const src = data[row - 1 + i] || []; const o = []; for (let j = 0; j < nc; j++) { const v = src[col - 1 + j]; o.push(v === undefined || v === null ? '' : v); } out.push(o); } return out; },
        setValues(vals) { vals.forEach((v, i) => { const r = row - 1 + i; data[r] = data[r] || []; v.forEach((x, j) => { data[r][col - 1 + j] = x; }); }); },
        clearContent() { for (let i = 0; i < nr; i++) { const r = data[row - 1 + i]; if (r) for (let j = 0; j < nc; j++) r[col - 1 + j] = ''; } }
      };
    }
  };
  return sheet;
}
const sheets = {};
const props = {};
const cache = {};
const gas = {
  SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = makeSheet()) }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: k => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = v; } }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ s, setMimeType() { return this; } }) },
  Utilities: { getUuid: () => crypto.randomUUID(), sleep() {}, formatDate: d => d.toISOString().slice(0, 19) },
  Logger: { log: m => console.log('[gas]', m) },
  console
};
vm.createContext(gas);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8'), gas, { filename: 'Code.gs' });
gas.setup();
props.INSTRUCTOR_PASSCODE = 'test-passcode-123';

/* ---------- Fault injection for weak-connection tests ---------- */
let dropNextSubmitResponse = false;   // process the submit, then drop the connection before replying

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/__fault') { dropNextSubmitResponse = url.searchParams.get('drop') === '1'; res.end('ok'); return; }
  if (url.pathname === '/__state') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ props, responses: sheets.Responses.data, archive: sheets.Archive.data })); return; }
  if (url.pathname === '/exec') {
    if (req.method === 'GET') {
      const out = gas.doGet({ parameter: Object.fromEntries(url.searchParams) });
      res.setHeader('content-type', 'application/json'); res.end(out.s); return;
    }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const out = gas.doPost({ postData: { contents: body } });
      let action = ''; try { action = JSON.parse(body).action; } catch (e) {}
      if (action === 'submit' && dropNextSubmitResponse) { dropNextSubmitResponse = false; req.socket.destroy(); return; }
      res.setHeader('content-type', 'application/json'); res.end(out.s);
    });
    return;
  }
  if (url.pathname === '/config.js') {
    res.setHeader('content-type', 'text/javascript');
    res.end("window.HARM_API = 'http://localhost:" + PORT + "/exec'; window.STUDENT_URL = 'https://hpu-jdschafer.github.io/substance-harm/';"); return;
  }
  let p = path.join(ROOT, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.statusCode = 404; res.end('not found'); return; }
  res.setHeader('content-type', types[path.extname(p)] || 'application/octet-stream');
  fs.createReadStream(p).pipe(res);
});
server.listen(PORT, () => console.log('test server on http://localhost:' + PORT));
