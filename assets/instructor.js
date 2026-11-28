/* PH3020 · Which substances do the most harm? · Instructor view
   Every instructor action is checked against the passcode by Apps Script.
   The passcode is kept only in this browser tab's sessionStorage. */
(function () {
  'use strict';

  var API = window.HARM_API;
  var PASS_KEY = 'ph3020-harm-instructor';
  var app = document.getElementById('app');
  var pollTimer = null;
  var count = 0;
  var sessionId = '';
  var lastUpdate = null;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function t(s) { return esc(s).replace(/ (\S+)$/, '&nbsp;$1'); }
  function pass() { try { return sessionStorage.getItem(PASS_KEY) || ''; } catch (e) { return ''; } }
  function setPass(p) { try { if (p) sessionStorage.setItem(PASS_KEY, p); else sessionStorage.removeItem(PASS_KEY); } catch (e) {} }

  function call(action, extra) {
    var payload = { action: action, passcode: pass() };
    Object.keys(extra || {}).forEach(function (k) { payload[k] = extra[k]; });
    return fetch(API, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) { var e = new Error(j.message || j.error); e.code = j.error; throw e; }
      return j;
    });
  }

  function login(message) {
    stopPolling();
    app.innerHTML =
      '<section class="card login">' +
        '<p class="eyebrow">Instructor</p>' +
        '<h1 class="title">' + t('Unlock the instructor view') + '</h1>' +
        '<form id="f"><label class="small muted" for="pc">Passcode</label>' +
        '<input class="field" id="pc" type="password" autocomplete="current-password" required>' +
        '<p class="hint" id="err" role="alert">' + (message ? esc(message) : '') + '</p>' +
        '<button class="btn block" type="submit">Unlock</button></form>' +
      '</section>';
    var input = document.getElementById('pc');
    input.focus();
    document.getElementById('f').onsubmit = function (e) {
      e.preventDefault();
      setPass(input.value);
      var btn = app.querySelector('button[type=submit]');
      btn.disabled = true; btn.textContent = 'Checking…';
      call('verify').then(function (j) { sessionId = j.sessionId; collecting(); })
        .catch(function (err) {
          setPass('');
          login(err.code === 'bad_passcode' ? 'That passcode didn’t work.' : (err.message || 'Could not connect.'));
        });
    };
  }

  function collecting() {
    var studentUrl = location.href.replace(/instructor\.html.*$/, '');
    app.innerHTML =
      '<section class="collect">' +
        '<div class="count" id="count" aria-live="polite">' + count + '</div>' +
        '<div class="count-label" id="count-label">' + (count === 1 ? 'response received' : 'responses received') + '</div>' +
        '<p class="join">Join at <strong>' + esc(studentUrl.replace(/^https?:\/\//, '')) + '</strong></p>' +
        '<div class="toolbar">' +
          '<button class="btn secondary" data-act="export">Download CSV</button>' +
          '<button class="btn secondary" data-act="reset">Reset responses…</button>' +
          '<button class="btn secondary" data-act="lock">Lock</button>' +
        '</div>' +
        '<p class="status-line" id="status"></p>' +
      '</section>' +
      '<p class="pending">' + t('Reveal screens will be added here after the reference and legal-status tables are approved.') + '</p>';
    app.querySelector('[data-act=export]').onclick = exportCsv;
    app.querySelector('[data-act=reset]').onclick = confirmReset;
    app.querySelector('[data-act=lock]').onclick = function () { setPass(''); login(); };
    startPolling();
  }

  function paint() {
    var c = document.getElementById('count');
    if (!c) return;
    c.textContent = count;
    document.getElementById('count-label').textContent = count === 1 ? 'response received' : 'responses received';
    document.getElementById('status').textContent =
      'Session ' + sessionId.slice(0, 8) + (lastUpdate ? ' · updated ' + lastUpdate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '');
  }

  function refresh() {
    return call('status').then(function (j) {
      count = j.count; sessionId = j.sessionId; lastUpdate = new Date(); paint();
    }).catch(function (err) {
      if (err.code === 'bad_passcode' || err.code === 'locked') { setPass(''); login(err.message); return; }
      var s = document.getElementById('status');
      if (s) s.textContent = 'Connection problem (' + err.message + '). Retrying…';
    });
  }
  function startPolling() { stopPolling(); refresh(); pollTimer = setInterval(refresh, 4000); }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

  function exportCsv() {
    var btn = app.querySelector('[data-act=export]');
    btn.disabled = true; btn.textContent = 'Preparing…';
    call('export', { scope: 'current' }).then(function (j) {
      var blob = new Blob(['﻿' + j.csv], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a');
      var d = new Date();
      var stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      a.href = URL.createObjectURL(blob);
      a.download = 'ph3020-substance-harm-ratings-' + stamp + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    }).catch(function (err) { alert('Export failed: ' + err.message); })
      .then(function () { btn.disabled = false; btn.textContent = 'Download CSV'; });
  }

  function confirmReset() {
    var wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="rh">' +
        '<h2 id="rh">Reset responses?</h2>' +
        '<p>' + t('This starts a new session. Current responses move to the Archive tab of your Google Sheet, and every device can submit again.') + '</p>' +
        '<label class="small muted" for="rc">Type RESET to confirm</label>' +
        '<input class="field" id="rc" autocomplete="off" autocapitalize="characters">' +
        '<div class="row"><button class="btn secondary" data-act="cancel">Cancel</button>' +
        '<button class="btn danger" data-act="go" disabled>Reset</button></div>' +
      '</div>';
    document.body.appendChild(wrap);
    var input = wrap.querySelector('#rc');
    var go = wrap.querySelector('[data-act=go]');
    input.focus();
    input.oninput = function () { go.disabled = input.value.trim() !== 'RESET'; };
    wrap.querySelector('[data-act=cancel]').onclick = function () { wrap.remove(); };
    go.onclick = function () {
      go.disabled = true; go.textContent = 'Resetting…';
      call('reset', { confirm: 'RESET' }).then(function (j) {
        sessionId = j.sessionId; count = 0; wrap.remove(); paint(); refresh();
      }).catch(function (err) { alert('Reset failed: ' + err.message); wrap.remove(); });
    };
  }

  if (!API || /PASTE_YOUR/.test(API)) {
    app.innerHTML = '<section class="card"><h1 class="title">Setup needed</h1><p>Add your Apps Script web app URL to config.js.</p></section>';
  } else if (pass()) {
    call('verify').then(function (j) { sessionId = j.sessionId; collecting(); }).catch(function () { setPass(''); login(); });
  } else {
    login();
  }
})();
