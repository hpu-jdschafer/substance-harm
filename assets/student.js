/* PH3020 · Which substances do the most harm? · Student app */
(function () {
  'use strict';

  var API = window.HARM_API;
  var STORE_KEY = 'ph3020-substance-harm-v1';
  var app = document.getElementById('app');

  var SUBSTANCES = [];   // [{id, name}]
  var NAME = {};         // id -> name
  var state = null;      // persisted per device and per class session
  var defsOpen = false;

  var COPY = {
    title: 'Which substances do the most harm?',
    intro: 'Rate each substance on your own, using what you know now. Please wait until after you submit to look anything up or compare answers. Your ratings are anonymous.',
    userLabel: 'Harm to the user',
    userDef: 'How much harm can this substance cause the person using it? Consider physical health, mental health, dependence, and effects on daily life.',
    othersLabel: 'Harm to others and society',
    othersDef: 'How much harm does use of this substance cause across the community? Think about families, bystanders, and community costs. Consider how widely the substance is used.',
    dontKnow: 'I don’t know enough to rate this'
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

  function randomInt(n) {
    if (window.crypto && crypto.getRandomValues) {
      var a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n;
    }
    return Math.floor(Math.random() * n);
  }
  function shuffle(list) {
    var a = list.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = randomInt(i + 1); var x = a[i]; a[i] = a[j]; a[j] = x; }
    return a;
  }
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
      v: 1, sessionId: sessionId, submissionId: uuid(),
      order: shuffle(SUBSTANCES.map(function (s) { return s.id; })),
      ratings: {}, screen: 'intro', idx: 0, fromReview: false, submitted: false
    };
  }
  function stateFits(s) {
    if (!s || s.v !== 1 || !Array.isArray(s.order) || s.order.length !== SUBSTANCES.length) return false;
    return s.order.every(function (id) { return NAME[id]; });
  }
  function rating(id) {
    if (!state.ratings[id]) state.ratings[id] = { u: null, o: null, skip: false };
    return state.ratings[id];
  }
  function complete(id) {
    var r = state.ratings[id];
    return !!r && (r.skip || (r.u !== null && r.o !== null));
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

  function renderIntro() {
    var started = Object.keys(state.ratings).length > 0;
    show(
      '<section class="card">' +
        '<p class="eyebrow">Class activity</p>' +
        '<h1 class="title">' + t(COPY.title) + '</h1>' +
        '<p class="lead">' + t(COPY.intro) + '</p>' +
        '<dl class="defs">' +
          '<div class="def"><dt>' + t(COPY.userLabel) + '</dt><dd>' + t(COPY.userDef) + '</dd></div>' +
          '<div class="def"><dt>' + t(COPY.othersLabel) + '</dt><dd>' + t(COPY.othersDef) + '</dd></div>' +
        '</dl>' +
        '<button class="btn block" data-act="start">' + (started ? 'Continue where you left off' : 'Start') + '</button>' +
      '</section>', 'h1');
    app.querySelector('[data-act=start]').onclick = function () {
      state.screen = 'rate';
      if (!started) state.idx = 0;
      save(); route();
    };
  }

  function scaleHTML(dim, label, value, disabled) {
    var unset = value === null;
    var pct = unset ? 0 : value * 10;
    var ticks = '', nums = '';
    for (var i = 0; i <= 10; i++) {
      ticks += '<i style="left:' + (i * 10) + '%"></i>';
      nums += '<span>' + i + '</span>';
    }
    return '<fieldset class="scale' + (disabled ? ' disabled' : '') + '" data-dim="' + dim + '">' +
      '<div class="scale-head"><span class="scale-label" id="lbl-' + dim + '">' + esc(label) + '</span>' +
        '<span class="scale-value" aria-hidden="true">' + (unset ? (disabled ? '' : 'Tap to rate') : '<strong>' + value + '</strong> / 10') + '</span></div>' +
      '<div class="track' + (unset ? ' unset' : '') + '" role="slider" tabindex="' + (disabled ? '-1' : '0') + '"' +
        ' aria-labelledby="lbl-' + dim + '" aria-valuemin="0" aria-valuemax="10"' +
        (unset ? ' aria-valuetext="Not rated yet"' : ' aria-valuenow="' + value + '" aria-valuetext="' + value + ' out of 10"') +
        (disabled ? ' aria-disabled="true"' : '') + '>' +
        '<div class="rail"></div><div class="fill" style="width:' + pct + '%"></div>' +
        '<div class="tickmarks">' + ticks + '</div>' +
        '<div class="thumb" style="left:' + pct + '%"></div>' +
      '</div>' +
      '<div class="nums" aria-hidden="true">' + nums + '</div>' +
      '<div class="ends" aria-hidden="true"><span>No harm</span><span>Extremely harmful</span></div>' +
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
    var nextLabel = state.fromReview ? 'Back to review' : (last ? 'Review my ratings' : 'Next');

    show(
      '<section class="card rate">' +
        '<div class="progress-row"><span>Substance ' + (idx + 1) + ' of ' + n + '</span>' +
          '<button class="linkbtn" data-act="defs">Definitions</button></div>' +
        '<div class="bar" aria-hidden="true"><div style="width:' + Math.round(((idx + 1) / n) * 100) + '%"></div></div>' +
        '<h2 class="substance">' + t(NAME[id]) + '</h2>' +
        scaleHTML('u', COPY.userLabel, r.skip ? null : r.u, r.skip) +
        scaleHTML('o', COPY.othersLabel, r.skip ? null : r.o, r.skip) +
        '<button class="skip" data-act="skip" aria-pressed="' + (r.skip ? 'true' : 'false') + '"><span class="box" aria-hidden="true"></span><span>' + t(COPY.dontKnow) + '</span></button>' +
        '<p class="hint" aria-live="polite">' + (ok ? '' : t('Rate both, or choose “I don’t know enough to rate this.”')) + '</p>' +
        '<div class="nav">' +
          '<button class="btn secondary" data-act="back">Back</button>' +
          '<button class="btn" data-act="next"' + (ok ? '' : ' disabled') + '>' + nextLabel + '</button>' +
        '</div>' +
      '</section>' + (defsOpen ? defsSheet() : ''), '.substance');

    bindScale('u', id); bindScale('o', id);
    app.querySelector('[data-act=skip]').onclick = function () {
      r.skip = !r.skip;
      if (r.skip) { r.u = null; r.o = null; }
      save(); renderRate();
      app.querySelector('[data-act=skip]').focus();
    };
    app.querySelector('[data-act=back]').onclick = function () {
      if (state.fromReview) { state.fromReview = false; state.screen = 'review'; }
      else if (idx === 0) { state.screen = 'intro'; }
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
      '<h2 id="defs-h">Definitions</h2>' +
      '<dl class="defs">' +
        '<div class="def"><dt>' + t(COPY.userLabel) + '</dt><dd>' + t(COPY.userDef) + '</dd></div>' +
        '<div class="def"><dt>' + t(COPY.othersLabel) + '</dt><dd>' + t(COPY.othersDef) + '</dd></div>' +
      '</dl><button class="btn block" data-act="close-defs-btn">Close</button></div></div>';
  }
  function bindDefs() {
    var bd = app.querySelector('[data-act=close-defs]');
    if (!bd) return;
    var close = function () { defsOpen = false; renderRate(); };
    bd.addEventListener('click', function (e) { if (e.target === bd) close(); });
    app.querySelector('[data-act=close-defs-btn]').onclick = close;
    app.querySelector('[data-act=close-defs-btn]').focus();
    document.addEventListener('keydown', function onKey(e) {
      if (e.key === 'Escape' && defsOpen) { document.removeEventListener('keydown', onKey); close(); }
    });
  }

  function bindScale(dim, id) {
    var field = app.querySelector('.scale[data-dim=' + dim + ']');
    var track = field.querySelector('.track');
    var r = rating(id);
    if (r.skip) return;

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
      var ok = complete(id);
      app.querySelector('[data-act=next]').disabled = !ok;
      app.querySelector('.hint').innerHTML = ok ? '' : t('Rate both, or choose “I don’t know enough to rate this.”');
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
      var vals = !complete(id) ? '<span>Not rated</span>'
        : r.skip ? '<span>Don’t know</span>'
        : '<span>User <b>' + r.u + '</b> · Others <b>' + r.o + '</b></span>';
      return '<li><button data-idx="' + i + '"><span class="name">' + esc(NAME[id]) + '</span><span class="vals">' + vals + '</span></button></li>';
    }).join('');
    var ready = allComplete();
    show(
      '<section class="card">' +
        '<p class="eyebrow">Almost done</p>' +
        '<h1 class="title">' + t('Review your ratings') + '</h1>' +
        '<p class="legend-line">' + t('User = harm to the user. Others = harm to others and society. Tap any row to change it.') + '</p>' +
        '<ul class="review">' + rows + '</ul>' +
        '<div id="msg"></div>' +
        '<button class="btn block" data-act="submit"' + (ready ? '' : ' disabled') + '>Submit my ratings</button>' +
        '<p class="hint">' + t('You can submit once. After you submit, you can look things up and compare answers.') + '</p>' +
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
      ratings[id] = r.skip ? { skip: true } : { u: r.u, o: r.o };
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
      '<section class="card">' +
        '<div class="done-mark" aria-hidden="true"></div>' +
        '<h1 class="title">' + t('Your ratings are in. Mahalo!') + '</h1>' +
        '<p class="lead">' + t('You can look things up and compare answers now. Watch the screen at the front of the room for the class results.') + '</p>' +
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
    var subsP = SUBSTANCES.length ? Promise.resolve() : fetch('data/substances.json', { cache: 'no-cache' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        SUBSTANCES = d.substances;
        SUBSTANCES.forEach(function (s) { NAME[s.id] = s.name; });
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
