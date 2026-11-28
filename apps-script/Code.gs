/**
 * PH3020 Chapter 11 activity: "Which substances do the most harm?"
 * Google Apps Script backend, bound to a private Google Sheet.
 *
 * Public (no passcode):  GET  ?action=config   -> current session ID
 *                        POST {action:'submit'} -> one student's ratings
 * Instructor (passcode): POST {action:'verify' | 'status' | 'results' | 'export' | 'reset'}
 *
 * The instructor passcode lives ONLY in Script Properties (INSTRUCTOR_PASSCODE).
 * It is never stored in this file or in the public GitHub repository.
 */

var SHEET_RESPONSES = 'Responses';
var SHEET_ARCHIVE = 'Archive';
var MAX_SUBMISSIONS_PER_SESSION = 300;   // guards against runaway or spam submissions
var MAX_FAILED_PASSCODES = 10;           // per 10 minutes, then instructor actions pause
var TIMEZONE = 'Pacific/Honolulu';

// Must match the "id" values in data/substances.json.
var SUBSTANCE_IDS = [
  'cigarettes', 'vapes', 'pouches', 'alcohol', 'cannabis_smoked',
  'thc_edibles', 'benzodiazepines', 'cocaine', 'heroin_fentanyl', 'methamphetamine',
  'mdma', 'psilocybin', 'lsd', 'kratom', 'anabolic_steroids'
];

/* ---------- One-time setup (run from the Apps Script editor) ---------- */

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  [SHEET_RESPONSES, SHEET_ARCHIVE].forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (sh.getLastRow() === 0) sh.appendRow(header_());
    sh.setFrozenRows(1);
  });
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SESSION_ID')) props.setProperty('SESSION_ID', Utilities.getUuid());
  Logger.log('Setup complete. Session ID: ' + props.getProperty('SESSION_ID'));
  Logger.log(props.getProperty('INSTRUCTOR_PASSCODE')
    ? 'Instructor passcode is set.'
    : 'Instructor passcode is NOT set yet. Add INSTRUCTOR_PASSCODE in Project Settings > Script properties.');
}

/* ---------- Web app entry points ---------- */

function doGet(e) {
  var action = (e && e.parameter && e.parameter.action) || '';
  if (action === 'config') return json_({ ok: true, sessionId: sessionId_() });
  return json_({ ok: true, service: 'ph3020-substance-harm' });
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request', message: 'Request body was not valid JSON.' });
  }
  try {
    switch (body.action) {
      case 'submit':  return json_(submit_(body));
      case 'verify':  requireInstructor_(body); return json_({ ok: true, sessionId: sessionId_() });
      case 'status':  requireInstructor_(body); return json_(status_());
      case 'results': requireInstructor_(body); return json_(results_());
      case 'export':  requireInstructor_(body); return json_(export_(body));
      case 'reset':   requireInstructor_(body); return json_(reset_(body));
      default:        return json_({ ok: false, error: 'unknown_action' });
    }
  } catch (err) {
    return json_({ ok: false, error: err.code || 'server_error', message: String(err.message || err) });
  }
}

/* ---------- Student submission ---------- */

function submit_(b) {
  validateSubmission_(b);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var current = sessionId_();
    if (b.sessionId !== current) {
      // The instructor reset the session after this device loaded the page.
      return { ok: false, error: 'session_changed', sessionId: current };
    }
    var sh = sheet_(SHEET_RESPONSES);
    var last = sh.getLastRow();
    var countThisSession = 0;
    if (last > 1) {
      var keys = sh.getRange(2, 1, last - 1, 3).getValues();
      for (var i = 0; i < keys.length; i++) {
        if (keys[i][1] !== current) continue;
        countThisSession++;
        // A retry after a weak connection reuses the same submission ID: count it once.
        if (keys[i][2] === b.submissionId) return { ok: true, duplicate: true, count: null };
      }
    }
    if (countThisSession >= MAX_SUBMISSIONS_PER_SESSION) {
      return { ok: false, error: 'session_full', message: 'This session has reached its submission limit.' };
    }
    var skipped = [];
    var row = [new Date(), current, b.submissionId, b.order.join('|'), ''];
    SUBSTANCE_IDS.forEach(function (id) {
      var r = b.ratings[id];
      if (r.skip === true) {
        skipped.push(id);
        row.push('', '');
      } else {
        row.push(r.u, r.o);
      }
    });
    row[4] = skipped.join('|');
    sh.appendRow(row);
    return { ok: true, duplicate: false };
  } finally {
    lock.releaseLock();
  }
}

