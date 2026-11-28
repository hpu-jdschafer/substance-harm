/* PH3020 · Which substances do the most harm? · Instructor view
   Step 0: collecting (live count, CSV export, reset).
   Steps 1–6: projector reveal, drawn on a fixed 1920×1080 stage that scales to the screen.
   Every value is joined by substance id, never by label or array position.
   Every backend action is checked against the passcode by Apps Script.
   The passcode is kept only in this browser tab's sessionStorage. */
(function () {
  'use strict';

  var API = window.HARM_API;
  var PASS_KEY = 'ph3020-harm-instructor';
  var app = document.getElementById('app');
  var SVGNS = 'http://www.w3.org/2000/svg';

  var BLUE = '#1C5FC4', GREEN = '#23873F', PURPLE = '#7A4CA8';
  var BLUE_LIGHT = '#719BD9', GREEN_LIGHT = '#75AD85';   // class averages: lighter than the estimates

  var SCREENS = [
    null,
    { title: 'Our class: <em>harm to the user</em>', bar: 'navy', series: [['class', 'user']], panel: 'classOnly', dim: 'user',
      prompt: ['What stands out?', 'Which substances did we rate highest? Lowest? Why?'] },
    { title: 'Harm to the user: <em>our class vs. evidence-informed estimates</em>', bar: 'navy', series: [['class', 'user'], ['est', 'user']], panel: 'gap', dim: 'user', foot: true },
    { title: 'Our class: <em>harm to society</em>', bar: 'green', series: [['class', 'society']], panel: 'classOnly', dim: 'society',
      prompt: ['What changes when we consider harm to society rather than harm to the user?'] },
    { title: 'Harm to society: <em>our class vs. evidence-informed estimates</em>', bar: 'green', series: [['class', 'society'], ['est', 'society']], panel: 'gap', dim: 'society', foot: true },
    { title: 'Comparing harm to the user <em>and harm to society</em>', bar: 'navy', series: [['est', 'user'], ['est', 'society']], panel: 'both', foot: true,
      prompt: ['Are the substances that cause the most harm to users also the ones that cause the most harm to society?'] },
    { title: 'Harm vs. <em>Hawaiʻi drug law</em>', bar: 'navy', series: [['est', 'user'], ['est', 'society']], panel: 'law', policy: true, foot: true,
      prompt: ['If our drug laws were based solely on harm, would they look the way they do today?'] }
  ];
  var LAST = SCREENS.length - 1;

  var ui = { step: 0, prev: 0 };
  var data = null;          // { byId, survey, spokes, bench }
  var results = null;       // from Apps Script 'results'
  var count = 0, sessionId = '', lastUpdate = null, pollTimer = null;

  /* ---------- Utilities ---------- */
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function t(s) { return esc(s).replace(/ (\S+)$/, '&nbsp;$1'); }   // no orphaned last word
  function signed(v) {
    if (v === 0) return '0.0';
    return (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1);
  }
  function pass() { try { return sessionStorage.getItem(PASS_KEY) || ''; } catch (e) { return ''; } }
  function setPass(p) { try { if (p) sessionStorage.setItem(PASS_KEY, p); else sessionStorage.removeItem(PASS_KEY); } catch (e) {} }

  function call(action, extra) {
    var payload = { action: action, passcode: pass() };
    Object.keys(extra || {}).forEach(function (k) { payload[k] = extra[k]; });
    var timer;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () { var e = new Error('The server took too long to respond.'); e.code = 'timeout'; reject(e); }, 20000);
    });
    return Promise.race([fetch(API, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); }), timeout]).then(function (j) {
      clearTimeout(timer);
      if (!j.ok) { var e = new Error(j.message || j.error); e.code = j.error; throw e; }
      return j;
    }, function (err) { clearTimeout(timer); throw err; });
  }

  function loadData() {
    if (data) return Promise.resolve(data);
    var get = function (f) { return fetch('data/' + f + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.json(); }); };
    return Promise.all([get('substances.json'), get('benchmark.json')]).then(function (a) {
      var byId = {};
      a[0].substances.forEach(function (s) { byId[s.id] = s; });
      var survey = a[0].surveyOrder.slice();
      var bench = a[1];
      survey.forEach(function (id) {
        if (!bench.values[id]) throw new Error('No benchmark for ' + id);
      });
      // Spokes: clockwise from 12 o'clock, highest evidence-informed harm to the user first.
      // Ties keep the student survey order.
      var spokes = survey.slice().sort(function (x, y) {
        var d = bench.values[y].user - bench.values[x].user;
        return d !== 0 ? d : survey.indexOf(x) - survey.indexOf(y);
      });
      data = { byId: byId, survey: survey, spokes: spokes, bench: bench };
      return data;
    });
  }

  /* ---------- Numbers ---------- */
  function classVal(id, dim) {
    var r = results && results.substances && results.substances[id];
    if (!r || !r.n) return null;
    var v = dim === 'user' ? r.user : r.others;
    return typeof v === 'number' ? v : null;
  }
  function estVal(id, dim) { return data.bench.values[id][dim]; }
  // Rounded to 0.1 once, so bar length, direction, label, and sort all agree.
  function gap(id, dim) {
    var c = classVal(id, dim);
    if (c === null) return null;
    var g = Math.round((c - estVal(id, dim)) * 10) / 10;
    return g === 0 ? 0 : g;
  }
  // One symmetric range for both perception-gap charts, wide enough for every gap.
  function gapRange() {
    var m = 0;
    data.spokes.forEach(function (id) {
      ['user', 'society'].forEach(function (d) { var g = gap(id, d); if (g !== null) m = Math.max(m, Math.abs(g)); });
    });
    return Math.max(2, Math.ceil(m));
  }

  /* ---------- SVG helpers ---------- */
  function el(name, attrs, text) {
    var e = document.createElementNS(SVGNS, name);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function labelLines(label) {
    var i = label.indexOf(' (');
    if (i > 0) return [{ t: label.slice(0, i), cls: 'lab' }, { t: label.slice(i + 1), cls: 'lab-sub' }];
    if (label.length > 13 && label.indexOf(' ') > 0 && label.indexOf('/') === -1) {
      var j = label.indexOf(' ');
      return [{ t: label.slice(0, j), cls: 'lab' }, { t: label.slice(j + 1), cls: 'lab' }];
    }
    return [{ t: label, cls: 'lab' }];
  }

  // Fixed geometry: the chart never moves, rotates, or rescales between screens.
  var G = { W: 1100, H: 930, cx: 556, cy: 440, R: 305 };
  var LINE_H = { lab: 31, 'lab-sub': 27, tag: 24 };

  function radar(scr, fresh) {
    var ids = data.spokes, n = ids.length, cx = G.cx, cy = G.cy, R = G.R;
    var svg = el('svg', { viewBox: '0 0 ' + G.W + ' ' + G.H, class: 'radar', role: 'img', 'aria-label': 'Radar chart of 15 substances' });
    var ang = function (i) { return -Math.PI / 2 + i * 2 * Math.PI / n; };
    var pt = function (i, v) { var r = R * v / 10; return [cx + r * Math.cos(ang(i)), cy + r * Math.sin(ang(i))]; };

    // Hawaiʻi law: one wedge per substance (categories, so no slanted edges between neighbors)
    if (scr.policy) {
      var g = el('g', { class: 'policy' + (fresh ? ' fresh' : '') });
      var hw = Math.PI / n;
      ids.forEach(function (id, i) {
        var r = R * data.bench.values[id].law / 10, a0 = ang(i) - hw, a1 = ang(i) + hw;
        var x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0), x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
        g.appendChild(el('path', { d: 'M' + cx + ',' + cy + 'L' + x0 + ',' + y0 + 'A' + r + ',' + r + ' 0 0 1 ' + x1 + ',' + y1 + 'Z', class: 'sector' }));
        g.appendChild(el('path', { d: 'M' + x0 + ',' + y0 + 'A' + r + ',' + r + ' 0 0 1 ' + x1 + ',' + y1, class: 'sector-edge' }));
        g.appendChild(el('line', { x1: cx, y1: cy, x2: x0, y2: y0, class: 'sector-side' }));
      });
      svg.appendChild(g);
    }

    // Grid
    [2, 4, 6, 8, 10].forEach(function (ring) {
      svg.appendChild(el('circle', { cx: cx, cy: cy, r: R * ring / 10, class: 'ring' + (ring === 10 ? ' outer' : '') }));
    });
    ids.forEach(function (_, i) { var p = pt(i, 10); svg.appendChild(el('line', { x1: cx, y1: cy, x2: p[0], y2: p[1], class: 'spoke' })); });
    // Scale numbers sit between the first two spokes, where no data line runs close to them
    var ta = -Math.PI / 2 + Math.PI / n;
    [2, 4, 6, 8, 10].forEach(function (ring) {
      var r = R * ring / 10;
      svg.appendChild(el('text', { x: cx + r * Math.cos(ta) + 6, y: cy + r * Math.sin(ta) + 7, class: 'ring-label' }, String(ring)));
    });

    // Data series
    var both = scr.series.length === 2 && scr.series[0][0] === 'est' && scr.series[1][0] === 'est';
    scr.series.forEach(function (s, k) {
      var kind = s[0], dim = s[1];
      var isNew = fresh && isNewSeries(kind, dim);
      var g = el('g', { class: 'series ' + kind + ' ' + dim + (isNew ? ' fresh' : '') });
      var vals = ids.map(function (id) { return kind === 'est' ? estVal(id, dim) : classVal(id, dim); });
      for (var i = 0; i < n; i++) {
        var j = (i + 1) % n;
        if (vals[i] === null || vals[j] === null) continue;
        var a = pt(i, vals[i]), b = pt(j, vals[j]);
        g.appendChild(el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: 'seg' }));
      }
      vals.forEach(function (v, i) {
        if (v === null) return;
        var p = pt(i, v);
        // Where both harm lines meet at one value, the inner green marker keeps the blue one visible.
        // Hollow class rings are larger than the filled estimate dots, so a dot stays visible inside a ring
        // when the two values match.
        var r = kind === 'class' ? 13 : (both ? (k === 0 ? 12 : 8) : 8.5);
        g.appendChild(el('circle', { cx: p[0], cy: p[1], r: r, class: 'mk' }));
      });
      svg.appendChild(g);
    });

    // Labels: space for the law tag is reserved on every screen, so names never move.
    ids.forEach(function (id, i) {
      var a = ang(i), c = Math.cos(a), s = Math.sin(a);
      var lr = R + 26 + (s > 0.9 ? 14 : 0) + (i === 0 ? 4 : 0);
      var x = cx + lr * c, y = cy + lr * s;
      var anchor = c > 0.15 ? 'start' : c < -0.15 ? 'end' : 'middle';
      var lines = labelLines(data.byId[id].chartLabel);
      var tags = data.bench.values[id].lawTag || [];
      var all = lines.concat(tags.map(function (tg) { return { t: tg, cls: 'tag' }; }));
      var h = all.reduce(function (sum, l) { return sum + LINE_H[l.cls]; }, 0);
      // Labels near the top or bottom stack away from the chart; all others center on their spoke.
      var top = s > 0.85 ? y + 6 : (s < -0.85 ? y - h - 2 : y - h / 2);
      var yy = top;
      all.forEach(function (l) {
        yy += LINE_H[l.cls];
        var show = l.cls !== 'tag' || scr.policy;
        if (!show) return;
        svg.appendChild(el('text', { x: x, y: yy - 6, 'text-anchor': anchor, 'data-id': id, class: l.cls + (l.cls === 'tag' && fresh ? ' fresh' : '') }, l.t));
      });
    });
    return svg;
  }

  // Which series are new on this screen compared with the previous one (for the fade-in)
  function isNewSeries(kind, dim) {
    var prev = SCREENS[ui.prev];
    if (!prev || ui.prev !== ui.step - 1) return false;
    return !prev.series.some(function (s) { return s[0] === kind && s[1] === dim; });
  }

  /* ---------- Panel pieces ---------- */
  function keyHTML(kind, color, label) {
    var sw = kind === 'class'
      ? '<svg width="76" height="30" aria-hidden="true"><line x1="4" y1="15" x2="72" y2="15" stroke="' + color + '" stroke-width="5.5" stroke-linecap="round" stroke-dasharray="0.1 11"/><circle cx="38" cy="15" r="11" fill="#fff" stroke="' + color + '" stroke-width="4.5"/></svg>'
      : '<svg width="76" height="28" aria-hidden="true"><line x1="4" y1="14" x2="72" y2="14" stroke="' + color + '" stroke-width="5"/><circle cx="38" cy="14" r="9" fill="' + color + '"/></svg>';
    return '<div class="key">' + sw + '<span>' + esc(label) + '</span></div>';
  }
  function wedgeSwatch(v) {
    var r = 8 + 30 * v / 10;   // radius grows with restrictiveness
    return '<svg width="48" height="44" aria-hidden="true"><path d="M4,40 L4,' + (40 - r) + ' A' + r + ',' + r + ' 0 0 1 ' + (4 + r) + ',40 Z" fill="' + PURPLE + '" fill-opacity="0.23" stroke="' + PURPLE + '" stroke-width="2.5"/></svg>';
  }

  function gapBars(dim, fresh) {
    var color = dim === 'user' ? BLUE : GREEN;
    var range = gapRange();
    var rows = data.spokes.filter(function (id) { return gap(id, dim) !== null; })
      .sort(function (a, b) { return gap(a, dim) - gap(b, dim) || data.survey.indexOf(a) - data.survey.indexOf(b); });
    // Long labels put their parenthetical on a second, smaller line, which frees width for the bars.
    var W = 790, labelW = 250, plotL = labelW + 16, plotR = W - 6, mid = (plotL + plotR) / 2, half = (plotR - plotL) / 2 - 64;
    var top = 40, rowH = 44, H = top + rows.length * rowH + 44;
    var o = ['<svg class="gap" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="Perception gap by substance">'];
    o.push('<text x="' + (mid - 14) + '" y="22" text-anchor="end" class="dir">Rated lower</text>');
    o.push('<text x="' + (mid + 14) + '" y="22" class="dir">Rated higher</text>');
    rows.forEach(function (id, j) {
      var g = gap(id, dim), y = top + j * rowH + rowH / 2;
      var label = data.byId[id].chartLabel, cut = label.indexOf(' (');
      if (cut > 0 && label.length > 20) {
        o.push('<text x="' + labelW + '" y="' + (y - 2) + '" text-anchor="end" class="blab">' + esc(label.slice(0, cut)) + '</text>');
        o.push('<text x="' + labelW + '" y="' + (y + 17) + '" text-anchor="end" class="blab-sub">' + esc(label.slice(cut + 1)) + '</text>');
      } else {
        o.push('<text x="' + labelW + '" y="' + (y + 8) + '" text-anchor="end" class="blab">' + esc(label) + '</text>');
      }
      var w = Math.abs(g) / range * half;
      if (g !== 0) o.push('<rect x="' + (g > 0 ? mid : mid - w).toFixed(1) + '" y="' + (y - 14) + '" width="' + w.toFixed(1) + '" height="28" rx="4" fill="' + color + '"/>');
      var tx = g < 0 ? mid - w - 10 : mid + w + 10;
      o.push('<text x="' + tx.toFixed(1) + '" y="' + (y + 8) + '" text-anchor="' + (g < 0 ? 'end' : 'start') + '" class="bval">' + signed(g) + '</text>');
    });
    var axisY = top + rows.length * rowH + 4;
    o.push('<line x1="' + mid + '" y1="' + (top - 6) + '" x2="' + mid + '" y2="' + axisY + '" class="zero"/>');
    [-range, -range / 2, 0, range / 2, range].forEach(function (v) {
      var x = mid + v / range * half;
      o.push('<text x="' + x.toFixed(1) + '" y="' + (axisY + 26) + '" text-anchor="middle" class="tick">' + (v === 0 ? '0' : (v > 0 ? '+' : '−') + String(Math.abs(v))) + '</text>');
    });
    o.push('</svg>');
    return '<div class="gapbox' + (fresh ? ' fresh' : '') + '"><h2>Perception gap</h2><p class="gsub">Class average − evidence-informed estimate</p>' + o.join('') + '</div>';
  }

  function promptHTML(p) {
    if (!p) return '';
    return '<div class="prompt">' + (p.length > 1 ? '<h2>' + t(p[0]) + '</h2><p>' + t(p[1]) + '</p>' : '<p class="solo">' + t(p[0]) + '</p>') + '</div>';
  }

  function panelHTML(scr, fresh) {
    var color = scr.dim === 'society' ? GREEN : BLUE;
    var light = scr.dim === 'society' ? GREEN_LIGHT : BLUE_LIGHT;
    if (scr.panel === 'classOnly') {
      return '<div class="keys">' + keyHTML('class', light, 'Our class average') + '</div>' +
        '<p class="scale-note">0 = No harm · 10 = Extreme harm</p>' + promptHTML(scr.prompt);
    }
    if (scr.panel === 'gap') {
      return '<div class="keys row">' + keyHTML('class', light, 'Our class average') + keyHTML('est', color, 'Evidence-informed estimate') + '</div>' +
        gapBars(scr.dim, fresh);
    }
    var keys = '<div class="keys">' + keyHTML('est', BLUE, 'Harm to the user') + keyHTML('est', GREEN, 'Harm to society') + '</div>';
    if (scr.panel === 'both') {
      return keys + '<p class="scale-note">' + t('Each domain uses its own relative harm scale, from 0 to 10.') + '</p>' + promptHTML(scr.prompt);
    }
    var tiers = data.bench.lawTiers.map(function (tr) {
      return '<div class="tier">' + wedgeSwatch(tr.value) + '<b>' + tr.value + '</b><span>' + t(tr.label) + '</span></div>';
    }).join('');
    return keys +
      '<div class="law' + (fresh ? ' fresh' : '') + '"><h2>Hawaiʻi drug law</h2><p class="law-sub">Relative legal restrictiveness</p>' + tiers +
      '<p class="law-note">' + t(data.bench.lawNote) + '</p></div>' + promptHTML(scr.prompt);
  }

  /* ---------- Stage ---------- */
  function renderStage() {
    var scr = SCREENS[ui.step];
    var fresh = ui.prev === ui.step - 1;
    var foot = scr.foot ? t(data.bench.footnote) : '';
    app.innerHTML =
      '<div class="stage-wrap"><div class="stage" id="stage">' +
        '<header class="sbar ' + scr.bar + '"><h1>' + scr.title + '</h1></header>' +
        '<div class="chart" id="chart"></div>' +
        '<aside class="panel">' + panelHTML(scr, fresh) + '</aside>' +
        '<footer class="sfoot"><p class="fn">' + foot + '</p>' +
          '<nav class="snav" aria-label="Reveal steps">' +
            (scr.series.some(function (x) { return x[0] === 'class'; }) ? '<span class="n">' + results.count + (results.count === 1 ? ' response' : ' responses') + '</span>' : '') +
            '<button data-act="home" title="Back to the response count">Exit results</button>' +
            '<button data-act="prev" aria-label="Previous screen">‹</button>' +
            '<span>' + ui.step + ' of ' + LAST + '</span>' +
            '<button data-act="next" aria-label="Next screen"' + (ui.step === LAST ? ' disabled' : '') + '>›</button>' +
          '</nav></footer>' +
      '</div></div>';
    document.getElementById('chart').appendChild(radar(scr, fresh));
    app.querySelector('[data-act=home]').onclick = function () { go(0); };
    app.querySelector('[data-act=prev]').onclick = function () { go(ui.step - 1); };
    app.querySelector('[data-act=next]').onclick = function () { go(ui.step + 1); };
    fitStage();
  }
  function fitStage() {
    var st = document.getElementById('stage');
    if (!st) return;
    var s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    st.style.transform = 'translate(' + ((window.innerWidth - 1920 * s) / 2) + 'px,' + ((window.innerHeight - 1080 * s) / 2) + 'px) scale(' + s + ')';
  }
  window.addEventListener('resize', fitStage);

  function renderEmpty() {
    app.innerHTML = '<section class="collect"><h1 class="empty-title">No responses yet</h1>' +
      '<p class="join">Class results appear here once students submit.</p>' +
      '<div class="toolbar"><button class="btn secondary" data-act="home">Back to responses</button></div></section>';
    app.querySelector('[data-act=home]').onclick = function () { go(0); };
  }

  /* ---------- Navigation and data ---------- */
  function render() {
    document.body.classList.toggle('staged', ui.step > 0);
    if (ui.step === 0) return renderCollect();
    if (!results || !results.count) return renderEmpty();
    renderStage();
  }
  function go(step) {
    if (step < 0 || step > LAST) return;
    ui.prev = ui.step; ui.step = step;
    if (step === 0) { startPolling(); render(); return; }
    stopPolling();
    // One snapshot of class results is used for all six screens; it is refreshed when leaving the
    // collecting screen.
    if (results && ui.prev !== 0) { render(); return; }
    renderLoading();
    fetchResults().then(render, function (err) {
      if (err.code === 'bad_passcode' || err.code === 'locked') { setPass(''); login(err.message); return; }
      renderLoadError(err, step);
    });
  }
  function renderLoading() {
    document.body.classList.remove('staged');
    app.innerHTML = '<section class="collect"><h1 class="empty-title">Loading class results…</h1></section>';
  }
  function renderLoadError(err, step) {
    document.body.classList.remove('staged');
    app.innerHTML = '<section class="collect"><h1 class="empty-title">Couldn’t load class results</h1>' +
      '<p class="join">' + esc(err.message || 'Connection problem.') + ' Check the connection and try again.</p>' +
      '<div class="toolbar"><button class="btn" data-act="retry">Try again</button>' +
      '<button class="btn secondary" data-act="home">Back to responses</button></div></section>';
    app.querySelector('[data-act=retry]').onclick = function () { ui.step = 0; go(step); };
    app.querySelector('[data-act=home]').onclick = function () { go(0); };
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
  function renderCollect() {
    var studentUrl = window.STUDENT_URL || location.href.replace(/instructor\.html.*$/, '');
    app.innerHTML =
      '<section class="collect two">' +
        '<div class="collect-count">' +
          '<div class="count" id="count" aria-live="polite">' + count + '</div>' +
          '<div class="count-label" id="count-label">' + (count === 1 ? 'response received' : 'responses received') + '</div>' +
        '</div>' +
        '<div class="collect-join">' +
          '<img class="qr" src="assets/student-qr.svg" alt="QR code for ' + esc(studentUrl) + '">' +
          '<p class="join">Scan or go to<br><strong>' + esc(studentUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')) + '</strong></p>' +
        '</div>' +
      '</section>' +
      '<div class="toolbar">' +
        '<button class="btn" data-act="reveal">Show class results</button>' +
        '<button class="btn secondary" data-act="export">Download CSV</button>' +
        '<button class="btn secondary" data-act="reset">Reset responses…</button>' +
        '<button class="btn secondary" data-act="lock">Sign out</button>' +
      '</div>' +
      '<p class="status-line" id="status"></p>' +
      '<p class="status-line">Use the arrow keys or a presentation clicker to move through the six results screens.</p>';
    app.querySelector('[data-act=reveal]').onclick = function () { go(1); };
    app.querySelector('[data-act=export]').onclick = exportCsv;
    app.querySelector('[data-act=reset]').onclick = confirmReset;
    app.querySelector('[data-act=lock]').onclick = function () { setPass(''); login(); };
    paintCount();
  }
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
      if (j.sessionId !== sessionId) results = null;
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
    document.body.classList.remove('staged');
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
      sessionId = a[0].sessionId; ui.step = 0; ui.prev = 0; startPolling(); render();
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
