/* PH3020 · Which substances do the most harm? · Student app */
(function () {
  'use strict';

  var API = window.HARM_API;
  var STORE_KEY = 'ph3020-substance-harm-v2';
  var app = document.getElementById('app');

  var ORDER = [];        // fixed survey order (ids), the same for every student
  var NAME = {};         // id -> student-facing label
  var DESC = {};         // id -> identifying description
  var state = null;      // persisted per device and per class session
  var defsOpen = false;

  var COPY = {
    title: 'Which substances do the most harm?',
    intro: 'Based on your current understanding, rate each of the 15 substances for two types of harm. Consider the harm generally associated with each substance, rather than extreme cases.',
    userLabel: 'Harm to the user',
    userDef: 'Harm to an individual’s health and well-being.',
    societyLabel: 'Harm to society',
    societyDef: 'Harm caused to society as a whole.',
    closing: 'Complete the activity independently. Your ratings are anonymous.'
  };

  /* ---------- Utilities ---------- */

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // Keep the last two words together so no line ends with a single orphaned word.
  function t(s) { return esc(s).replace(/ (\S+)$/, '&nbsp;$1'); }

  function load() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { return null; } }
  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* private mode: state lives in memory */ } }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16); crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ---------- Network ---------- */

  function withTimeout(promise, ms) {
    return Promise.race([promise, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); })]);
  }
  function getConfig() {
    var url = API + (API.indexOf('?') === -1 ? '?' : '&') + 'action=config&t=' + Date.now();
    return withTimeout(fetch(url, { cache: 'no-store', redirect: 'follow' }), 10000)
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.ok || !j.sessionId) throw new Error('bad config'); return j; });
  }
  function post(payload) {
    // text/plain keeps this a "simple" request, which Apps Script web apps accept cross-origin.
    return withTimeout(fetch(API, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }), 20000).then(function (r) { return r.json(); });
  }

  /* ---------- State ---------- */

  function freshState(sessionId) {
    return {
      v: 2, sessionId: sessionId, submissionId: uuid(),
      order: ORDER.slice(),
      ratings: {}, screen: 'intro', idx: 0, fromReview: false, submitted: false
    };
  }
  function stateFits(s) {
    if (!s || s.v !== 2 || !Array.isArray(s.order) || s.order.length !== ORDER.length) return false;
    return s.order.every(function (id, i) { return id === ORDER[i]; });
  }
  function rating(id) {
    if (!state.ratings[id]) state.ratings[id] = { u: null, o: null };
    return state.ratings[id];
  }
  function complete(id) {
    var r = state.ratings[id];
    return !!r && typeof r.u === 'number' && typeof r.o === 'number';
  }
  function allComplete() { return state.order.every(complete); }

  /* ---------- Rendering ---------- */

  function show(html, focusSel) {
    app.innerHTML = html;
    window.scrollTo(0, 0);
    var f = focusSel && app.querySelector(focusSel);
    if (f) { f.setAttribute('tabindex', '-1'); f.focus({ preventScroll: true }); }
  }

  function route() {
    if (state.submitted) return renderDone();
    if (state.screen === 'rate') return renderRate();
    if (state.screen === 'review') return renderReview();
    return renderIntro();
  }

  function defsHTML() {
    return '<dl class="defs">' +
      '<div class="def user"><dt>' + t(COPY.userLabel) + '</dt><dd>' + t(COPY.userDef) + '</dd></div>' +
      '<div class="def society"><dt>' + t(COPY.societyLabel) + '</dt><dd>' + t(COPY.societyDef) + '</dd></div>' +
    '</dl>';
  }

  function renderIntro() {
    var started = Object.keys(state.ratings).length > 0;
    show(
      '<section class="card">' +
        '<p class="eyebrow">Class activity</p>' +
        '<h1 class="title">' + t(COPY.title) + '</h1>' +
        '<p class="lead">' + t(COPY.intro) + '</p>' +
        defsHTML() +
        '<p class="closing">' + t(COPY.closing) + '</p>' +
        '<button class="btn block" data-act="start">' + (started ? 'Continue where you left off' : 'Start') + '</button>' +
      '</section>', 'h1');
    app.querySelector('[data-act=start]').onclick = function () {
      state.screen = 'rate';
      if (!started) state.idx = 0;
      save(); route();
    };
  }

  function scaleHTML(dim, kind, label, value) {
    var unset = value === null || value === undefined;
    var pct = unset ? 0 : value * 10;
    var ticks = '', nums = '';
    for (var i = 0; i <= 10; i++) {
      ticks += '<i style="left:' + (i * 10) + '%"></i>';
      nums += '<span data-v="' + i + '"' + (!unset && i === value ? ' class="on"' : '') + '>' + i + '</span>';
    }
    return '<fieldset class="scale ' + kind + '" data-dim="' + dim + '">' +
      '<div class="scale-head"><span class="scale-label" id="lbl-' + dim + '">' + esc(label) + '</span>' +
        '<span class="scale-value" aria-hidden="true">' + (unset ? 'Select a rating' : '<strong>' + value + '</strong> / 10') + '</span></div>' +
      '<div class="track' + (unset ? ' unset' : '') + '" role="slider" tabindex="0"' +
        ' aria-labelledby="lbl-' + dim + '" aria-valuemin="0" aria-valuemax="10"' +
        (unset ? ' aria-valuetext="Not rated yet"' : ' aria-valuenow="' + value + '" aria-valuetext="' + value + ' out of 10"') + '>' +
        '<div class="rail"></div><div class="fill" style="width:' + pct + '%"></div>' +
        '<div class="tickmarks">' + ticks + '</div>' +
        '<div class="thumb" style="left:' + pct + '%"></div>' +
      '</div>' +
      '<div class="nums" aria-hidden="true">' + nums + '</div>' +
      '<div class="ends" aria-hidden="true"><span>No harm</span><span>Extreme harm</span></div>' +
    '</fieldset>';
  }

  function renderRate() {
    var n = state.order.length;
    var idx = Math.max(0, Math.min(state.idx, n - 1));
    state.idx = idx;
    var id = state.order[idx];
    var r = rating(id);
    var ok = complete(id);
    var last = idx === n - 1;
    var editing = state.fromReview;
    var nextLabel = editing ? 'Back to review' : (last ? 'Review my ratings' : 'Next');

    show(
      '<section class="card rate">' +
        '<div class="progress-row"><span>' + (editing ? 'Changing a rating' : 'Substance ' + (idx + 1) + ' of ' + n) + '</span>' +
          '<button class="linkbtn" data-act="defs">Definitions</button></div>' +
        '<div class="bar" aria-hidden="true"><div style="width:' + Math.round(((idx + 1) / n) * 100) + '%"></div></div>' +
        '<div class="subst-head"><h2 class="substance">' + t(NAME[id]) + '</h2>' +
          '<p class="subst-desc">' + t(DESC[id]) + '</p></div>' +
        scaleHTML('u', 'user', COPY.userLabel, r.u) +
        scaleHTML('o', 'society', COPY.societyLabel, r.o) +
        '<p class="hint" aria-live="polite">' + (ok ? '' : t('Rate both to continue.')) + '</p>' +
        '<div class="nav' + (editing ? ' single' : '') + '">' +
          (editing ? '' : '<button class="btn secondary" data-act="back">Back</button>') +
          '<button class="btn" data-act="next"' + (ok ? '' : ' disabled') + '>' + nextLabel + '</button>' +
        '</div>' +
      '</section>' + (defsOpen ? defsSheet() : ''), '.substance');

    bindScale('u', id); bindScale('o', id);
    var back = app.querySelector('[data-act=back]');
    if (back) back.onclick = function () {
      if (idx === 0) { state.screen = 'intro'; }
      else { state.idx = idx - 1; }
      save(); route();
    };
    app.querySelector('[data-act=next]').onclick = function () {
      if (!complete(id)) return;
      if (state.fromReview || last) { state.fromReview = false; state.screen = 'review'; }
      else { state.idx = idx + 1; }
      save(); route();
    };
    app.querySelector('[data-act=defs]').onclick = function () { defsOpen = true; renderRate(); };
    bindDefs();
  }

  function defsSheet() {
    return '<div class="sheet-backdrop" data-act="close-defs"><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="defs-h">' +
      '<h2 id="defs-h">Definitions</h2>' + defsHTML() +
      '<button class="btn block" data-act="close-defs-btn">Close</button></div></div>';
  }
  // Definitions dialog: background is inert, Tab stays inside, Escape / Close / backdrop all close it,
  // and focus returns to the Definitions button. One document-level key handler serves every opening.
  function closeDefs() {
    if (!defsOpen) return;
    defsOpen = false;
    renderRate();
    var opener = app.querySelector('[data-act=defs]');
    if (opener) opener.focus();
  }
  function bindDefs() {
    var bd = app.querySelector('[data-act=close-defs]');
    if (!bd) return;
    var card = app.querySelector('.card.rate');
    if (card) { card.setAttribute('inert', ''); card.setAttribute('aria-hidden', 'true'); }
    bd.addEventListener('click', function (e) { if (e.target === bd) closeDefs(); });
    app.querySelector('[data-act=close-defs-btn]').onclick = closeDefs;
    app.querySelector('[data-act=close-defs-btn]').focus();
  }
  document.addEventListener('keydown', function (e) {
    if (!defsOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); closeDefs(); return; }
    if (e.key === 'Tab') {
      var items = app.querySelectorAll('.sheet button, .sheet [href], .sheet [tabindex]:not([tabindex="-1"])');
      if (!items.length) return;
      var first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!app.querySelector('.sheet').contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
  });

  function bindScale(dim, id) {
    var field = app.querySelector('.scale[data-dim=' + dim + ']');
    var track = field.querySelector('.track');
    var r = rating(id);

    function setValue(v) {
      v = Math.max(0, Math.min(10, v));
      r[dim] = v;
      // Update in place so a drag is not interrupted by a re-render.
      track.classList.remove('unset');
      track.querySelector('.fill').style.width = (v * 10) + '%';
      track.querySelector('.thumb').style.left = (v * 10) + '%';
      track.setAttribute('aria-valuenow', v);
      track.setAttribute('aria-valuetext', v + ' out of 10');
      field.querySelector('.scale-value').innerHTML = '<strong>' + v + '</strong> / 10';
      Array.prototype.forEach.call(field.querySelectorAll('.nums span'), function (sp) {
        sp.classList.toggle('on', Number(sp.getAttribute('data-v')) === v);
      });
      var ok = complete(id);
      app.querySelector('[data-act=next]').disabled = !ok;
      app.querySelector('.hint').innerHTML = ok ? '' : t('Rate both to continue.');
      save();
    }
    function fromPointer(e) {
      var rect = track.getBoundingClientRect();
      var frac = (e.clientX - rect.left) / rect.width;
      return Math.round(Math.max(0, Math.min(1, frac)) * 10);
    }
    var dragging = false;
    track.addEventListener('pointerdown', function (e) {
      if (e.button !== undefined && e.button !== 0) return;
      dragging = true;
      try { track.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
      setValue(fromPointer(e));   // any tap is an active choice, including 0
      e.preventDefault();
    });
    track.addEventListener('pointermove', function (e) { if (dragging) setValue(fromPointer(e)); });
    // The numbers under the track are tappable too.
    Array.prototype.forEach.call(field.querySelectorAll('.nums span'), function (sp) {
      sp.addEventListener('click', function () { setValue(Number(sp.getAttribute('data-v'))); track.focus({ preventScroll: true }); });
    });
    var end = function () { dragging = false; };
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
    track.addEventListener('keydown', function (e) {
      var cur = r[dim];
      var v = null;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') v = cur === null ? 0 : cur + 1;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') v = cur === null ? 0 : cur - 1;
      else if (e.key === 'Home') v = 0;
      else if (e.key === 'End') v = 10;
      else if (/^[0-9]$/.test(e.key)) v = Number(e.key);
      if (v === null) return;
      e.preventDefault();
      setValue(v);
    });
  }

  function renderReview() {
    var rows = state.order.map(function (id, i) {
      var r = state.ratings[id] || {};
      var done = complete(id);
      return '<li><button data-idx="' + i + '" aria-label="' + esc(NAME[id]) + (done ? ': harm to the user ' + r.u + ', harm to society ' + r.o : ': not rated') + '. Change.">' +
        '<span class="name">' + esc(NAME[id]) + '</span>' +
        '<span class="v user">' + (done ? r.u : '–') + '</span>' +
        '<span class="v society">' + (done ? r.o : '–') + '</span>' +
        '<span class="chev" aria-hidden="true"></span></button></li>';
    }).join('');
    var ready = allComplete();
    show(
      '<section class="card">' +
        '<p class="eyebrow">Almost done</p>' +
        '<h1 class="title">' + t('Review your ratings') + '</h1>' +
        '<p class="legend-line">' + t('Select any substance to change your ratings.') + '</p>' +
        '<div class="review-head" aria-hidden="true"><span>Substance</span><span class="user">User</span><span class="society">Society</span><span></span></div>' +
        '<ul class="review">' + rows + '</ul>' +
        '<div id="msg"></div>' +
        '<button class="btn block" data-act="submit"' + (ready ? '' : ' disabled') + '>Submit my ratings</button>' +
        '<p class="hint center">' + t('You can submit only once.') + '</p>' +
      '</section>', 'h1');
    Array.prototype.forEach.call(app.querySelectorAll('.review button'), function (b) {
      b.onclick = function () {
        state.idx = Number(b.getAttribute('data-idx'));
        state.screen = 'rate'; state.fromReview = true; save(); route();
      };
    });
    app.querySelector('[data-act=submit]').onclick = submit;
  }

  var submitting = false;
  function submit() {
    if (submitting || !allComplete()) return;
    submitting = true;
    var btn = app.querySelector('[data-act=submit]');
    var msg = app.querySelector('#msg');
    btn.disabled = true; btn.textContent = 'Sending…';
    msg.innerHTML = '';

    var ratings = {};
    state.order.forEach(function (id) {
      var r = state.ratings[id];
      ratings[id] = { u: r.u, o: r.o };
    });
    var payload = {
      action: 'submit', sessionId: state.sessionId, submissionId: state.submissionId,
      order: state.order, ratings: ratings
    };

    // Retries reuse the same submissionId, so the server counts this device once.
    var attempt = 0;
    (function tryOnce() {
      attempt++;
      post(payload).then(function (res) {
        submitting = false;
        if (res && res.ok) {
          state.submitted = true; save(); renderDone(); return;
        }
        if (res && res.error === 'session_changed') { restartForNewSession(res.sessionId); return; }
        btn.disabled = false; btn.textContent = 'Try again';
        msg.innerHTML = '<p class="notice error">' + t('Your ratings could not be saved (' + ((res && res.message) || 'unknown error') + '). Tap Try again.') + '</p>';
      }).catch(function () {
        if (attempt < 3) { sleep(attempt * 1500).then(tryOnce); return; }
        submitting = false;
        btn.disabled = false; btn.textContent = 'Try again';
        msg.innerHTML = '<p class="notice error">' + t('We couldn’t confirm that your ratings arrived. Check your connection and tap Try again. You won’t be counted twice.') + '</p>';
      });
    })();
  }

  function restartForNewSession(newId) {
    state = freshState(newId); save();
    show('<section class="card"><p class="notice">' +
      t('Your instructor restarted the activity, so your earlier ratings were cleared. Please start again.') +
      '</p><button class="btn block" data-act="again">Start again</button></section>');
    app.querySelector('[data-act=again]').onclick = route;
  }

  function renderDone() {
    show(
      '<section class="card done">' +
        '<div class="done-mark" aria-hidden="true"></div>' +
        '<h1 class="title">' + t('Your ratings are in. Mahalo!') + '</h1>' +
        '<p class="lead">' + t('Please wait for the class results.') + '</p>' +
      '</section>', 'h1');
  }

  function renderConnectionError() {
    show('<section class="card"><h1 class="title">' + t('Can’t connect yet') + '</h1>' +
      '<p class="lead">' + t('Check your Wi-Fi or data connection, then try again.') + '</p>' +
      '<button class="btn block" data-act="retry">Try again</button></section>', 'h1');
    app.querySelector('[data-act=retry]').onclick = init;
  }

  /* ---------- Start ---------- */

  function retry(fn, times) {
    return fn().catch(function (e) {
      if (times <= 1) throw e;
      return sleep(1200).then(function () { return retry(fn, times - 1); });
    });
  }

  function init() {
    show('<section class="card"><p class="muted">Connecting…</p></section>');
    var subsP = ORDER.length ? Promise.resolve() : fetch('data/substances.json?v=20261128b', { cache: 'no-cache' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        d.substances.forEach(function (s) { NAME[s.id] = s.name; DESC[s.id] = s.description; });
        ORDER = d.surveyOrder.filter(function (id) { return NAME[id]; });
        if (ORDER.length !== d.substances.length) throw new Error('substance list mismatch');
      });
    subsP.then(function () {
      var stored = load();
      return retry(getConfig, 3).then(function (cfg) {
        // A new session ID (after a rehearsal reset) gives this device a fresh start.
        state = (stateFits(stored) && stored.sessionId === cfg.sessionId) ? stored : freshState(cfg.sessionId);
        save(); route();
      }, function () {
        // Weak connection: keep going on this device's saved progress if there is any.
        if (stateFits(stored)) { state = stored; route(); } else { renderConnectionError(); }
      });
    }).catch(renderConnectionError);
  }

  if (!API || /PASTE_YOUR/.test(API)) {
    show('<section class="card"><h1 class="title">Not open yet</h1><p class="lead">' + t('This activity isn’t connected yet. Please check with your instructor.') + '</p></section>');
  } else {
    init();
  }
})();