function validateSubmission_(b) {
  if (typeof b.sessionId !== 'string' || !b.sessionId) throw err_('invalid', 'Missing session ID.');
  if (typeof b.submissionId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(b.submissionId)) {
    throw err_('invalid', 'Missing or malformed submission ID.');
  }
  var n = SUBSTANCE_IDS.length;
  if (!Array.isArray(b.order) || b.order.length !== n) throw err_('invalid', 'Display order is incomplete.');
  var seen = {};
  b.order.forEach(function (id) {
    if (SUBSTANCE_IDS.indexOf(id) === -1 || seen[id]) throw err_('invalid', 'Display order is malformed.');
    seen[id] = true;
  });
  if (!b.ratings || typeof b.ratings !== 'object') throw err_('invalid', 'Ratings are missing.');
  SUBSTANCE_IDS.forEach(function (id) {
    var r = b.ratings[id];
    if (!r || typeof r !== 'object') throw err_('invalid', 'A substance is missing: ' + id);
    if (r.skip === true) return;
    [r.u, r.o].forEach(function (v) {
      if (typeof v !== 'number' || v % 1 !== 0 || v < 0 || v > 10) {
        throw err_('invalid', 'Ratings must be whole numbers from 0 to 10 (' + id + ').');
      }
    });
  });
}

/* ---------- Instructor actions ---------- */

function status_() {
  return { ok: true, sessionId: sessionId_(), count: sessionRows_().length };
}

function results_() {
  var rows = sessionRows_();
  var out = {};
  SUBSTANCE_IDS.forEach(function (id, k) {
    var colU = 5 + 2 * k, colO = colU + 1;  // zero-based within a row
    var n = 0, sumU = 0, sumO = 0;
    rows.forEach(function (row) {
      if (row[colU] === '' || row[colU] === null) return;
      n++;
      sumU += Number(row[colU]);
      sumO += Number(row[colO]);
    });
    out[id] = {
      n: n,
      skipped: rows.length - n,
      user: n ? round2_(sumU / n) : null,
      others: n ? round2_(sumO / n) : null
    };
  });
  return { ok: true, sessionId: sessionId_(), count: rows.length, substances: out };
}

function export_(b) {
  var scope = b.scope === 'all' ? 'all' : 'current';
  var rows = scope === 'all' ? allRows_() : sessionRows_();
  var lines = [header_().map(csvCell_).join(',')];
  rows.forEach(function (row) {
    var r = row.slice();
    if (r[0] instanceof Date) r[0] = Utilities.formatDate(r[0], TIMEZONE, "yyyy-MM-dd'T'HH:mm:ss");
    lines.push(r.map(csvCell_).join(','));
  });
  return { ok: true, scope: scope, count: rows.length, csv: lines.join('\r\n') };
}

function reset_(b) {
  if (b.confirm !== 'RESET') throw err_('confirm_required', 'Type RESET to confirm.');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = sheet_(SHEET_RESPONSES);
    var last = sh.getLastRow();
    var width = header_().length;
    var archived = 0;
    if (last > 1) {
      var data = sh.getRange(2, 1, last - 1, width).getValues();
      var arch = sheet_(SHEET_ARCHIVE);
      arch.getRange(arch.getLastRow() + 1, 1, data.length, width).setValues(data);
      // clearContent (not deleteRows): Sheets refuses to delete every non-frozen row.
      sh.getRange(2, 1, last - 1, width).clearContent();
      archived = data.length;
    }
    var newId = Utilities.getUuid();
    PropertiesService.getScriptProperties().setProperty('SESSION_ID', newId);
    return { ok: true, sessionId: newId, archived: archived };
  } finally {
    lock.releaseLock();
  }
}

function requireInstructor_(b) {
  var props = PropertiesService.getScriptProperties();
  var pass = props.getProperty('INSTRUCTOR_PASSCODE');
  if (!pass) throw err_('not_configured', 'The instructor passcode has not been set in Script Properties.');
  var cache = CacheService.getScriptCache();
  var fails = Number(cache.get('failed_passcodes') || 0);
  if (fails >= MAX_FAILED_PASSCODES) {
    throw err_('locked', 'Too many incorrect passcodes. Wait 10 minutes and try again.');
  }
  if (typeof b.passcode !== 'string' || !timingSafeEqual_(b.passcode, pass)) {
    cache.put('failed_passcodes', String(fails + 1), 600);
    Utilities.sleep(1000);
    throw err_('bad_passcode', 'Incorrect passcode.');
  }
}

/* ---------- Helpers ---------- */

function header_() {
  var h = ['received_at_hst', 'session_id', 'submission_id', 'display_order', 'skipped'];
  SUBSTANCE_IDS.forEach(function (id) { h.push(id + '_user', id + '_others'); });
  return h;
}

function sheet_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw err_('not_configured', 'Run setup() first: the "' + name + '" sheet is missing.');
  return sh;
}

function allRows_() {
  var sh = sheet_(SHEET_RESPONSES);
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, header_().length).getValues()
    .filter(function (r) { return r[1] !== ''; });
}

function sessionRows_() {
  var current = sessionId_();
  return allRows_().filter(function (r) { return r[1] === current; });
}

function sessionId_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('SESSION_ID');
  if (!id) { id = Utilities.getUuid(); props.setProperty('SESSION_ID', id); }
  return id;
}

function timingSafeEqual_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function csvCell_(v) {
  var s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function round2_(x) { return Math.round(x * 100) / 100; }

function err_(code, message) { var e = new Error(message); e.code = code; return e; }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
