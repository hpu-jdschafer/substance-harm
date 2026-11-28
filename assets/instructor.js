/* PH3020 · Which substances do the most harm? · Instructor view
   Steps: Collecting → Class harm web → Compare → Challenge → Connect.
   Every backend action is checked against the passcode by Apps Script.
   The passcode is kept only in this browser tab's sessionStorage. */
(function () {
  'use strict';

  var API = window.HARM_API;
  var PASS_KEY = 'ph3020-harm-instructor';
  var app = document.getElementById('app');
  var SVGNS = 'http://www.w3.org/2000/svg';

  var STEPS = ['Collecting', 'Class harm web', 'Compare', 'Challenge', 'Connect'];
  var DIMS = {
    user: { label: 'Harm to the user', refKey: 'harmToUsers' },
    others: { label: 'Harm to others and society', refKey: 'harmToOthers' }
  };
  var ui = { step: 0, dim: 'user', view: 'web' };
  var data = null;          // { subs, byId, spoke, ref, legal }
  var results = null;       // from Apps Script 'results'
  var count = 0, sessionId = '', lastUpdate = null, pollTimer = null;

  /* ---------- Utilities ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function t(s) { return esc(s).replace(/ (\S+)$/, '&nbsp;$1'); }   // no orphaned last word
  function fmt(v) { return v === null || v === undefined ? '—' : (Math.round(v * 10) / 10).toFixed(1); }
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

  function loadData() {
    if (data) return Promise.resolve(data);
    var get = function (f) { return fetch('data/' + f + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }); };
    return Promise.all([get('substances.json'), get('reference.json'), get('legal.json')]).then(function (a) {
      var byId = {};
      a[0].substances.forEach(function (s) { byId[s.id] = s; });
      data = { byId: byId, spoke: a[0].spokeOrder, ref: a[1], legal: a[2] };
      return data;
    });
  }

  /* ---------- Numbers ---------- */
  function classVal(id, dim) {
    var r = results && results.substances[id];
    return r && r.n > 0 ? r[dim] : null;
  }
  function refRaw(id, dim) {
    var r = data.ref.substances[id];
    return r ? r[DIMS[dim].refKey] : null;
  }
  // Relative scaling for comparison: within a dimension, each series is divided by its own
  // highest value among substances that have BOTH class and reference data, then times 10.
  function relative(dim) {
    var overlap = data.spoke.filter(function (id) { return classVal(id, dim) !== null && refRaw(id, dim) !== null; });
    var cMax = Math.max.apply(null, overlap.map(function (id) { return classVal(id, dim); }).concat([0]));
    var rMax = Math.max.apply(null, overlap.map(function (id) { return refRaw(id, dim); }).concat([0]));
    var cls = {}, ref = {};
    data.spoke.forEach(function (id) {
      var c = classVal(id, dim), r = refRaw(id, dim);
      cls[id] = c === null || cMax === 0 ? null : c / cMax * 10;
      ref[id] = r === null || rMax === 0 ? null : r / rMax * 10;
    });
    return { cls: cls, ref: ref, overlap: overlap };
  }
  function nNote(id) {
    var r = results && results.substances[id];
    if (!r) return '';
    if (r.n === 0) return 'no ratings';
    return r.n < results.count ? 'n = ' + r.n : '';
  }

  /* ---------- SVG helpers ---------- */
  function el(name, attrs, text) {
    var e = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // series: [{ values: {id: number|null}, kind: 'class'|'ref' }]
  function radar(series, labelFor) {
    var W = 1100, H = 840, cx = 550, cy = 430, R = 300;
    var ids = data.spoke, n = ids.length;
    var maxV = 10;
    series.forEach(function (s) { ids.forEach(function (id) { if (s.values[id] !== null && s.values[id] > maxV) maxV = Math.ceil(s.values[id]); }); });
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'radar', role: 'img' });
    var ang = function (i) { return -Math.PI / 2 + i * 2 * Math.PI / n; };
    var pt = function (i, v) { var r = R * v / maxV; return [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))]; };

    [2, 4, 6, 8, 10].forEach(function (ring) {
      var pts = ids.map(function (_, i) { return pt(i, ring).join(','); }).join(' ');
      svg.appendChild(el('polygon', { points: pts, class: 'ring' + (ring === 10 ? ' outer' : '') }));
      var p = pt(0, ring);
      svg.appendChild(el('text', { x: p[0] + 8, y: p[1] + 5, class: 'ring-label' }, String(ring)));
    });
    ids.forEach(function (_, i) { var p = pt(i, 10); svg.appendChild(el('line', { x1: cx, y1: cy, x2: p[0], y2: p[1], class: 'spoke' })); });

    series.forEach(function (s) {
      var vals = ids.map(function (id) { return s.values[id]; });
      var full = vals.every(function (v) { return v !== null; });
      if (full) {
        var d = vals.map(function (v, i) { return (i ? 'L' : 'M') + pt(i, v).join(','); }).join('') + 'Z';
        svg.appendChild(el('path', { d: d, class: 'series ' + s.kind }));
      } else {
        // Gaps: draw only between neighbors that both have values (wrapping around).
        for (var i = 0; i < n; i++) {
          var j = (i + 1) % n;
          if (vals[i] !== null && vals[j] !== null) {
            var a = pt(i, vals[i]), b = pt(j, vals[j]);
            svg.appendChild(el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: 'series-line ' + s.kind }));
          }
        }
      }
      vals.forEach(function (v, i) {
        if (v === null) return;
        var p = pt(i, v);
        if (s.kind === 'ref') svg.appendChild(el('rect', { x: p[0] - 8, y: p[1] - 8, width: 16, height: 16, class: 'marker ref' }));
        else svg.appendChild(el('circle', { cx: p[0], cy: p[1], r: 8.5, class: 'marker class' }));
      });
    });

    ids.forEach(function (id, i) {
      var a = ang(i), lr = R + 34 + (Math.sin(ang(i)) > 0.9 ? 22 : 0);   // drop the two bottom labels a little
      var x = cx + lr * Math.cos(a), y = cy + lr * Math.sin(a);
      var c = Math.cos(a), s = Math.sin(a);
      var anchor = c > 0.12 ? 'start' : c < -0.12 ? 'end' : 'middle';
      var lab = labelFor(id);
      var lines = [lab.text].concat(lab.sub ? [lab.sub] : []);
      var y0 = y + (s > 0.5 ? 14 : s < -0.5 ? -8 - (lines.length - 1) * 24 : 8 - (lines.length - 1) * 12);
      var g = el('text', { x: x, y: y0, 'text-anchor': anchor, class: 'axis-label' });
      lines.forEach(function (ln, k) {
        var ts = el('tspan', { x: x, dy: k ? 24 : 0, class: k ? 'axis-sub' : '' }, ln);
        g.appendChild(ts);
      });
      svg.appendChild(g);
    });
    return svg;
  }

  /* ---------- Frame ---------- */
  function frame(inner) {
    var tabs = STEPS.map(function (s, i) {
      return '<button class="step' + (i === ui.step ? ' on' : '') + '" data-step="' + i + '"' + (i === ui.step ? ' aria-current="step"' : '') + '>' +
        '<span class="num">' + (i + 1) + '</span>' + esc(s) + '</button>';
    }).join('');
    app.innerHTML =
      '<nav class="steps" aria-label="Activity steps">' + tabs +
        '<span class="spacer"></span>' +
        '<button class="iconbtn" data-act="prev" aria-label="Previous step">←</button>' +
        '<button class="iconbtn" data-act="next" aria-label="Next step">→</button>' +
      '</nav>' + inner;
    Array.prototype.forEach.call(app.querySelectorAll('.step'), function (b) {
      b.onclick = function () { go(Number(b.getAttribute('data-step'))); };
    });
    app.querySelector('[data-act=prev]').onclick = function () { go(ui.step - 1); };
    app.querySelector('[data-act=next]').onclick = function () { go(ui.step + 1); };
  }

  function toggles() {
    var dim = Object.keys(DIMS).map(function (k) {
      return '<button class="seg' + (ui.dim === k ? ' on' : '') + '" data-dim="' + k + '" aria-pressed="' + (ui.dim === k) + '">' + esc(DIMS[k].label) + '</button>';
    }).join('');
    return '<div class="segs" role="group" aria-label="Harm dimension">' + dim + '</div>';
  }
  function bindToggles() {
    Array.prototype.forEach.call(app.querySelectorAll('[data-dim]'), function (b) {
      b.onclick = function () { ui.dim = b.getAttribute('data-dim'); render(); };
    });
    Array.prototype.forEach.call(app.querySelectorAll('[data-view]'), function (b) {
      b.onclick = function () { ui.view = b.getAttribute('data-view'); render(); };
    });
    var rf = app.querySelector('[data-act=refresh]');
    if (rf) rf.onclick = function () { rf.disabled = true; rf.textContent = 'Updating…'; fetchResults().then(render, render); };
  }
  function footer() {
    return '<p class="meta">' + count + (count === 1 ? ' response' : ' responses') +
      (lastUpdate ? ' · updated ' + lastUpdate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '') +
      ' · <button class="linkbtn" data-act="refresh">Update results</button></p>';
  }

  /* ---------- Steps ---------- */
  function renderCollect() {
    var studentUrl = location.href.replace(/instructor\.html.*$/, '');
    frame(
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
      '</section>');
    app.querySelector('[data-act=export]').onclick = exportCsv;
    app.querySelector('[data-act=reset]').onclick = confirmReset;
    app.querySelector('[data-act=lock]').onclick = function () { setPass(''); login(); };
    paintCount();
  }

  function renderWeb() {
    var dim = ui.dim;
    var views = '<div class="segs small" role="group" aria-label="Chart type">' +
      ['web', 'bars'].map(function (v) { return '<button class="seg' + (ui.view === v ? ' on' : '') + '" data-view="' + v + '" aria-pressed="' + (ui.view === v) + '">' + (v === 'web' ? 'Web' : 'Ranked bars') + '</button>'; }).join('') + '</div>';
    var chart;
    if (ui.view === 'web') {
      var vals = {}; data.spoke.forEach(function (id) { vals[id] = classVal(id, dim); });
      chart = '<div class="chart" id="chart"></div>';
      frame(head('Class results', 'Our class harm web', DIMS[dim].label + ': class averages on the 0–10 scale') +
        '<div class="split"><div class="chart-col">' + chart + '</div><aside class="side">' + toggles() + views +
        '<div class="legend"><div><span class="key class"></span>Our class (average)</div></div>' +
        '<p class="note">' + t('Where fewer than everyone rated a substance, the number who did is shown under its name.') + '</p>' + footer() + '</aside></div>');
      document.getElementById('chart').appendChild(radar([{ values: vals, kind: 'class' }], function (id) {
        return { text: data.byId[id].short, sub: nNote(id) };
      }));
    } else {
      var ids = data.spoke.slice().sort(function (a, b) {
        var va = classVal(a, dim), vb = classVal(b, dim);
        if (va === null) return 1; if (vb === null) return -1; return vb - va;
      });
      var rows = ids.map(function (id) {
        var v = classVal(id, dim);
        var note = nNote(id);
        return '<div class="brow"><div class="bname">' + esc(data.byId[id].short) + (note ? '<span class="bsub">' + esc(note) + '</span>' : '') + '</div>' +
          '<div class="btrack">' + (v === null ? '<span class="bnone">No ratings</span>' : '<div class="bfill class" style="width:' + (v * 10) + '%"></div>') + '</div>' +
          '<div class="bval">' + fmt(v) + '</div></div>';
      }).join('');
      frame(head('Class results', 'Our class harm web', DIMS[dim].label + ': class averages, highest to lowest') +
        '<div class="split"><div class="chart-col"><div class="bars">' + rows + '<div class="bscale"><span>0</span><span>5</span><span>10</span></div></div></div>' +
        '<aside class="side">' + toggles() + views + footer() + '</aside></div>');
    }
    bindToggles();
  }

  function renderCompare() {
    var dim = ui.dim, rel = relative(dim);
    frame(head('Evidence', 'Our ratings vs. a research-informed assessment of harm', DIMS[dim].label + ': relative pattern') +
      '<div class="split"><div class="chart-col"><div class="chart" id="chart"></div></div><aside class="side">' + toggles() +
      '<div class="legend">' +
        '<div><span class="key class"></span>Our class</div>' +
        '<div><span class="key ref"></span>' + esc(data.ref.legendLabel) + '</div>' +
      '</div>' +
      '<p class="note">' + t('10 marks the highest-rated substance in each group for this comparison.') + '</p>' +
      '<p class="note">' + t('Based on published expert assessments. A dash means ' + data.ref.missingNote.toLowerCase() + '.') + '</p>' +
      footer() + '</aside></div>');
    document.getElementById('chart').appendChild(radar([
      { values: rel.ref, kind: 'ref' },
      { values: rel.cls, kind: 'class' }
    ], function (id) {
      var r = data.ref.substances[id];
      var sub = !r ? '— no published score' : (r.proxyLabel ? r.proxyLabel.toLowerCase() : '');
      return { text: data.byId[id].short, sub: sub };
    }));
    bindToggles();
  }

  function renderChallenge() {
    var dim = ui.dim, rel = relative(dim);
    var ids = data.spoke.slice().sort(function (a, b) {
      var ra = rel.ref[a], rb = rel.ref[b];
      if (ra === null && rb === null) return (rel.cls[b] || 0) - (rel.cls[a] || 0);
      if (ra === null) return 1; if (rb === null) return -1; return rb - ra;
    });
    var rows = ids.map(function (id) {
      var r = data.ref.substances[id], L = data.legal.substances[id];
      var c = rel.cls[id], f = rel.ref[id];
      return '<div class="prow">' +
        '<div class="pname">' + esc(data.byId[id].short) + (r && r.proxyLabel ? '<span class="bsub">' + esc(r.proxyLabel.toLowerCase()) + '</span>' : '') + '</div>' +
        '<div class="pbars">' +
          '<div class="ptrack">' + (f === null ? '<span class="bnone">— no published score</span>' : '<div class="bfill ref" style="width:' + Math.min(f, 10) * 10 + '%"></div>') + '</div>' +
          '<div class="ptrack thin">' + (c === null ? '' : '<div class="bfill class" style="width:' + Math.min(c, 10) * 10 + '%"></div>') + '</div>' +
        '</div>' +
        '<div class="paccess">' + L.access.map(function (a) { return '<span>' + t(a) + '</span>'; }).join('') + '</div>' +
      '</div>';
    }).join('');
    var verified = new Date(data.legal.verified + 'T12:00:00');
    frame(head('Policy', data.legal.prompt, DIMS[dim].label + ', sorted by the expert panel’s assessment') +
      '<div class="split"><div class="chart-col">' +
        '<div class="phead"><span></span><span><i class="key ref"></i>' + esc(data.ref.legendLabel) + ' <i class="key class bar"></i>Our class</span><span>Access in Hawaiʻi today</span></div>' +
        '<div class="plist">' + rows + '</div></div>' +
      '<aside class="side">' + toggles() +
        '<p class="note">' + t('Bars show the relative pattern: 10 marks the highest-rated substance in each group.') + '</p>' +
        '<p class="note">Legal status verified ' + verified.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) + '.</p>' +
        '<button class="btn secondary block" data-act="details">Federal and medical details</button>' + footer() +
      '</aside></div>');
    app.querySelector('[data-act=details]').onclick = showDetails;
    bindToggles();
  }

  function renderConnect() {
    frame('<section class="connect"><p class="eyebrow">Discussion</p><h1>' +
      t('What harm was the policy meant to prevent, what harm might it create, and who bears that harm?') + '</h1></section>');
  }

  function head(eyebrow, title, sub) {
    return '<header class="rhead"><p class="eyebrow">' + esc(eyebrow) + '</p><h1>' + t(title) + '</h1><p class="sub">' + t(sub) + '</p></header>';
  }

  function showDetails() {
    var rows = data.spoke.map(function (id) {
      var L = data.legal.substances[id];
      return '<tr><th scope="row">' + esc(data.byId[id].short) + '</th><td>' + esc(L.federal) + '</td><td>' + esc(L.medical) + '</td><td>' + esc(L.hawaii) +
        (L.pending.length ? '<div class="pending-note"><b>Pending:</b> ' + L.pending.map(esc).join('<br>') + '</div>' : '') + '</td><td>' +
        L.sources.map(function (s) { return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.title) + '</a>'; }).join('<br>') + '</td></tr>';
    }).join('');
    var wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = '<div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="dh">' +
      '<div class="modal-top"><h2 id="dh">Federal scheduling, medical use, and Hawaiʻi law</h2><button class="btn secondary" data-act="close">Close</button></div>' +
      '<div class="table-wrap"><table class="details"><thead><tr><th>Substance</th><th>Federal</th><th>Medical use</th><th>Hawaiʻi</th><th>Sources</th></tr></thead><tbody>' + rows + '</tbody></table></div></div>';
    document.body.appendChild(wrap);
    var close = function () { wrap.remove(); document.removeEventListener('keydown', onKey, true); };
    var onKey = function (e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    wrap.querySelector('[data-act=close]').onclick = close;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
  }

  /* ---------- Navigation and data ---------- */
  function render() {
    if (ui.step === 0) return renderCollect();
    if (!results || results.count === 0) {
      frame(head('Class results', 'No responses yet', 'Results appear here once students submit.') + footer());
      bindToggles();
      return;
    }
    [renderCollect, renderWeb, renderCompare, renderChallenge, renderConnect][ui.step]();
  }
  function go(step) {
    if (step < 0 || step >= STEPS.length) return;
    ui.step = step;
    if (step === 0) { startPolling(); render(); return; }
    stopPolling();
    if (step === 4) { render(); return; }
    var need = !results || results.count !== count || step === 1;
    (need ? fetchResults() : Promise.resolve()).then(render, function (err) { alert('Could not load results: ' + err.message); render(); });
  }
  function fetchResults() {
    return call('results').then(function (j) {
      results = j; count = j.count; sessionId = j.sessionId; lastUpdate = new Date();
    });
  }

  document.addEventListener('keydown', function (e) {
    if (!data || document.querySelector('.modal-backdrop') || /INPUT|TEXTAREA/.test((e.target || {}).tagName || '')) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(ui.step + 1); }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(ui.step - 1); }
  });

  /* ---------- Collecting: count, export, reset ---------- */
  function paintCount() {
    var c = document.getElementById('count');
    if (!c) return;
    c.textContent = count;
    document.getElementById('count-label').textContent = count === 1 ? 'response received' : 'responses received';
    document.getElementById('status').textContent =
      'Session ' + sessionId.slice(0, 8) + (lastUpdate ? ' · updated ' + lastUpdate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '');
  }
  function refreshCount() {
    return call('status').then(function (j) {
      count = j.count; sessionId = j.sessionId; lastUpdate = new Date(); paintCount();
    }).catch(function (err) {
      if (err.code === 'bad_passcode' || err.code === 'locked') { setPass(''); login(err.message); return; }
      var s = document.getElementById('status');
      if (s) s.textContent = 'Connection problem (' + err.message + '). Retrying…';
    });
  }
  function startPolling() { stopPolling(); refreshCount(); pollTimer = setInterval(refreshCount, 4000); }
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
    var goBtn = wrap.querySelector('[data-act=go]');
    input.focus();
    input.oninput = function () { goBtn.disabled = input.value.trim() !== 'RESET'; };
    wrap.querySelector('[data-act=cancel]').onclick = function () { wrap.remove(); };
    goBtn.onclick = function () {
      goBtn.disabled = true; goBtn.textContent = 'Resetting…';
      call('reset', { confirm: 'RESET' }).then(function (j) {
        sessionId = j.sessionId; count = 0; results = null; wrap.remove(); paintCount(); refreshCount();
      }).catch(function (err) { alert('Reset failed: ' + err.message); wrap.remove(); });
    };
  }

  /* ---------- Login ---------- */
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
      start().catch(function (err) {
        setPass('');
        login(err.code === 'bad_passcode' ? 'That passcode didn’t work.' : (err.message || 'Could not connect.'));
      });
    };
  }
  function start() {
    return Promise.all([call('verify'), loadData()]).then(function (a) {
      sessionId = a[0].sessionId; ui.step = 0; startPolling(); render();
    });
  }

  if (!API || /PASTE_YOUR/.test(API)) {
    app.innerHTML = '<section class="card"><h1 class="title">Setup needed</h1><p>Add your Apps Script web app URL to config.js.</p></section>';
  } else if (pass()) {
    start().catch(function () { setPass(''); login(); });
  } else {
    login();
  }
})();
