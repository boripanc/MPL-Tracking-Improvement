'use strict';

var STATUSES = ['Open', 'In Progress', 'Monitoring', 'Resolved'];
var NL = String.fromCharCode(10);
var S = { tab: 'dash', meta: { flows: [], categories: [], analyses: [] }, ef: blankFilter(), kst: '', charts: {}, cache: {} };

function $(s, r) { return (r || document).querySelector(s); }
function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
function esc(s) { return s == null ? '' : String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function fmt(n) { return Number(n || 0).toLocaleString(); }
function pct(a, b) { return b ? Math.round(a * 100 / b) + '%' : '–'; }
function dt(s) { return s ? new Date(s).toLocaleString(undefined, { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
function dtFull(s) { return s ? new Date(s).toLocaleString() : ''; }
function short(s, n) { s = s || ''; return s.length > n ? s.slice(0, n) + '…' : s; }
function pill(s, cls) { return '<span class="pill ' + esc(cls || String(s || 'none').replace(/ /g, '')) + '">' + esc(s || 'None') + '</span>'; }
function initials(u) { var p = String(u || '').split('@')[0].split(/[._\s-]+/).filter(Boolean); return p.length > 1 ? p[0][0] + p[1][0] : (p[0] || '').slice(0, 2); }
function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
function blankFilter(o) { return Object.assign({ flow: '', status: '', category: '', analysis: '', q: '', offset: 0 }, o || {}); }
function opts(list, sel) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(sel) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join(''); }

function rangeParams() {
  var h = { '24h': 24, '7d': 168, '30d': 720, '90d': 2160 }[$('#range').value] || 168;
  var tz = 'Asia/Bangkok';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz; } catch (e) {}
  return { from: new Date(Date.now() - h * 3600000).toISOString(), to: new Date(Date.now() + 60000).toISOString(), tz: tz };
}
function request(method, path, body) {
  var opts = { method: method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  return fetch(path, opts).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      // Session ended (idle, signed out elsewhere, server restarted): back to the login page, then here again.
      if (r.status === 401 && j.login) { window.location.href = 'login?expired=1&next=' + encodeURIComponent(window.location.pathname + window.location.search); return new Promise(function () {}); }
      if (!r.ok) { var e = new Error(j.error || ('Server returned HTTP ' + r.status)); e.connect = !!j.connect; throw e; }
      return j;
    });
  });
}
function get(path, params) {
  var qs = new URLSearchParams();
  Object.keys(params || {}).forEach(function (k) { var v = params[k]; if (v !== undefined && v !== null && v !== '') qs.set(k, v); });
  var s = qs.toString();
  return request('GET', path + (s ? '?' + s : ''));
}
function withRange(params) { return Object.assign(rangeParams(), params || {}); }
var toastTimer;
function toast(m, bad) { var t = $('#toast'); t.textContent = m; t.className = 'toast on' + (bad ? ' bad' : ''); clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'toast'; }, bad ? 7000 : 2500); }
function fail(e) { toast((e && e.message) || String(e), true); }

function show(tab) {
  S.tab = tab;
  $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.t === tab); });
  ['dash', 'errors', 'known', 'cats', 'tickets', 'certs', 'pgp', 'secmat', 'locks', 'queues'].forEach(function (t) { $('#v-' + t).hidden = t !== tab; });
  syncRangeVisibility();
  window.scrollTo(0, 0);
  return load();
}
function load() {
  var loaders = { dash: loadDash, errors: loadErrors, known: loadKnown, cats: loadCats, tickets: loadTickets, certs: loadCerts, pgp: loadPgp, secmat: loadSecmat, locks: loadLocks, queues: loadQueues };
  if (!loaders[S.tab]) return show('dash'); // unknown menu: fall back to the dashboard instead of failing
  return loaders[S.tab]().catch(fail);
}
function loadMeta() {
  return get('api/meta').then(function (m) {
    S.meta = m;
    var me = $('#me');
    if (me) { me.hidden = !m.user || m.authDisabled; $('#me-name').textContent = m.user || ''; $('#me-av').textContent = initials(m.user); }
    $('#polled').textContent = m.lastPolled ? 'Data polled ' + dt(m.lastPolled) : '';
    $('#tabs button[data-t="certs"]').hidden = false;
    if (!S.cache.certs) {
      // Fill the menu badge in the background (from the database); problems are shown on the Certificates screen.
      get('api/certificates').then(function (d) { if (d.enabled) { S.cache.certs = d; setCertBadge(d.summary); } }).catch(function () {});
    }
    // PGP, lock and queue badges, from the database.
    if (S.tab !== 'pgp') get('api/pgp-keys').then(function (d) { if (d.enabled) setPgpBadge(d.summary); }).catch(function () {});
    if (S.tab !== 'secmat') get('api/security-material').then(function (d) { if (d.enabled) setSecmatBadge(d.summary); }).catch(function () {});
    if (S.tab !== 'locks') get('api/locks').then(function (d) { setRuntimeBadges('locks', d); }).catch(function () {});
    if (S.tab !== 'queues') get('api/queues').then(function (d) { setRuntimeBadges('queues', d); }).catch(function () {});
    if (S.tab !== 'tickets') get('api/tickets/pulse', withRange({ groups: tkGroupParam() })).then(setTicketBadge).catch(function () {});
  });
}
function refreshAll() {
  S.cache.known = null;
  if (S.tab === 'certs') return loadCerts().catch(fail);
  if (S.tab === 'pgp') return loadPgp().catch(fail);
  if (S.tab === 'secmat') return loadSecmat().catch(fail);
  if (S.tab === 'locks') return loadLocks().catch(fail);
  if (S.tab === 'queues') return loadQueues().catch(fail);
  return loadMeta().then(load).catch(fail);
}

/* ---------- Dashboard ---------- */
function kpi(l, v, s, cls) { return '<div class="card kpi ' + (cls || '') + '"><div class="l">' + esc(l) + '</div><div class="v">' + v + '</div><div class="s">' + esc(s || '') + '</div></div>'; }
function loadDash() {
  var v = $('#v-dash');
  if (!v.innerHTML) v.innerHTML = '<div class="empty">Loading…</div>';
  return get('api/dashboard', withRange()).then(function (d) {
    var k = d.kpi;
    v.innerHTML =
      '<div class="grid kpis">' +
        kpi('Errors', fmt(k.total), fmt(k.failed) + ' failed · ' + fmt(k.escalated) + ' escalated' + (k.retry ? ' · ' + fmt(k.retry) + ' retry' : '')) +
        kpi('Business messages', fmt(k.correlations), 'unique correlation IDs') +
        kpi('Affected iFlows', fmt(k.flows), 'with at least one error') +
        kpi('Categorized', pct(k.categorized, k.total), fmt(k.categorized) + ' of ' + fmt(k.total) + ' errors') +
        kpi('Known root cause', pct(k.known, k.total), fmt(k.known) + ' match a known error') +
        kpi('Needs analysis', fmt(k.unknown), 'no known root cause yet', k.unknown ? 'alert' : '') +
      '</div>' +
      '<div class="grid two mt">' +
        '<div class="card"><h2>Errors over time <small>known root cause vs. needs analysis</small></h2><div class="ch"><canvas id="c-series"></canvas></div></div>' +
        '<div class="card"><h2>By category <small>click a bar to see the errors</small></h2><div class="ch"><canvas id="c-cat"></canvas></div></div>' +
      '</div>' +
      '<div class="card mt"><h2>Top error patterns without a known root cause <small>record the root cause and solution, or create a category</small></h2><div class="scroll">' + unknownTable(d.topUnknown) + '</div></div>' +
      '<div class="grid half mt">' +
        '<div class="card"><h2>Top iFlows <small>click to see the errors</small></h2><div class="scroll">' + flowTable(d.byFlow) + '</div></div>' +
        '<div class="card"><h2>Unresolved known errors <small>hits in selected period</small></h2><div class="scroll">' + openTable(d.openIssues) + '</div></div>' +
      '</div>';
    drawDash(d);
    bindDash(d);
  });
}
function unknownTable(rows) {
  if (!rows.length) return '<div class="empty">Every error in this period matches a known error.</div>';
  return '<table><thead><tr><th>iFlow</th><th>Latest error text</th><th>Category</th><th class="num">Count</th><th>Last seen</th><th></th></tr></thead><tbody>' +
    rows.map(function (r, i) {
      return '<tr><td>' + esc(r.flow) + '</td><td class="mono">' + (r.sample ? esc(short(r.sample, 220)) : '<span class="muted">(no error text)</span>') + '</td><td>' + (r.category ? esc(r.category) : '<span class="muted">Uncategorized</span>') + '</td><td class="num">' + fmt(r.n) + '</td><td class="nowrap">' + dt(r.last_seen) + '</td>' +
        '<td class="nowrap"><button class="btn sm pri" data-an="' + i + '">Analyze</button> ' + (r.category ? '' : '<button class="btn sm" data-ca="' + i + '">Categorize</button> ') + '<button class="btn sm" data-vw="' + i + '">View</button></td></tr>';
    }).join('') + '</tbody></table>';
}
function flowTable(rows) {
  if (!rows.length) return '<div class="empty">No errors in this period.</div>';
  var max = Math.max.apply(null, rows.map(function (r) { return r.n; }));
  return '<table><thead><tr><th>iFlow</th><th class="num">Errors</th><th></th><th class="num">Needs analysis</th><th>Last seen</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr class="click" data-flow="' + esc(r.flow) + '"><td>' + esc(r.flow) + (r.package ? '<div class="muted small">' + esc(r.package) + '</div>' : '') + '</td><td class="num">' + fmt(r.n) + '</td><td><div class="bar"><i style="width:' + Math.round(r.n * 100 / max) + '%"></i></div></td><td class="num">' + (r.unknown ? '<b class="bad">' + fmt(r.unknown) + '</b>' : '0') + '</td><td class="nowrap">' + dt(r.last_seen) + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function openTable(rows) {
  if (!rows.length) return '<div class="empty">No unresolved known errors.</div>';
  return '<table><thead><tr><th>Root cause</th><th>iFlow</th><th>Status</th><th class="num">Hits</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr class="click" data-ea="' + r.ea_id + '"><td>' + esc(r.rootcause || '(no root cause yet)') + '</td><td class="small">' + esc(r.flow || 'Any iFlow') + '</td><td>' + pill(r.status) + '</td><td class="num">' + fmt(r.n) + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function chart(id, cfg) {
  if (S.charts[id]) { S.charts[id].destroy(); delete S.charts[id]; }
  var el = document.getElementById(id);
  if (!el || !window.Chart) return;
  S.charts[id] = new Chart(el, cfg);
}
function drawDash(d) {
  if (!window.Chart) return;
  var grid = css('--line');
  Chart.defaults.color = css('--muted');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  var unit = d.range.unit;
  var labels = d.series.map(function (p) { var x = p.bucket, dd = x.slice(8, 10) + '/' + x.slice(5, 7); return unit === 'hour' ? dd + ' ' + x.slice(11, 16) : dd; });
  chart('c-series', {
    type: 'bar',
    data: { labels: labels, datasets: [
      { label: 'Known root cause', data: d.series.map(function (p) { return p.known; }), backgroundColor: css('--accent'), stack: 's', borderRadius: 2 },
      { label: 'Needs analysis', data: d.series.map(function (p) { return p.unknown; }), backgroundColor: css('--bad'), stack: 's', borderRadius: 2 }
    ] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } }, scales: { x: { stacked: true, grid: { display: false } }, y: { stacked: true, beginAtZero: true, grid: { color: grid }, ticks: { precision: 0 } } } }
  });
  var cats = d.byCategory;
  chart('c-cat', {
    type: 'bar',
    data: { labels: cats.map(function (c) { return c.name; }), datasets: [{ data: cats.map(function (c) { return c.n; }), backgroundColor: cats.map(function (c) { return c.error_id == null ? css('--muted') : css('--accent'); }), borderRadius: 2 }] },
    options: {
      indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } },
      scales: { x: { beginAtZero: true, grid: { color: grid }, ticks: { precision: 0 } }, y: { grid: { display: false } } },
      onHover: function (ev, els) { ev.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
      onClick: function (ev, els) { if (!els.length) return; var c = cats[els[0].index]; S.ef = blankFilter({ category: c.error_id == null ? '__none' : String(c.error_id) }); show('errors'); }
    }
  });
}
function bindDash(d) {
  var v = $('#v-dash');
  $$('[data-an]', v).forEach(function (b) { b.onclick = function () { var r = d.topUnknown[+b.dataset.an]; openAnalysis({ integration_flow_name: r.flow, errormessage: suggestPattern(r.sample), status: 'Open' }); }; });
  $$('[data-ca]', v).forEach(function (b) { b.onclick = function () { var r = d.topUnknown[+b.dataset.ca]; openCategory({ category_expression: suggestRegex(r.sample) }); }; });
  $$('[data-vw]', v).forEach(function (b) { b.onclick = function () { var r = d.topUnknown[+b.dataset.vw]; S.ef = blankFilter({ flow: r.flow, analysis: '__none' }); show('errors'); }; });
  $$('tr[data-flow]', v).forEach(function (t) { t.onclick = function () { S.ef = blankFilter({ flow: t.dataset.flow }); show('errors'); }; });
  $$('tr[data-ea]', v).forEach(function (t) { t.onclick = function () { openAnalysisById(+t.dataset.ea); }; });
}
function suggestPattern(s) {
  s = (s || '').split(NL)[0];
  var m = s.search(/[0-9]{4,}/);
  if (m > 30) s = s.slice(0, m);
  return s.slice(0, 250).trim();
}
function reEsc(t) {
  return t.split('').map(function (c) {
    if (c === ']' || c === '^' || c.charCodeAt(0) === 92) return '.';
    return '.*+?$(){}|['.indexOf(c) >= 0 ? '[' + c + ']' : c;
  }).join('');
}
function suggestRegex(s) {
  var m = (s || '').match(/([A-Za-z0-9_]+[.])+[A-Z][A-Za-z0-9_]*(Exception|Error)/);
  return reEsc(m ? m[0] : suggestPattern(s).slice(0, 80));
}

/* ---------- Errors ---------- */
function errorsShell() {
  return '<div class="filters"><select id="f-flow" aria-label="iFlow"></select><select id="f-status" aria-label="Status"></select><select id="f-cat" aria-label="Category"></select><select id="f-an" aria-label="Analysis"></select>' +
    '<input id="f-q" type="search" placeholder="Search error text, iFlow, message or correlation ID" style="min-width:240px;flex:1">' +
    '<button class="btn" id="f-clear">Clear filters</button><button class="btn" id="f-csv">Export CSV</button></div>' +
    '<div class="card"><div class="row" style="margin-bottom:8px"><b id="ecount"></b><span class="sp"></span><span id="epager"></span></div><div class="scroll" id="etab"></div></div>';
}
function bindErrors() {
  [['f-flow', 'flow'], ['f-status', 'status'], ['f-cat', 'category'], ['f-an', 'analysis']].forEach(function (p) {
    $('#' + p[0]).onchange = function () { S.ef[p[1]] = this.value; S.ef.offset = 0; loadErrors().catch(fail); };
  });
  var t;
  $('#f-q').oninput = function () { var v = this.value; clearTimeout(t); t = setTimeout(function () { S.ef.q = v.trim(); S.ef.offset = 0; loadErrors().catch(fail); }, 400); };
  $('#f-clear').onclick = function () { S.ef = blankFilter(); $('#f-q').value = ''; loadErrors().catch(fail); };
  $('#f-csv').onclick = exportCsv;
}
function fillFilters() {
  var m = S.meta, f = S.ef;
  $('#f-flow').innerHTML = opts([['', 'All iFlows']].concat(m.flows.map(function (x) { return [x, x]; })), f.flow);
  $('#f-status').innerHTML = opts([['', 'All statuses'], ['FAILED', 'Failed'], ['ESCALATED', 'Escalated'], ['RETRY', 'Retry']], f.status);
  $('#f-cat').innerHTML = opts([['', 'All categories'], ['__none', 'Uncategorized']].concat(m.categories.map(function (c) { return [String(c.error_id), c.name]; })), f.category);
  $('#f-an').innerHTML = opts([['', 'Any analysis'], ['__none', 'Needs analysis'], ['__known', 'Has a known error']].concat(STATUSES.map(function (s) { return [s, 'Known error: ' + s]; })), f.analysis);
  if (document.activeElement !== $('#f-q')) $('#f-q').value = f.q;
}
function loadErrors() {
  var v = $('#v-errors');
  if (!$('#etab', v)) { v.innerHTML = errorsShell(); bindErrors(); }
  fillFilters();
  $('#etab').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/errors', withRange(Object.assign({ limit: 50 }, S.ef))).then(renderErrors);
}
function renderErrors(d) {
  var rows = d.rows;
  $('#ecount').textContent = fmt(d.total) + ' errors';
  if (!rows.length) { $('#etab').innerHTML = '<div class="empty">No errors match these filters.</div>'; $('#epager').innerHTML = ''; return; }
  $('#etab').innerHTML = '<table><thead><tr><th>Time</th><th>iFlow</th><th>Status</th><th>Category</th><th>Known error / root cause</th><th>Error text</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr class="click" data-g="' + esc(r.message_guid) + '"><td class="nowrap">' + dt(r.log_start) + '</td><td>' + esc(r.flow) + '</td><td>' + pill(r.status) + '</td>' +
        '<td>' + (r.category_name ? esc(r.category_name) : '<span class="muted">Uncategorized</span>') + '</td>' +
        '<td>' + (r.ea_id ? pill(r.ea_status) + ' ' + esc(short(r.rootcause, 90)) : '<span class="bad small">Needs analysis</span>') + '</td>' +
        '<td class="mono">' + (r.errormsg ? esc(short(r.errormsg, 170)) : '<span class="muted">(no error text)</span>') + '</td></tr>';
    }).join('') + '</tbody></table>';
  $$('#etab tr[data-g]').forEach(function (t) { t.onclick = function () { openDetail(t.dataset.g); }; });
  var o = S.ef.offset, n = rows.length;
  $('#epager').innerHTML = '<span class="muted small">' + fmt(o + 1) + '–' + fmt(o + n) + ' of ' + fmt(d.total) + '</span> <button class="btn sm" id="pp"' + (o ? '' : ' disabled') + '>Previous</button> <button class="btn sm" id="pn"' + (o + n < d.total ? '' : ' disabled') + '>Next</button>';
  $('#pp').onclick = function () { S.ef.offset = Math.max(0, o - 50); loadErrors().catch(fail); };
  $('#pn').onclick = function () { S.ef.offset = o + 50; loadErrors().catch(fail); };
}
function exportCsv() {
  get('api/errors', withRange(Object.assign({}, S.ef, { limit: 500, offset: 0 }))).then(function (d) {
    var cols = ['log_start', 'flow', 'status', 'category_name', 'ea_id', 'ea_status', 'rootcause', 'correlation_id', 'message_guid', 'errormsg'];
    var q = function (v) { v = v == null ? '' : String(v); return '"' + v.split('"').join('""') + '"'; };
    var csv = cols.join(',') + NL + d.rows.map(function (r) { return cols.map(function (c) { return q(r[c]); }).join(','); }).join(NL);
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'cpi-errors.csv';
    a.click();
    toast('Exported ' + d.rows.length + ' rows' + (d.total > 500 ? ' (first 500 of ' + fmt(d.total) + ')' : ''));
  }).catch(fail);
}

/* ---------- Drawer ---------- */
function openDrawer(html) { var d = $('#dr'); d.innerHTML = html; d.classList.add('on'); $('#ov').classList.add('on'); d.scrollTop = 0; }
function closeDrawer() { $('#dr').classList.remove('on'); $('#ov').classList.remove('on'); }
function drawerHead(title) { return '<div class="dh"><h2>' + esc(title) + '</h2><button class="btn sm" data-close>Close</button></div>'; }
function kv(k, v) { return v ? '<div>' + esc(k) + '</div><div>' + v + '</div>' : ''; }
function flowDatalist() { return '<datalist id="flows">' + S.meta.flows.map(function (f) { return '<option value="' + esc(f) + '">'; }).join('') + '</datalist>'; }

function openDetail(guid) {
  openDrawer(drawerHead('Error details') + '<div class="empty">Loading…</div>');
  get('api/errors/' + encodeURIComponent(guid)).then(function (d) {
    var m = d.mpl;
    if (!m) { openDrawer(drawerHead('Error details') + '<div class="empty">Message not found.</div>'); return; }
    var dur = m.log_start && m.log_end ? Math.round((new Date(m.log_end) - new Date(m.log_start)) / 100) / 10 + ' s' : '';
    var a = d.analysis;
    var h = drawerHead('Error details') +
      '<div class="kv">' +
        kv('iFlow', esc(m.flow)) + kv('Package', esc(m.package)) +
        kv('Status', pill(m.status) + (m.custom_status && m.custom_status !== m.status ? ' <span class="muted">' + esc(m.custom_status) + '</span>' : '')) +
        kv('Started', esc(dtFull(m.log_start)) + (dur ? ' <span class="muted">(' + dur + ')</span>' : '')) +
        kv('Correlation ID', '<span class="mono">' + esc(m.correlation_id) + '</span>') +
        kv('Message ID', '<span class="mono">' + esc(m.message_guid) + '</span>') +
        (m.sender || m.receiver ? kv('Sender / receiver', esc((m.sender || '–') + ' / ' + (m.receiver || '–'))) : '') +
        (m.application_message_id ? kv('Application message', esc(m.application_message_id + (m.application_message_type ? ' (' + m.application_message_type + ')' : ''))) : '') +
        (m.link ? kv('CPI monitor', '<a href="' + esc(m.link) + '" target="_blank" rel="noopener">Open in Integration Suite ↗</a>') : '') +
      '</div>' +
      '<h3>Category</h3>' + (d.category ? '<div>' + pill(d.category.category_name, 'cat') + ' <span class="muted mono">' + esc(d.category.category_expression) + '</span></div>' : '<div class="row"><span class="muted">Uncategorized</span><button class="btn sm" id="d-cat">Create a category from this error</button></div>') +
      '<h3>Root cause &amp; solution</h3>' + (a ? analysisBlock(a) : '<div class="row"><span class="muted">No known error matches this message yet.</span><button class="btn sm pri" id="d-an">Record root cause &amp; solution</button></div>') +
      (kanbanOn() ? '<h3>Kanban</h3><div class="row" id="d-kb"><span class="muted small">Checking the board…</span></div>' : '') +
      '<h3>Error text</h3><pre class="err">' + esc(d.errormsg || '(no error text returned by CPI)') + '</pre>' +
      (d.attributes.length ? '<h3>Custom header properties</h3><table><tbody>' + d.attributes.map(function (x) { return '<tr><td class="muted">' + esc(x.name) + '</td><td class="mono">' + esc(x.value) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
      (d.related.length ? '<h3>Other messages with the same correlation ID</h3><table><tbody>' + d.related.map(function (r) { return '<tr class="click" data-g="' + esc(r.message_guid) + '"><td class="nowrap">' + dt(r.log_start) + '</td><td>' + esc(r.flow) + '</td><td>' + pill(r.status) + '</td></tr>'; }).join('') + '</tbody></table>' : '');
    openDrawer(h);
    var dc = $('#d-cat'); if (dc) dc.onclick = function () { openCategory({ category_expression: suggestRegex(d.errormsg) }); };
    var da = $('#d-an'); if (da) da.onclick = function () { openAnalysis({ integration_flow_name: m.flow, errormessage: suggestPattern(d.errormsg), status: 'Open', message_guid: m.message_guid }); };
    var de = $('#d-edit'); if (de) de.onclick = function () { openAnalysis(a); };
    $$('#dr tr[data-g]').forEach(function (t) { t.onclick = function () { openDetail(t.dataset.g); }; });
    if (kanbanOn()) loadCardInfo(guid);
  }).catch(fail);
}

/* ---------- Kanban card from an error (TodoList Kanban over MCP) ---------- */
function cardLink(k, c) { return k.cardUrl ? '<a href="' + esc(k.cardUrl.split('{id}').join(encodeURIComponent(c.id))) + '" target="_blank" rel="noopener">' + esc(c.title) + ' ↗</a>' : esc(c.title); }
function kanbanOn() { return !!(S.meta.kanban && S.meta.kanban.enabled); }
// force = "Sign in again": the saved Kanban login is dropped and the Kanban login page is always shown.
function connectKanban(btn, guid, force) {
  var label = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Opening sign-in…'; }
  request('POST', 'api/kanban/connect', force ? { force: true } : undefined).then(function (r) {
    if (force) S.meta.kanban = Object.assign({}, S.meta.kanban, { connected: false, connectedBy: null, connectedAt: null });
    if (!r.paste) { window.location.href = r.url; return; }
    // This app is not on https, so the sign-in ends on http://localhost and the address is pasted back here.
    openDrawer(drawerHead(force ? 'Sign in to the Kanban board again' : 'Connect Kanban board') +
      (force ? '<p class="small">The old Kanban login was removed. Sign in with the account that should create the cards.</p>' : '') +
      '<ol class="small" style="padding-left:18px;line-height:1.6">' +
        '<li><a href="' + esc(r.url) + '" target="_blank" rel="noopener">Open the Kanban sign-in ↗</a>, sign in and approve.</li>' +
        '<li>The new tab then goes to an address ending in <span class="mono">/kanban/oauth/callback?…code=…</span> (on localhost or on the Kanban site). The page may not load or may show an error; that is expected.</li>' +
        '<li>Copy that whole address from the browser bar and paste it below.</li>' +
      '</ol>' +
      '<input id="k-cb" style="width:100%" placeholder="…/kanban/oauth/callback?state=…&amp;code=…">' +
      '<div class="row mt"><button class="btn pri" id="k-fin">Finish connecting</button><span class="sp"></span>' + (guid ? '<button class="btn" id="k-back">Back to the error</button>' : '') + '</div>' +
      '<p class="muted small">To skip the copy and paste, serve this app over https and set KANBAN_OAUTH_REDIRECT_URL.</p>');
    var back = $('#k-back'); if (back) back.onclick = function () { openDetail(guid); };
    $('#k-fin').onclick = function () {
      var v = $('#k-cb').value.trim(); if (!v) { toast('Paste the address first', true); return; }
      var b = this; b.disabled = true;
      request('POST', 'api/kanban/finish', { url: v }).then(function (st) {
        S.meta.kanban = st; toast('Kanban board connected');
        if (guid) openDetail(guid); else closeDrawer();
      }).catch(function (e) { b.disabled = false; fail(e); });
    };
  }).catch(function (e) { if (btn) { btn.disabled = false; btn.textContent = label || 'Connect Kanban board'; } fail(e); });
}
function kanbanConnectBox(msg) {
  return '<div class="row" id="d-kb"><span class="muted small">' + esc(msg) + '</span><button class="btn sm pri" id="d-kconn">Connect Kanban board</button></div>';
}
function bindKanbanConnect(guid) { var b = $('#d-kconn'); if (b) b.onclick = function () { connectKanban(b, guid); }; }
function loadCardInfo(guid) {
  get('api/errors/' + encodeURIComponent(guid) + '/card').then(function (k) {
    var box = $('#d-kb'); if (!box) return;
    if (!k.connected) {
      box.outerHTML = kanbanConnectBox('Sign in to the Kanban app once to create cards from errors.');
      bindKanbanConnect(guid);
      return;
    }
    var ex = k.existing || [];
    var who = S.meta.kanban && S.meta.kanban.auth === 'oauth'
      ? '<div class="muted small" style="margin-top:6px">Cards are created as the Kanban account connected' + (S.meta.kanban.connectedBy ? ' by ' + esc(S.meta.kanban.connectedBy) : '') + '. <a href="#" id="d-kre">Sign in again</a> · <a href="#" id="d-kdis">Disconnect</a></div>' : '';
    box.outerHTML = '<div id="d-kb">' + (ex.length ? '<table><tbody>' + ex.map(function (c) { return '<tr><td>' + cardLink(k, c) + '</td><td class="nowrap">' + pill(c.column, 'cat') + '</td><td class="muted small nowrap">' + esc(dt(c.createdAt)) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
      '<div class="row"><span class="muted small">' + (ex.length ? ex.length + ' card' + (ex.length > 1 ? 's' : '') + ' on ' : 'No card yet on ') + esc(k.board.title) + '.</span><button class="btn sm' + (ex.length ? '' : ' pri') + '" id="d-card">' + (ex.length ? 'Create another card' : 'Create Kanban card') + '</button></div>' + who + '</div>';
    $('#d-card').onclick = function () { openCard(guid, k); };
    var re = $('#d-kre');
    if (re) re.onclick = function (ev) {
      ev.preventDefault();
      if (!confirm('Sign in to the Kanban board again? The current Kanban login is removed now, and cards can be created again once the new sign-in is finished.')) return;
      connectKanban(null, guid, true);
    };
    var dis = $('#d-kdis');
    if (dis) dis.onclick = function (ev) {
      ev.preventDefault();
      if (!confirm('Disconnect the Kanban board? Nobody can create cards until someone connects it again.')) return;
      request('POST', 'api/kanban/disconnect').then(function (st) { S.meta.kanban = st; toast('Kanban board disconnected'); openDetail(guid); }).catch(fail);
    };
  }).catch(function (e) {
    var box = $('#d-kb'); if (!box) return;
    if (e.connect) { box.outerHTML = kanbanConnectBox(e.message); bindKanbanConnect(guid); return; }
    box.innerHTML = '<span class="bad small">' + esc(e.message) + '</span>';
  });
}
function openCard(guid, k) {
  var s = k.suggested, d = k.defaults;
  var checks = function (name, all, on) {
    return '<div class="row" style="flex-wrap:wrap;gap:4px 14px">' + all.map(function (x, i) {
      return '<label class="small"><input type="checkbox" name="' + name + '" value="' + esc(x) + '"' + (on.indexOf(x) >= 0 ? ' checked' : '') + '> ' + esc(x) + '</label>';
    }).join('') + '</div>';
  };
  openDrawer(drawerHead('New Kanban card') +
    '<p class="muted small" style="margin-top:0">Creates a card on <b>' + esc(k.board.title) + '</b> with the error details. Edit anything before you create it.</p>' +
    '<label class="f" for="c-title">Title</label><input id="c-title" style="width:100%" maxlength="200" value="' + esc(s.title) + '">' +
    '<div class="row" style="gap:12px;flex-wrap:wrap">' +
      '<div><label class="f" for="c-col">Column</label><select id="c-col">' + opts(k.columns.map(function (c) { return [c, c]; }), k.columns.indexOf(d.column) >= 0 ? d.column : k.columns[0]) + '</select></div>' +
      '<div><label class="f" for="c-pri">Priority</label><select id="c-pri">' + opts(['none', 'low', 'medium', 'high', 'urgent'].map(function (p) { return [p, p[0].toUpperCase() + p.slice(1)]; }), d.priority) + '</select></div>' +
      '<div><label class="f" for="c-as">Assignee</label><select id="c-as">' + opts([['', 'Nobody']].concat(k.team.map(function (t) { return [t, t]; })), d.assignee || '') + '</select></div>' +
      '<div><label class="f" for="c-due">Due date</label><input id="c-due" type="date"></div>' +
    '</div>' +
    (k.labels.length ? '<label class="f">Labels</label>' + checks('c-lb', k.labels, d.labels) : '') +
    '<label class="f" for="c-desc">Notes</label><textarea id="c-desc" rows="14">' + esc(s.description) + '</textarea>' +
    (k.team.length ? '<p class="muted small">The assignee is preselected by free capacity on the board. An assignee is a request: the board owner approves it in the Kanban app.</p>' : '') +
    '<div class="row mt"><button class="btn pri" id="c-save">Create card</button><span class="sp"></span><button class="btn" id="c-back">Back to the error</button></div>');
  $('#c-back').onclick = function () { openDetail(guid); };
  $('#c-save').onclick = function () {
    var p = {
      title: $('#c-title').value.trim(), column: $('#c-col').value, priority: $('#c-pri').value, dueDate: $('#c-due').value,
      description: $('#c-desc').value.trim(),
      labels: $$('input[name="c-lb"]:checked').map(function (x) { return x.value; }),
      assignees: $('#c-as').value ? [$('#c-as').value] : []
    };
    if (!p.title) { toast('The card needs a title', true); return; }
    var b = this; b.disabled = true; b.textContent = 'Creating…';
    request('POST', 'api/errors/' + encodeURIComponent(guid) + '/card', p).then(function (c) {
      toast('Card created in ' + (c.column || p.column)); openDetail(guid);
    }).catch(function (e) {
      b.disabled = false; b.textContent = 'Create card'; fail(e);
      if (e.connect) openDetail(guid);
    });
  };
}
function analysisBlock(a) {
  var last = a.comments && a.comments.length ? a.comments[a.comments.length - 1] : null;
  return '<div class="box"><div class="row">' + pill(a.status) + '<span class="muted small">Known error #' + a.ea_id + '</span><span class="sp"></span><button class="btn sm" id="d-edit">Edit / comment</button></div>' +
    '<div class="lbl">Root cause</div><div class="txt">' + esc(a.rootcause || '–') + '</div>' +
    '<div class="lbl">Solution</div><div class="txt">' + esc(a.solutions || '–') + '</div>' +
    (last ? '<div class="lbl">Latest comment · ' + esc(dt(last.created_at)) + '</div><div class="txt">' + esc(last.comment) + '</div>' : '') + '</div>';
}

/* ---------- Known errors ---------- */
function loadKnown() {
  var v = $('#v-known');
  if (!$('#kt', v)) {
    v.innerHTML = '<div class="filters"><button class="btn pri" id="k-new">+ New known error</button><select id="k-st" aria-label="Status"></select>' +
      '<input id="k-q" type="search" placeholder="Search root cause, solution, iFlow or error text" style="min-width:240px;flex:1"></div>' +
      '<div class="card"><div class="scroll" id="kt"></div></div><p class="muted small">Hits = errors in the selected period that match the pattern (same rule as the errorscenario view: error text contains the pattern, same iFlow).</p>';
    $('#k-new').onclick = function () { openAnalysis({ status: 'Open' }); };
    $('#k-st').onchange = function () { S.kst = this.value; renderKnown(); };
    $('#k-q').oninput = renderKnown;
  }
  $('#k-st').innerHTML = opts([['', 'All statuses']].concat(STATUSES.map(function (s) { return [s, s]; })), S.kst);
  $('#kt').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/known-errors', withRange()).then(function (rows) { S.cache.known = rows; renderKnown(); });
}
function renderKnown() {
  var st = S.kst, q = ($('#k-q').value || '').toLowerCase();
  var rows = (S.cache.known || []).filter(function (r) {
    if (st && r.status !== st) return false;
    return !q || [r.rootcause, r.solutions, r.integration_flow_name, r.errormessage].join(' ').toLowerCase().indexOf(q) >= 0;
  });
  if (!rows.length) { $('#kt').innerHTML = '<div class="empty">No known errors match.</div>'; return; }
  $('#kt').innerHTML = '<table><thead><tr><th>#</th><th>Status</th><th>iFlow</th><th>Root cause</th><th>Solution</th><th>Error pattern</th><th class="num">Hits</th><th>Last seen</th><th class="num">Comments</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr class="click" data-ea="' + r.ea_id + '"><td class="muted">' + r.ea_id + '</td><td>' + pill(r.status) + '</td><td class="small">' + esc(r.integration_flow_name || 'Any iFlow') + '</td>' +
        '<td>' + (r.rootcause ? esc(short(r.rootcause, 120)) : '<span class="muted">–</span>') + '</td><td>' + (r.solutions ? esc(short(r.solutions, 120)) : '<span class="muted">No solution yet</span>') + '</td>' +
        '<td class="mono">' + esc(short(r.errormessage, 110)) + '</td><td class="num">' + fmt(r.n) + '</td><td class="nowrap">' + dt(r.last_seen) + '</td><td class="num">' + (r.comments.length || '') + '</td></tr>';
    }).join('') + '</tbody></table>';
  $$('#kt tr[data-ea]').forEach(function (t) { t.onclick = function () { openAnalysisById(+t.dataset.ea); }; });
}
function openAnalysisById(id) {
  var go = function (rows) { var a = rows.filter(function (r) { return r.ea_id === id; })[0]; if (a) openAnalysis(a); else toast('Known error not found', true); };
  if (S.cache.known) go(S.cache.known); else get('api/known-errors', withRange()).then(function (r) { S.cache.known = r; go(r); }).catch(fail);
}
function openAnalysis(a) {
  var isNew = !a.ea_id;
  openDrawer(drawerHead(isNew ? 'New known error' : 'Known error #' + a.ea_id) +
    '<p class="muted small" style="margin-top:0">An error matches when its text contains the pattern and it comes from the same iFlow. Leave iFlow empty to match any iFlow.</p>' +
    '<label class="f" for="a-flow">iFlow</label><input id="a-flow" list="flows" style="width:100%" value="' + esc(a.integration_flow_name || '') + '">' + flowDatalist() +
    '<label class="f" for="a-pat">Error text pattern</label><textarea id="a-pat" rows="4">' + esc(a.errormessage || '') + '</textarea>' +
    '<div class="row"><button class="btn sm" id="a-test">Test against last 30 days</button><span id="a-res" class="small"></span></div>' +
    '<label class="f" for="a-rc">Root cause</label><textarea id="a-rc" rows="3" class="txt">' + esc(a.rootcause || '') + '</textarea>' +
    '<label class="f" for="a-sol">Solution</label><textarea id="a-sol" rows="4" class="txt">' + esc(a.solutions || '') + '</textarea>' +
    '<label class="f" for="a-st">Status</label><select id="a-st">' + opts(STATUSES.map(function (s) { return [s, s]; }), a.status || 'Open') + '</select>' +
    (S.meta.kanban && S.meta.kanban.enabled && S.meta.kanban.autoCard ? '<p class="muted small">Saving with status Open also creates a card on the Kanban board (once per known error).</p>' : '') +
    '<div class="row mt"><button class="btn pri" id="a-save">Save</button>' + (isNew ? '' : '<button class="btn danger" id="a-del">Delete</button>') + '<span class="sp"></span><button class="btn" data-close>Cancel</button></div>' +
    (isNew ? '' : '<h3>Comments</h3><div id="a-cm">' + commentsHtml(a.comments || []) + '</div><textarea id="a-nc" rows="2" class="txt" placeholder="Add a comment (investigation notes, who is working on it)"></textarea><div class="row" style="margin-top:6px"><button class="btn sm" id="a-addc">Add comment</button></div>'));
  $('#a-test').onclick = function () { testMatch('like', $('#a-pat').value, $('#a-flow').value, '#a-res'); };
  $('#a-save').onclick = function () {
    var p = { integration_flow_name: $('#a-flow').value.trim(), errormessage: $('#a-pat').value.trim(), rootcause: $('#a-rc').value.trim(), solutions: $('#a-sol').value.trim(), status: $('#a-st').value };
    if (p.errormessage.length < 10) { toast('The error text pattern needs at least 10 characters, otherwise it matches almost everything', true); return; }
    var b = this; b.disabled = true;
    if (!a.ea_id && a.message_guid) p.message_guid = a.message_guid;
    (a.ea_id ? request('PUT', 'api/known-errors/' + a.ea_id, p) : request('POST', 'api/known-errors', p)).then(function (r) {
      var k = r && r.kanban;
      if (k && k.error) toast('Saved, but no Kanban card: ' + k.error, true);
      else if (k && k.card) toast(k.existed ? 'Saved' : 'Saved · Kanban card created in ' + (k.card.column || 'the board') +
        (k.card.assignees && k.card.assignees.length ? ', assigned to ' + k.card.assignees.join(', ')
          : k.card.assignedBy === 'capacity' ? ' (unassigned: nobody has free capacity)' : ''));
      else toast('Saved');
      closeDrawer(); refreshAll();
    }).catch(function (e) { b.disabled = false; fail(e); });
  };
  var del = $('#a-del');
  if (del) del.onclick = function () {
    if (!confirm('Delete known error #' + a.ea_id + ' and its comments?')) return;
    request('DELETE', 'api/known-errors/' + a.ea_id).then(function () { toast('Deleted'); closeDrawer(); refreshAll(); }).catch(fail);
  };
  var ac = $('#a-addc');
  if (ac) ac.onclick = function () {
    var t = $('#a-nc').value.trim(); if (!t) return;
    request('POST', 'api/known-errors/' + a.ea_id + '/comments', { comment: t }).then(function (r) {
      a.comments = (a.comments || []).concat([r]);
      $('#a-cm').innerHTML = commentsHtml(a.comments); $('#a-nc').value = ''; S.cache.known = null; toast('Comment added');
    }).catch(fail);
  };
}
function commentsHtml(list) {
  if (!list.length) return '<p class="muted small">No comments yet.</p>';
  return list.slice().sort(function (x, y) { return new Date(y.created_at) - new Date(x.created_at); }).map(function (c) {
    return '<div class="cm"><div class="muted small">' + esc(dtFull(c.created_at)) + '</div><div class="txt">' + esc(c.comment) + '</div></div>';
  }).join('');
}
function testMatch(kind, pattern, flow, out) {
  if (!pattern.trim()) { $(out).textContent = 'Enter a pattern first.'; return; }
  $(out).textContent = 'Testing…';
  request('POST', 'api/test-match', { kind: kind, pattern: pattern.trim(), flow: flow.trim() }).then(function (r) {
    $(out).innerHTML = '<b>' + fmt(r.n) + '</b> of ' + fmt(r.of) + ' errors in the last 30 days match' + (r.flows.length ? ': ' + r.flows.map(function (f) { return esc(f.flow) + ' (' + fmt(f.n) + ')'; }).join(', ') : '');
  }).catch(function (e) { $(out).innerHTML = '<span class="bad">' + esc(e.message) + '</span>'; });
}

/* ---------- Categories ---------- */
function loadCats() {
  var v = $('#v-cats');
  if (!$('#ct', v)) {
    v.innerHTML = '<div class="filters"><button class="btn pri" id="c-new">+ New category</button><span class="sp"></span><span class="small" id="c-sum"></span></div>' +
      '<div class="card"><div class="scroll" id="ct"></div></div><p class="muted small">A category is a regular expression (case-insensitive) matched against the error text. When several match, the one with the lowest # wins.</p>';
    $('#c-new').onclick = function () { openCategory({}); };
  }
  $('#ct').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/categories', withRange()).then(function (d) {
    $('#c-sum').innerHTML = '<span class="muted">' + fmt(d.total) + ' errors in period ·</span> <a href="#" id="c-unc">' + fmt(d.uncategorized) + ' uncategorized</a>';
    $('#c-unc').onclick = function (e) { e.preventDefault(); S.ef = blankFilter({ category: '__none' }); show('errors'); };
    if (!d.rows.length) { $('#ct').innerHTML = '<div class="empty">No categories yet.</div>'; return; }
    $('#ct').innerHTML = '<table><thead><tr><th>#</th><th>Category</th><th>Regular expression</th><th>iFlow</th><th>Application</th><th class="num">Hits</th><th>Last seen</th><th></th></tr></thead><tbody>' +
      d.rows.map(function (c, i) {
        return '<tr><td class="muted">' + c.error_id + '</td><td><b>' + esc(c.category_name) + '</b></td><td class="mono">' + esc(c.category_expression) + '</td><td class="small">' + esc(c.integration_flow_name || 'Any') + '</td><td class="small">' + esc(c.application_name || '') + '</td>' +
          '<td class="num">' + fmt(c.n) + '</td><td class="nowrap">' + dt(c.last_seen) + '</td><td class="nowrap"><button class="btn sm" data-ed="' + i + '">Edit</button> <button class="btn sm" data-vc="' + i + '">View errors</button></td></tr>';
      }).join('') + '</tbody></table>';
    $$('#ct [data-ed]').forEach(function (b) { b.onclick = function () { openCategory(d.rows[+b.dataset.ed]); }; });
    $$('#ct [data-vc]').forEach(function (b) { b.onclick = function () { S.ef = blankFilter({ category: String(d.rows[+b.dataset.vc].error_id) }); show('errors'); }; });
  });
}
function openCategory(c) {
  var isNew = !c.error_id;
  openDrawer(drawerHead(isNew ? 'New category' : 'Category #' + c.error_id) +
    '<label class="f" for="c-name">Category name</label><input id="c-name" style="width:100%" value="' + esc(c.category_name || '') + '">' +
    '<label class="f" for="c-re">Regular expression (case-insensitive)</label><textarea id="c-re" rows="3">' + esc(c.category_expression || '') + '</textarea>' +
    '<div class="row"><button class="btn sm" id="c-test">Test against last 30 days</button><span id="c-res" class="small"></span></div>' +
    '<label class="f" for="c-flow">Only for iFlow (optional)</label><input id="c-flow" list="flows" style="width:100%" value="' + esc(c.integration_flow_name || '') + '">' + flowDatalist() +
    '<label class="f" for="c-app">Application (optional)</label><input id="c-app" style="width:100%" value="' + esc(c.application_name || '') + '">' +
    '<div class="row mt"><button class="btn pri" id="c-save">Save</button>' + (isNew ? '' : '<button class="btn danger" id="c-del">Delete</button>') + '<span class="sp"></span><button class="btn" data-close>Cancel</button></div>');
  $('#c-test').onclick = function () { testMatch('regex', $('#c-re').value, $('#c-flow').value, '#c-res'); };
  $('#c-save').onclick = function () {
    var p = { category_name: $('#c-name').value.trim(), category_expression: $('#c-re').value.trim(), integration_flow_name: $('#c-flow').value.trim(), application_name: $('#c-app').value.trim() };
    if (!p.category_name || !p.category_expression) { toast('Category name and regular expression are required', true); return; }
    var b = this; b.disabled = true;
    (c.error_id ? request('PUT', 'api/categories/' + c.error_id, p) : request('POST', 'api/categories', p)).then(function () { toast('Saved'); closeDrawer(); refreshAll(); }).catch(function (e) { b.disabled = false; fail(e); });
  };
  var del = $('#c-del');
  if (del) del.onclick = function () {
    if (!confirm('Delete category "' + c.category_name + '"?')) return;
    request('DELETE', 'api/categories/' + c.error_id).then(function () { toast('Deleted'); closeDrawer(); refreshAll(); }).catch(fail);
  };
}

/* ---------- Certificates ---------- */
var CERT_STATES = { expired: 'Expired', critical: 'Expires soon', warning: 'Expiring', ok: 'Valid', unknown: 'No end date' };
S.cf = { state: '', type: '', hideSap: false, q: '', showRemoved: false };

function certPill(c) {
  if (c.removedAt) return '<span class="pill">Removed</span>';
  return '<span class="pill cert-' + esc(c.state) + '">' + esc(CERT_STATES[c.state] || c.state) + '</span>';
}
function daysText(c) {
  if (c.daysLeft == null) return '–';
  if (c.state === 'expired') return c.daysLeft === 0 ? 'expired today' : 'expired ' + fmt(-c.daysLeft) + ' d ago';
  return fmt(c.daysLeft) + ' d';
}
function dateOnly(s) { return s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' }) : '–'; }
function setCertBadge(sum) {
  var b = $('#cert-badge'), n = sum ? sum.expired + sum.critical : 0;
  b.textContent = n > 99 ? '99+' : String(n);
  b.hidden = !n;
}
function certsShell() {
  return '<div class="grid kpis" id="cert-kpis"></div>' +
    '<div class="filters mt"><select id="cf-state" aria-label="Status"></select><select id="cf-type" aria-label="Type"></select>' +
    '<label class="check"><input type="checkbox" id="cf-sap"> Hide SAP-owned</label>' +
    '<input id="cf-q" type="search" placeholder="Search alias, subject, issuer or serial number" style="min-width:240px;flex:1">' +
    '<label class="check"><input type="checkbox" id="cf-removed"> Show removed</label>' +
    '<button class="btn" id="cf-csv">Export CSV</button>' +
    '<button class="btn" id="cf-sync" hidden>Sync from CPI now</button><button class="btn" id="cf-check" hidden>Test CPI connection</button></div>' +
    '<div id="cert-sync"></div>' +
    '<div class="card"><div class="row" style="margin-bottom:8px"><b id="cert-count"></b><span class="sp"></span><span class="muted small" id="cert-fetched"></span></div><div class="scroll" id="cert-tab"></div></div>' +
    '<p class="muted small" id="cert-note"></p>';
}
function bindCerts() {
  $('#cf-state').onchange = function () { S.cf.state = this.value; renderCerts(); };
  $('#cf-type').onchange = function () { S.cf.type = this.value; renderCerts(); };
  $('#cf-sap').onchange = function () { S.cf.hideSap = this.checked; renderCerts(); };
  $('#cf-q').oninput = function () { S.cf.q = this.value.trim().toLowerCase(); renderCerts(); };
  $('#cf-removed').onchange = function () { S.cf.showRemoved = this.checked; loadCerts().catch(fail); };
  $('#cf-sync').onclick = syncCerts;
  $('#cf-csv').onclick = exportCertCsv;
  $('#cf-check').onclick = checkCpi;
}
function checkCpi() {
  openDrawer(drawerHead('CPI connection test') + '<div class="empty">Testing the connection to CPI…</div>');
  get('api/cpi/check').then(function (r) {
    openDrawer(drawerHead('CPI connection test') +
      '<p>' + (r.ok ? pill('Connection works', 'Resolved') : pill('Problem found', 'Open')) + '</p>' +
      r.steps.map(function (st) {
        return '<div class="box" style="margin:8px 0"><div class="row">' + (st.ok ? pill('OK', 'Resolved') : pill('Failed', 'Open')) +
          '<b>' + esc(st.name) + '</b>' + (st.ms != null ? '<span class="muted small">' + st.ms + ' ms</span>' : '') + '</div>' +
          '<div class="small" style="margin-top:6px;word-break:break-word">' + esc(st.detail) + '</div></div>';
      }).join('') +
      '<p class="muted small">The same test runs on the server with: npm run check:cpi</p>');
  }).catch(function (e) { openDrawer(drawerHead('CPI connection test') + '<div class="empty bad">' + esc(e.message) + '</div>'); });
}
function loadCerts() {
  var v = $('#v-certs');
  if (!$('#cert-tab', v)) { v.innerHTML = certsShell(); bindCerts(); }
  $('#cert-tab').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/certificates', S.cf.showRemoved ? { removed: 1 } : {}).then(function (d) {
    if (!d.enabled) {
      v.innerHTML = '<div class="card"><h2>Certificates are not available yet</h2><p class="muted">' + esc(d.reason) + '</p></div>';
      return;
    }
    S.cache.certs = d;
    setCertBadge(d.summary);
    renderCerts();
  }, function (e) {
    $('#cert-tab').innerHTML = '<div class="empty bad">' + esc(e.message) + '</div>';
  });
}
function syncCerts() {
  var b = $('#cf-sync');
  b.disabled = true;
  b.textContent = 'Syncing…';
  request('POST', 'api/certificates/sync').then(function (r) {
    toast('Synced ' + r.entries + ' keystore entries from CPI' + (r.removed ? ', ' + r.removed + ' removed' : ''));
    return loadCerts();
  }).catch(fail).then(function () { b.disabled = false; b.textContent = 'Sync from CPI now'; });
}
function certMatches(c, f) {
  if (f.state === 'attention' && ['expired', 'critical', 'warning'].indexOf(c.state) < 0) return false;
  if (f.state && f.state !== 'attention' && c.state !== f.state) return false;
  if (f.state && c.removedAt) return false;
  if (f.type && c.entryType !== f.type) return false;
  if (f.hideSap && /^sap$/i.test(c.owner)) return false;
  if (f.q && [c.alias, c.subjectDN, c.issuerDN, c.serialNumber].join(' ').toLowerCase().indexOf(f.q) < 0) return false;
  return true;
}
function certKpi(state, label, value, sub, cls) {
  return '<div class="card kpi click ' + (cls || '') + (S.cf.state === state ? ' sel' : '') + '" data-st="' + state + '" role="button" tabindex="0">' +
    '<div class="l">' + esc(label) + '</div><div class="v">' + fmt(value) + '</div><div class="s">' + esc(sub) + '</div></div>';
}
function renderCerts() {
  var d = S.cache.certs, f = S.cf, sum = d.summary;
  $('#cert-kpis').innerHTML =
    certKpi('expired', 'Expired', sum.expired, 'renew or remove now', sum.expired ? 'alert' : '') +
    certKpi('critical', 'Expires within ' + d.criticalDays + ' days', sum.critical, 'plan the renewal', sum.critical ? 'alert' : '') +
    certKpi('warning', 'Expires within ' + d.warnDays + ' days', sum.warning, 'coming up', sum.warning ? 'warn' : '') +
    certKpi('ok', 'Valid', sum.ok, 'more than ' + d.warnDays + ' days left', 'good') +
    certKpi('', 'All entries', sum.total, 'in the tenant keystore', '');
  $$('#cert-kpis [data-st]').forEach(function (el) {
    var pick = function () { S.cf.state = S.cf.state === el.dataset.st ? '' : el.dataset.st; renderCerts(); };
    el.onclick = pick;
    el.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  });
  var types = [];
  d.items.forEach(function (c) { if (c.entryType && types.indexOf(c.entryType) < 0) types.push(c.entryType); });
  $('#cf-state').innerHTML = opts([['', 'All statuses'], ['attention', 'Needs attention (expired or expiring)'], ['expired', 'Expired'], ['critical', 'Expires within ' + d.criticalDays + ' days'], ['warning', 'Expires within ' + d.warnDays + ' days'], ['ok', 'Valid']], f.state);
  $('#cf-type').innerHTML = opts([['', 'All types']].concat(types.sort().map(function (t) { return [t, t]; })), f.type);
  $('#cf-sap').checked = f.hideSap;
  $('#cf-removed').checked = f.showRemoved;
  $('#cf-sync').hidden = !d.canSync;
  $('#cf-check').hidden = !d.canSync;
  var ls = d.lastSync;
  $('#cert-fetched').textContent = ls ? 'Last synced from CPI ' + dt(ls.at) + ' (' + (ls.source || 'unknown') + ', ' + fmt(ls.entries) + ' entries)' : 'Never synced';
  $('#cert-sync').innerHTML = !ls
    ? '<div class="card mt" style="margin-bottom:12px"><b class="bad">No keystore data yet.</b> <span class="muted">Run the n8n workflow "CPI Keystore → Postgres" once' + (d.canSync ? ' or press "Sync from CPI now"' : '') + '.</span></div>'
    : d.stale
      ? '<div class="card" style="margin-bottom:12px"><b class="bad">This data may be out of date:</b> <span class="muted">the last sync was ' + esc(dt(ls.at)) + ', more than ' + d.staleHours + ' hours ago. Check that the n8n workflow "CPI Keystore → Postgres" is active and succeeds.</span></div>'
      : '';
  $('#cert-note').textContent = 'Expires soon = less than ' + d.criticalDays + ' days left; Expiring = less than ' + d.warnDays + ' days (CERT_CRITICAL_DAYS / CERT_WARN_DAYS). The data comes from the database, which the n8n workflow "CPI Keystore → Postgres" fills from the CPI keystore.';
  var rows = d.items.filter(function (c) { return certMatches(c, f); });
  S.cache.certRows = rows;
  $('#cert-count').textContent = fmt(rows.length) + ' of ' + fmt(d.items.length) + ' entries' + (d.summary.removed ? ' (' + fmt(d.summary.removed) + ' removed)' : '');
  if (!rows.length) { $('#cert-tab').innerHTML = '<div class="empty">No certificates match these filters.</div>'; return; }
  $('#cert-tab').innerHTML = '<table><thead><tr><th>Status</th><th>Alias</th><th>Type</th><th>Subject</th><th>Issuer</th><th>Valid until</th><th class="num">Days left</th><th>Owner</th></tr></thead><tbody>' +
    rows.map(function (c, i) {
      return '<tr class="click" data-i="' + i + '"><td>' + certPill(c) + '</td><td><b>' + esc(c.alias) + '</b></td>' +
        '<td class="small">' + esc(c.entryType) + (c.keyType ? '<div class="muted">' + esc(c.keyType + (c.keySize ? ' ' + c.keySize : '')) + '</div>' : '') + '</td>' +
        '<td>' + esc(c.subject) + '</td><td class="small">' + esc(c.issuer) + '</td><td class="nowrap">' + dateOnly(c.validTo) + '</td>' +
        '<td class="num nowrap' + (c.state === 'expired' || c.state === 'critical' ? ' bad' : '') + '">' + daysText(c) + '</td><td class="small">' + esc(c.owner) + '</td></tr>';
    }).join('') + '</tbody></table>';
  $$('#cert-tab tr[data-i]').forEach(function (t) { t.onclick = function () { openCert(rows[+t.dataset.i]); }; });
}
function openCert(c) {
  openDrawer(drawerHead('Certificate: ' + c.alias) +
    '<div class="row" style="margin-bottom:12px">' + certPill(c) + '<span class="muted">' + esc(daysText(c)) + '</span></div>' +
    '<div class="kv">' +
      kv('Alias', '<b>' + esc(c.alias) + '</b>') + kv('Entry type', esc(c.entryType)) +
      kv('Key', esc([c.keyType, c.keySize].filter(Boolean).join(' '))) + kv('Owner', esc(c.owner)) +
      kv('Valid from', esc(dtFull(c.validFrom))) + kv('Valid until', '<b>' + esc(dtFull(c.validTo)) + '</b>') +
      kv('Subject', '<span class="mono">' + esc(c.subjectDN) + '</span>') + kv('Issuer', '<span class="mono">' + esc(c.issuerDN) + '</span>') +
      kv('Serial number', '<span class="mono">' + esc(c.serialNumber) + '</span>') + kv('Signature algorithm', esc(c.signatureAlgorithm)) +
      kv('Fingerprint', '<span class="mono">' + esc(c.fingerprintSha256) + '</span>') +
      kv('Last changed in CPI', esc([dtFull(c.lastModifiedTime), c.lastModifiedBy].filter(Boolean).join(' by '))) +
      kv('First seen', esc(dtFull(c.firstSeenAt))) + kv('Last seen in keystore', esc(dtFull(c.lastSeenAt))) +
      (c.removedAt ? kv('Removed from keystore', '<b>' + esc(dtFull(c.removedAt)) + '</b>') : '') +
    '</div>' +
    '<p class="muted small" style="margin-top:20px">Renew the entry in Integration Suite under Monitor → Integrations and APIs → Manage Security → Keystore. The change shows here after the next sync.</p>');
}
function exportCertCsv() {
  var rows = S.cache.certRows || [];
  var cols = ['state', 'alias', 'entryType', 'keyType', 'keySize', 'owner', 'subjectDN', 'issuerDN', 'serialNumber', 'validFrom', 'validTo', 'daysLeft'];
  var q = function (v) { v = v == null ? '' : String(v); return '"' + v.split('"').join('""') + '"'; };
  var csv = cols.join(',') + NL + rows.map(function (r) { return cols.map(function (c) { return q(r[c]); }).join(','); }).join(NL);
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'cpi-certificates.csv';
  a.click();
  toast('Exported ' + rows.length + ' certificates');
}

/* ---------- PGP keys (CPI PGP keyrings, from the database) ---------- */
var PGP_STATES = { expired: 'Expired', critical: 'Expires soon', warning: 'Expiring', ok: 'Valid', never: 'No expiry' };
var PGP_PILL = { expired: 'cert-expired', critical: 'cert-critical', warning: 'cert-warning', ok: 'cert-ok', never: 'cert-unknown' };
S.pf = { state: '', ring: '', q: '', removed: false };

function pgpPill(k) {
  if (k.removedAt) return '<span class="pill">Removed</span>';
  return '<span class="pill ' + PGP_PILL[k.state] + '">' + esc(PGP_STATES[k.state] || k.state) + '</span>';
}
function setPgpBadge(sum) { setBadge('#pgp-badge', sum ? sum.expired + sum.critical : 0); }
function keyIdText(id) { return String(id || '').replace(/(.{4})(?=.)/g, '$1 '); }
function loadPgp() {
  var v = $('#v-pgp');
  if (!$('#pg-tab', v)) {
    v.innerHTML = '<div class="grid kpis" id="pg-kpis"></div>' +
      '<div class="filters mt"><select id="pf-state" aria-label="Status"></select><select id="pf-ring" aria-label="Keyring"></select>' +
      '<input id="pf-q" type="search" placeholder="Search owner, e-mail, key ID or fingerprint" style="min-width:240px;flex:1">' +
      '<label class="check"><input type="checkbox" id="pf-removed"> Show removed</label>' +
      '<button class="btn" id="pf-csv">Export CSV</button><button class="btn" id="pf-sync" hidden>Sync from CPI now</button></div>' +
      '<div id="pg-sync"></div>' +
      '<div class="card"><div class="row" style="margin-bottom:8px"><b id="pg-count"></b><span class="sp"></span><span class="muted small" id="pg-fetched"></span></div><div class="scroll" id="pg-tab"></div></div>' +
      '<div class="card mt" id="pg-rings" hidden></div>' +
      '<p class="muted small" id="pg-note"></p>';
    $('#pf-state').onchange = function () { S.pf.state = this.value; renderPgp(); };
    $('#pf-ring').onchange = function () { S.pf.ring = this.value; renderPgp(); };
    $('#pf-q').oninput = function () { S.pf.q = this.value.trim().toLowerCase(); renderPgp(); };
    $('#pf-removed').onchange = function () { S.pf.removed = this.checked; loadPgp().catch(fail); };
    $('#pf-csv').onclick = function () { downloadCsv('cpi-pgp-keys.csv', ['state', 'keyType', 'keyId', 'name', 'email', 'algorithm', 'keyLength', 'fingerprint', 'createdAt', 'validUntil', 'daysLeft', 'cpiState', 'userIds'], S.cache.pgpRows || []); };
    $('#pf-sync').onclick = syncPgp;
  }
  $('#pg-tab').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/pgp-keys', S.pf.removed ? { removed: 1 } : {}).then(function (d) {
    if (!d.enabled) { v.innerHTML = '<div class="card"><h2>PGP keys are not available yet</h2><p class="muted">' + esc(d.reason) + '</p></div>'; return; }
    S.cache.pgp = d;
    setPgpBadge(d.summary);
    renderPgp();
  }, function (e) { $('#pg-tab').innerHTML = '<div class="empty bad">' + esc(e.message) + '</div>'; });
}
function syncPgp() {
  var b = $('#pf-sync');
  b.disabled = true;
  b.textContent = 'Syncing…';
  request('POST', 'api/pgp-keys/sync').then(function (r) {
    toast('Synced ' + r.keys + ' PGP keys from CPI' + (r.removed ? ', ' + r.removed + ' removed' : ''));
    return loadPgp();
  }).catch(fail).then(function () { b.disabled = false; b.textContent = 'Sync from CPI now'; });
}
function pgpMatches(k, f) {
  if (f.state === 'attention' && ['expired', 'critical', 'warning'].indexOf(k.state) < 0) return false;
  if (f.state && f.state !== 'attention' && k.state !== f.state) return false;
  if (f.state && k.removedAt) return false;
  if (f.ring && k.keyType !== f.ring) return false;
  if (f.q && [k.primaryUserId, k.userIds.join(' '), k.keyId, k.fingerprint, k.subkeys.map(function (s) { return s.keyId; }).join(' ')].join(' ').toLowerCase().indexOf(f.q.replace(/\s+/g, ' ')) < 0
    && k.fingerprint.toLowerCase().indexOf(f.q.replace(/\s+/g, '')) < 0) return false;
  return true;
}
function renderPgp() {
  var d = S.cache.pgp, f = S.pf, sum = d.summary;
  $('#pg-kpis').innerHTML =
    pickKpi('pf', 'expired', 'Expired', fmt(sum.expired), 'renew or remove now', sum.expired ? 'alert' : '') +
    pickKpi('pf', 'critical', 'Expires within ' + d.criticalDays + ' days', fmt(sum.critical), 'ask the partner for a new key', sum.critical ? 'alert' : '') +
    pickKpi('pf', 'warning', 'Expires within ' + d.warnDays + ' days', fmt(sum.warning), 'coming up', sum.warning ? 'warn' : '') +
    pickKpi('pf', 'ok', 'Valid', fmt(sum.ok), 'more than ' + d.warnDays + ' days left', 'good') +
    pickKpi('pf', 'never', 'No expiry', fmt(sum.never), 'key has no end date', '') +
    pickKpi('pf', '', 'All keys', fmt(sum.total), fmt(sum.public) + ' public · ' + fmt(sum.secret) + ' secret', '');
  kpiPick('#pg-kpis', 'pf', f.state, renderPgp);
  $('#pf-state').innerHTML = opts([['', 'All statuses'], ['attention', 'Needs attention (expired or expiring)'], ['expired', 'Expired'], ['critical', 'Expires within ' + d.criticalDays + ' days'], ['warning', 'Expires within ' + d.warnDays + ' days'], ['ok', 'Valid'], ['never', 'No expiry']], f.state);
  $('#pf-ring').innerHTML = opts([['', 'Both keyrings'], ['Public', 'Public keyring (partner keys)'], ['Secret', 'Secret keyring (our keys)']], f.ring);
  $('#pf-removed').checked = f.removed;
  $('#pf-sync').hidden = !d.canSync;
  var ls = d.lastSync, wf = 'the n8n workflow "CPI PGP Keys → Postgres"';
  $('#pg-fetched').textContent = ls ? 'Last synced from CPI ' + dt(ls.at) + ' (' + (ls.source || 'unknown') + ', ' + fmt(ls.keys) + ' keys)' : 'Never synced';
  $('#pg-sync').innerHTML = !ls
    ? '<div class="card mt" style="margin-bottom:12px"><b class="bad">No PGP key data yet.</b> <span class="muted">Run ' + esc(wf) + ' once' + (d.canSync ? ' or press "Sync from CPI now"' : '') + '.</span></div>'
    : d.stale
      ? '<div class="card" style="margin-bottom:12px"><b class="bad">This data may be out of date:</b> <span class="muted">the last sync was ' + esc(dt(ls.at)) + ', more than ' + d.staleHours + ' hours ago. Check that ' + esc(wf) + ' is active and succeeds.</span></div>'
      : '';
  var rings = d.keyrings || [];
  $('#pg-rings').hidden = !rings.length;
  $('#pg-rings').innerHTML = '<h2>Keyrings <small>as deployed in CPI</small></h2><table><thead><tr><th>Keyring</th><th>Status</th><th>Last changed</th><th>By</th></tr></thead><tbody>' +
    rings.map(function (g) {
      return '<tr><td><b>' + esc(g.name) + '</b> <span class="muted small">' + esc(g.type || '') + '</span></td><td>' + (g.status === 'DEPLOYED' ? pill('Deployed', 'Resolved') : pill(g.status || 'Unknown', 'Open')) +
        (g.errors ? '<div class="small bad">' + esc(g.errors) + '</div>' : '') + '</td><td class="nowrap">' + esc(dtFull(g.lastModifiedTime)) + '</td><td class="small">' + esc(g.lastModifiedBy) + '</td></tr>';
    }).join('') + '</tbody></table>';
  $('#pg-note').textContent = 'PGP keys in the CPI PGP public keyring (partner keys used to encrypt or verify) and secret keyring (our own keys used to decrypt or sign). ' +
    'A key stops working when its primary key or all of its encryption subkeys expire; the earlier date is shown. Expires soon = less than ' + d.criticalDays + ' days left; Expiring = less than ' + d.warnDays + ' days (CERT_CRITICAL_DAYS / CERT_WARN_DAYS). ' +
    'This page only shows keys; import or remove keys in CPI. The data comes from the database, which ' + wf + ' fills.';
  var rows = d.items.filter(function (k) { return pgpMatches(k, f); });
  S.cache.pgpRows = rows;
  $('#pg-count').textContent = fmt(rows.length) + ' of ' + fmt(d.items.length) + ' keys' + (sum.removed ? ' (' + fmt(sum.removed) + ' removed)' : '');
  if (!rows.length) { $('#pg-tab').innerHTML = '<div class="empty">' + (d.items.length ? 'No PGP keys match these filters.' : 'There are no PGP keys in CPI.') + '</div>'; return; }
  $('#pg-tab').innerHTML = '<table><thead><tr><th>Status</th><th>Owner (user ID)</th><th>Keyring</th><th>Key ID</th><th>Algorithm</th><th>Created</th><th>Valid until</th><th class="num">Days left</th></tr></thead><tbody>' +
    rows.map(function (k, i) {
      return '<tr class="click" data-i="' + i + '"><td>' + pgpPill(k) + '</td><td><b>' + esc(k.name || k.primaryUserId) + '</b>' + (k.email ? '<div class="muted small">' + esc(k.email) + '</div>' : '') + '</td>' +
        '<td class="small">' + esc(k.keyType) + '</td><td class="mono nowrap">' + esc(keyIdText(k.keyId)) + '</td>' +
        '<td class="small">' + esc([k.algorithm, k.keyLength].filter(Boolean).join(' · ')) + '</td><td class="nowrap">' + dateOnly(k.createdAt) + '</td>' +
        '<td class="nowrap">' + (k.validUntil ? dateOnly(k.validUntil) + (k.limitedBy === 'subkey' ? ' <span class="muted small" title="An encryption subkey ends before the primary key">(subkey)</span>' : '') : '<span class="muted">Never</span>') + '</td>' +
        '<td class="num nowrap' + (k.state === 'expired' || k.state === 'critical' ? ' bad' : '') + '">' + daysText(k) + '</td></tr>';
    }).join('') + '</tbody></table>';
  $$('#pg-tab tr[data-i]').forEach(function (t) { t.onclick = function () { openPgp(rows[+t.dataset.i]); }; });
}
function openPgp(k) {
  var subs = k.subkeys.length
    ? '<h3 style="margin-top:20px">Subkeys</h3><div class="scroll"><table><thead><tr><th>Key ID</th><th>Use</th><th>Algorithm</th><th>Created</th><th>Valid until</th><th>CPI status</th></tr></thead><tbody>' +
      k.subkeys.map(function (s) {
        return '<tr><td class="mono nowrap">' + esc(keyIdText(s.keyId)) + '</td><td class="small">' + esc(s.flags) + '</td><td class="small">' + esc([s.algorithm, s.keyLength].filter(Boolean).join(' · ')) + '</td>' +
          '<td class="nowrap">' + dateOnly(s.createdAt) + '</td><td class="nowrap">' + (s.validUntil ? dateOnly(s.validUntil) : '<span class="muted">Never</span>') + '</td><td class="small">' + esc(s.cpiState) + '</td></tr>';
      }).join('') + '</tbody></table></div>'
    : '';
  openDrawer(drawerHead('PGP key: ' + (k.name || k.keyId)) +
    '<div class="row" style="margin-bottom:12px">' + pgpPill(k) + '<span class="muted">' + esc(daysText(k)) + '</span></div>' +
    '<div class="kv">' +
      kv('Primary user ID', '<b>' + esc(k.primaryUserId) + '</b>') +
      (k.userIds.length > 1 ? kv('Other user IDs', k.userIds.filter(function (u) { return u !== k.primaryUserId; }).map(esc).join('<br>')) : '') +
      kv('Keyring', esc(k.keyType === 'Secret' ? 'Secret keyring (our own key)' : k.keyType === 'Public' ? 'Public keyring (partner key)' : k.keyType)) +
      kv('Key ID', '<span class="mono">' + esc(keyIdText(k.keyId)) + '</span>') +
      kv('Fingerprint', '<span class="mono">' + esc(keyIdText(k.fingerprint)) + '</span>') +
      kv('Algorithm', esc([k.algorithm, k.keyLength ? k.keyLength + ' bit' : ''].filter(Boolean).join(', '))) + kv('Use', esc(k.flags)) +
      kv('Created', esc(dtFull(k.createdAt))) +
      kv('Primary key valid until', k.primaryValidUntil ? esc(dtFull(k.primaryValidUntil)) : 'Never expires') +
      kv('Key works until', k.validUntil ? '<b>' + esc(dtFull(k.validUntil)) + '</b>' + (k.limitedBy === 'subkey' ? ' <span class="muted">(the encryption subkey ends first)</span>' : '') : 'No end date') +
      kv('CPI status', esc(k.cpiState)) + kv('CPI error', k.errorInformation ? '<span class="bad">' + esc(k.errorInformation) + '</span>' : '') +
      kv('Last changed in CPI', esc(dtFull(k.modifiedOn))) +
      kv('First seen', esc(dtFull(k.firstSeenAt))) + kv('Last seen in keyring', esc(dtFull(k.lastSeenAt))) +
      (k.removedAt ? kv('Removed from keyring', '<b>' + esc(dtFull(k.removedAt)) + '</b>') : '') +
    '</div>' + subs +
    '<p class="muted small" style="margin-top:20px">' + (k.keyType === 'Secret'
      ? 'This is one of our own keys: create a new key pair, send the new public key to the partners who use it, then add it to the secret keyring in CPI.'
      : 'This is a partner key: ask the owner (' + esc(k.email || 'the partner') + ') for a renewed public key and add it to the public keyring in CPI.') +
    ' Keys are managed in Integration Suite under Monitor → Integrations and APIs → Manage Security → PGP Keys. The change shows here after the next sync.</p>');
}

/* ---------- Security material (CPI credentials and secure parameters, from the database) ---------- */
var SM_STATES = { error: 'Not deployed', old: 'Due for rotation', ok: 'OK' };
var SM_PILL = { error: 'cert-expired', old: 'cert-warning', ok: 'cert-ok' };
var SM_KINDS = { user: 'User credentials', oauth2: 'OAuth2 client credentials', secure_param: 'Secure parameter', successfactors: 'SuccessFactors', openconnectors: 'Open Connectors', other: 'Other' };
S.sf = { state: '', kind: '', q: '', removed: false };

function smPill(m) {
  if (m.removedAt) return '<span class="pill">Removed</span>';
  return '<span class="pill ' + SM_PILL[m.state] + '">' + esc(SM_STATES[m.state] || m.state) + '</span>';
}
function setSecmatBadge(sum) { setBadge('#sec-badge', sum ? sum.error : 0); }
function smAgeText(m) {
  if (m.ageDays == null) return '–';
  if (m.ageDays >= 730) return (m.ageDays / 365).toFixed(1).replace(/\.0$/, '') + ' y';
  return fmt(m.ageDays) + ' d';
}
function loadSecmat() {
  var v = $('#v-secmat');
  if (!$('#sm-tab', v)) {
    v.innerHTML = '<div class="grid kpis" id="sm-kpis"></div>' +
      '<div class="filters mt"><select id="sf-state" aria-label="Status"></select><select id="sf-kind" aria-label="Type"></select>' +
      '<input id="sf-q" type="search" placeholder="Search name, user, client ID, description or deployed by" style="min-width:240px;flex:1">' +
      '<label class="check"><input type="checkbox" id="sf-removed"> Show removed</label>' +
      '<button class="btn" id="sf-csv">Export CSV</button><button class="btn" id="sf-sync" hidden>Sync from CPI now</button></div>' +
      '<div id="sm-sync"></div>' +
      '<div class="card"><div class="row" style="margin-bottom:8px"><b id="sm-count"></b><span class="sp"></span><span class="muted small" id="sm-fetched"></span></div><div class="scroll" id="sm-tab"></div></div>' +
      '<p class="muted small" id="sm-note"></p>';
    $('#sf-state').onchange = function () { S.sf.state = this.value; renderSecmat(); };
    $('#sf-kind').onchange = function () { S.sf.kind = this.value; renderSecmat(); };
    $('#sf-q').oninput = function () { S.sf.q = this.value.trim().toLowerCase(); renderSecmat(); };
    $('#sf-removed').onchange = function () { S.sf.removed = this.checked; loadSecmat().catch(fail); };
    $('#sf-csv').onclick = function () {
      downloadCsv('cpi-security-material.csv', ['state', 'name', 'type', 'user', 'description', 'status', 'deployedOn', 'ageDays', 'deployedBy', 'tokenUrl', 'companyId', 'removedAt'],
        (S.cache.smRows || []).map(function (m) { return Object.assign({}, m, { type: SM_KINDS[m.kind] }); }));
    };
    $('#sf-sync').onclick = syncSecmat;
  }
  $('#sm-tab').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/security-material', S.sf.removed ? { removed: 1 } : {}).then(function (d) {
    if (!d.enabled) { v.innerHTML = '<div class="card"><h2>Security material is not available yet</h2><p class="muted">' + esc(d.reason) + '</p></div>'; return; }
    S.cache.secmat = d;
    setSecmatBadge(d.summary);
    renderSecmat();
  }, function (e) { $('#sm-tab').innerHTML = '<div class="empty bad">' + esc(e.message) + '</div>'; });
}
function syncSecmat() {
  var b = $('#sf-sync');
  b.disabled = true;
  b.textContent = 'Syncing…';
  request('POST', 'api/security-material/sync').then(function (r) {
    toast('Synced ' + r.items + ' security material artifacts from CPI' + (r.removed ? ', ' + r.removed + ' removed' : ''));
    return loadSecmat();
  }).catch(fail).then(function () { b.disabled = false; b.textContent = 'Sync from CPI now'; });
}
function secmatMatches(m, f) {
  if (f.state && (m.removedAt || m.state !== f.state)) return false;
  if (f.kind && m.kind !== f.kind) return false;
  if (f.q && [m.name, m.user, m.description, m.deployedBy, m.tokenUrl, m.companyId].join(' ').toLowerCase().indexOf(f.q) < 0) return false;
  return true;
}
function renderSecmat() {
  var d = S.cache.secmat, f = S.sf, sum = d.summary, k = sum.kinds;
  var years = d.rotateDays % 365 === 0 ? (d.rotateDays / 365) + (d.rotateDays === 365 ? ' year' : ' years') : d.rotateDays + ' days';
  $('#sm-kpis').innerHTML =
    pickKpi('sf', 'error', 'Not deployed', fmt(sum.error), 'CPI could not deploy it', sum.error ? 'alert' : '') +
    pickKpi('sf', 'old', 'Not changed for ' + years, fmt(sum.old), 'password or secret may be due for rotation', sum.old ? 'warn' : '') +
    pickKpi('sf', 'ok', 'OK', fmt(sum.ok), 'deployed and changed within ' + years, 'good') +
    kpi('User credentials', fmt(k.user + k.successfactors + k.openconnectors + k.other), [k.successfactors ? fmt(k.successfactors) + ' SuccessFactors' : '', k.openconnectors ? fmt(k.openconnectors) + ' Open Connectors' : ''].filter(Boolean).join(' · ') || 'user name and password') +
    kpi('OAuth2 client credentials', fmt(k.oauth2), 'client ID and secret') +
    kpi('Secure parameters', fmt(k.secure_param), 'single secret value') +
    pickKpi('sf', '', 'All security material', fmt(sum.total), sum.removed ? fmt(sum.removed) + ' removed' : 'in CPI', '');
  kpiPick('#sm-kpis', 'sf', f.state, renderSecmat);
  $('#sf-state').innerHTML = opts([['', 'All statuses'], ['error', 'Not deployed'], ['old', 'Not changed for ' + years], ['ok', 'OK']], f.state);
  $('#sf-kind').innerHTML = opts([['', 'All types']].concat(Object.keys(SM_KINDS).filter(function (x) { return k[x] || x === f.kind; }).map(function (x) { return [x, SM_KINDS[x]]; })), f.kind);
  $('#sf-removed').checked = f.removed;
  $('#sf-sync').hidden = !d.canSync;
  var ls = d.lastSync, wf = 'the n8n workflow "CPI Security Material → Postgres"';
  $('#sm-fetched').textContent = ls ? 'Last synced from CPI ' + dt(ls.at) + ' (' + (ls.source || 'unknown') + ', ' + fmt(ls.items) + ' artifacts)' : 'Never synced';
  $('#sm-sync').innerHTML = !ls
    ? '<div class="card mt" style="margin-bottom:12px"><b class="bad">No security material data yet.</b> <span class="muted">Run ' + esc(wf) + ' once' + (d.canSync ? ' or press "Sync from CPI now"' : '') + '.</span></div>'
    : d.stale
      ? '<div class="card" style="margin-bottom:12px"><b class="bad">This data may be out of date:</b> <span class="muted">the last sync was ' + esc(dt(ls.at)) + ', more than ' + d.staleHours + ' hours ago. Check that ' + esc(wf) + ' is active and succeeds.</span></div>'
      : '';
  $('#sm-note').textContent = 'User credentials, OAuth2 client credentials and secure parameters deployed in CPI (Monitor → Integrations and APIs → Manage Security → Security Material). ' +
    'Passwords, client secrets and secure parameter values are never read or shown, only names, users and when they were last deployed. ' +
    'Not changed for ' + years + ' = last deployed ' + d.rotateDays + ' or more days ago (SECMAT_ROTATE_DAYS). Keystore certificates are on the Certificates menu and PGP keys on the PGP keys menu. ' +
    'The data comes from the database, which ' + wf + ' fills.';
  var rows = d.items.filter(function (m) { return secmatMatches(m, f); });
  S.cache.smRows = rows;
  $('#sm-count').textContent = fmt(rows.length) + ' of ' + fmt(d.items.length) + ' artifacts' + (sum.removed ? ' (' + fmt(sum.removed) + ' removed)' : '');
  if (!rows.length) { $('#sm-tab').innerHTML = '<div class="empty">' + (d.items.length ? 'No security material matches these filters.' : 'There is no security material in CPI.') + '</div>'; return; }
  $('#sm-tab').innerHTML = '<table><thead><tr><th>Status</th><th>Name</th><th>Type</th><th>User / client ID</th><th>Last deployed</th><th class="num">Age</th><th>Deployed by</th></tr></thead><tbody>' +
    rows.map(function (m, i) {
      return '<tr class="click" data-i="' + i + '"><td>' + smPill(m) + '</td><td><b>' + esc(m.name) + '</b>' + (m.description ? '<div class="muted small">' + esc(short(m.description, 80)) + '</div>' : '') + '</td>' +
        '<td class="small">' + esc(SM_KINDS[m.kind]) + '</td><td class="small mono">' + esc(short(m.user, 48)) + '</td>' +
        '<td class="nowrap">' + dateOnly(m.deployedOn) + '</td><td class="num nowrap' + (m.state === 'old' ? ' warn' : '') + '">' + smAgeText(m) + '</td>' +
        '<td class="small">' + esc(m.deployedBy) + '</td></tr>';
    }).join('') + '</tbody></table>';
  $$('#sm-tab tr[data-i]').forEach(function (t) { t.onclick = function () { openSecmat(rows[+t.dataset.i]); }; });
}
function openSecmat(m) {
  var secret = m.kind === 'oauth2' ? 'client secret' : m.kind === 'secure_param' ? 'secure parameter value' : 'password';
  openDrawer(drawerHead('Security material: ' + m.name) +
    '<div class="row" style="margin-bottom:12px">' + smPill(m) + '<span class="muted">' + (m.ageDays != null ? 'last deployed ' + esc(smAgeText(m)) + ' ago' : '') + '</span></div>' +
    '<div class="kv">' +
      kv('Name', '<b>' + esc(m.name) + '</b>') +
      kv('Type', esc(SM_KINDS[m.kind]) + (m.cpiKind && m.cpiKind !== 'default' ? ' <span class="muted small">(' + esc(m.cpiKind) + ')</span>' : '')) +
      kv('Description', esc(m.description)) +
      kv(m.kind === 'oauth2' ? 'Client ID' : 'User', m.user ? '<span class="mono">' + esc(m.user) + '</span>' : '') +
      kv('Company ID', esc(m.companyId)) +
      kv('Token service URL', m.tokenUrl ? '<span class="mono small">' + esc(m.tokenUrl) + '</span>' : '') +
      kv('Client authentication', esc(m.clientAuthentication === 'header' ? 'Send as basic authentication header' : m.clientAuthentication === 'body' ? 'Send as request body parameters' : m.clientAuthentication)) +
      kv('Scope', esc(m.scope)) + kv('Resource', esc(m.resource)) + kv('Audience', esc(m.audience)) +
      kv('CPI status', m.status === 'DEPLOYED' ? pill('Deployed', 'Resolved') : m.status ? pill(m.status, 'Open') : '') +
      kv('Last deployed', '<b>' + esc(dtFull(m.deployedOn)) + '</b>') + kv('Deployed by', esc(m.deployedBy)) +
      kv('First seen', esc(dtFull(m.firstSeenAt))) + kv('Last seen in CPI', esc(dtFull(m.lastSeenAt))) +
      (m.removedAt ? kv('Removed from CPI', '<b>' + esc(dtFull(m.removedAt)) + '</b>') : '') +
    '</div>' +
    '<p class="muted small" style="margin-top:20px">The ' + secret + ' is never read or shown here. ' +
    (m.state === 'old' ? 'It has not been changed for ' + esc(smAgeText(m)) + ': check with the owner of the target system whether it should be rotated. ' : '') +
    (m.state === 'error' ? 'CPI reports it as ' + esc(m.status) + ': open it in CPI and deploy it again. ' : '') +
    'Security material is managed in Integration Suite under Monitor → Integrations and APIs → Manage Security → Security Material. A change shows here after the next sync.</p>');
}

/* ---------- Locks and Message queues (CPI runtime, from the database) ---------- */
var LOCK_STATES = { locked: 'Locked', old: 'Locked a long time', released: 'Unlocked' };
var Q_STATES = { full: 'Full', critical: 'Nearly full', failed: 'Failed messages', inactive: 'Inactive', waiting: 'Messages waiting', ok: 'OK', removed: 'Removed' };
var Q_PILL = { full: 'cert-expired', critical: 'cert-critical', failed: 'cert-critical', inactive: 'cert-warning', waiting: 'tk', ok: 'cert-ok', removed: '' };
S.lf = { state: '', type: '', who: '', q: '', released: false };
S.qf = { state: '', q: '', busy: false, removed: false };

function ago(min) {
  if (min == null) return '–';
  if (min < 60) return min + ' min';
  if (min < 1440) return Math.floor(min / 60) + ' h ' + (min % 60) + ' min';
  return Math.floor(min / 1440) + ' d ' + Math.floor((min % 1440) / 60) + ' h';
}
function minutesSince(s) { return s ? Math.max(0, Math.floor((Date.now() - Date.parse(s)) / 60000)) : null; }
function bytes(n) {
  if (n == null) return '–';
  var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i ? n.toFixed(n < 10 ? 1 : 0) : n) + ' ' + u[i];
}
function setBadge(id, n, title) { var b = $(id); b.textContent = n > 99 ? '99+' : String(n); b.hidden = !n; if (title) b.title = title; }
function setRuntimeBadges(kind, d) {
  if (!d || !d.enabled) return;
  if (kind === 'locks') setBadge('#lock-badge', d.summary.old);
  else setBadge('#queue-badge', d.summary.failed + d.summary.full + d.summary.critical);
}
function staleBox(d, what) {
  var ls = d.lastSync, wf = 'the n8n workflow "CPI Locks & Queues → Postgres"';
  if (!ls) return '<div class="card" style="margin-bottom:12px"><b class="bad">No ' + what + ' data yet.</b> <span class="muted">Run ' + wf + ' once' + (d.canSync ? ' or press "Sync from CPI now"' : '') + '.</span></div>';
  if (d.stale) return '<div class="card" style="margin-bottom:12px"><b class="bad">This data may be out of date:</b> <span class="muted">the last sync was ' + esc(dt(ls.at)) + ', more than ' + d.staleMinutes + ' minutes ago. Check that ' + wf + ' is active and succeeds.</span></div>';
  return '';
}
function syncedText(d) { return d.lastSync ? 'Last synced from CPI ' + dt(d.lastSync.at) + ' (' + (d.lastSync.source || 'unknown') + ')' : 'Never synced'; }
function syncRuntime(btn, reload) {
  btn.disabled = true;
  btn.textContent = 'Syncing…';
  request('POST', 'api/runtime/sync').then(function (r) {
    toast('Synced ' + r.locks + ' locks and ' + r.queues + ' queues from CPI' + (r.errors.length ? ' (' + r.errors.length + ' problems: ' + r.errors[0] + ')' : ''), r.errors.length > 0);
    return reload();
  }).catch(fail).then(function () { btn.disabled = false; btn.textContent = 'Sync from CPI now'; });
}
function kpiPick(sel, key, state, render) {
  $$(sel + ' [data-st]').forEach(function (el) {
    var pick = function () { S[key].state = S[key].state === el.dataset.st ? '' : el.dataset.st; render(); };
    el.onclick = pick;
    el.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } };
  });
}
function pickKpi(key, state, label, value, sub, cls) {
  return '<div class="card kpi click ' + (cls || '') + (S[key].state === state ? ' sel' : '') + '" data-st="' + state + '" role="button" tabindex="0">' +
    '<div class="l">' + esc(label) + '</div><div class="v">' + value + '</div><div class="s">' + esc(sub) + '</div></div>';
}
function downloadCsv(name, cols, rows) {
  var q = function (v) { v = v == null ? '' : Array.isArray(v) ? v.join('; ') : String(v); return '"' + v.split('"').join('""') + '"'; };
  var csv = cols.join(',') + NL + rows.map(function (r) { return cols.map(function (c) { return q(r[c]); }).join(','); }).join(NL);
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = name;
  a.click();
  toast('Exported ' + rows.length + ' rows');
}

/* Locks (design-time artifact locks) */
function lockPill(l) { return '<span class="pill ' + ({ locked: 'tk', old: 'cert-critical', released: '' })[l.state] + '">' + esc(LOCK_STATES[l.state]) + '</span>'; }
function loadLocks() {
  var v = $('#v-locks');
  if (!$('#lk-tab', v)) {
    v.innerHTML = '<div class="grid kpis" id="lk-kpis"></div>' +
      '<div class="filters mt"><select id="lf-state" aria-label="Status"></select><select id="lf-type" aria-label="Artifact type"></select><select id="lf-who" aria-label="Locked by"></select>' +
      '<input id="lf-q" type="search" placeholder="Search artifact or package" style="min-width:240px;flex:1">' +
      '<label class="check"><input type="checkbox" id="lf-rel"> Show unlocked (last 7 days)</label>' +
      '<button class="btn" id="lf-csv">Export CSV</button><button class="btn" id="lf-sync" hidden>Sync from CPI now</button></div>' +
      '<div id="lk-stale"></div>' +
      '<div class="card"><div class="row" style="margin-bottom:8px"><b id="lk-count"></b><span class="sp"></span><span class="muted small" id="lk-synced"></span></div><div class="scroll" id="lk-tab"></div></div>' +
      '<p class="muted small" id="lk-note"></p>';
    $('#lf-state').onchange = function () { S.lf.state = this.value; renderLocks(); };
    $('#lf-type').onchange = function () { S.lf.type = this.value; renderLocks(); };
    $('#lf-who').onchange = function () { S.lf.who = this.value; renderLocks(); };
    $('#lf-q').oninput = function () { S.lf.q = this.value.trim().toLowerCase(); renderLocks(); };
    $('#lf-rel').onchange = function () { S.lf.released = this.checked; loadLocks().catch(fail); };
    $('#lf-csv').onclick = function () { downloadCsv('cpi-designtime-locks.csv', ['state', 'artifactName', 'artifactId', 'artifactType', 'packageName', 'lockedBy', 'createdAt', 'ageMinutes', 'releasedAt'], S.cache.lockRows || []); };
    $('#lf-sync').onclick = function () { syncRuntime(this, loadLocks); };
  }
  $('#lk-tab').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/locks', S.lf.released ? { released: 7 } : {}).then(function (d) {
    if (!d.enabled) { v.innerHTML = '<div class="card"><h2>Locks are not available yet</h2><p class="muted">' + esc(d.reason) + '</p></div>'; return; }
    S.cache.locks = d;
    setRuntimeBadges('locks', d);
    renderLocks();
  }, function (e) { $('#lk-tab').innerHTML = '<div class="empty bad">' + esc(e.message) + '</div>'; });
}
function renderLocks() {
  var d = S.cache.locks, f = S.lf, sum = d.summary;
  var current = d.items.filter(function (l) { return l.state !== 'released'; });
  var oldest = current.reduce(function (m, l) { return l.ageMinutes != null && l.ageMinutes > m ? l.ageMinutes : m; }, -1);
  var types = Object.keys(sum.types).sort(), people = Object.keys(sum.people).sort();
  LOCK_STATES.old = 'Locked over ' + d.warnHours + ' h';
  $('#lk-kpis').innerHTML =
    pickKpi('lf', 'current', 'Locked artifacts', fmt(sum.locked + sum.old), types.map(function (t) { return t + ' ' + sum.types[t]; }).join(' · ') || 'nothing is locked', '') +
    pickKpi('lf', 'old', 'Locked over ' + d.warnHours + ' hours', fmt(sum.old), 'probably forgotten, ask the person to unlock', sum.old ? 'alert' : 'good') +
    '<div class="card kpi"><div class="l">Oldest lock</div><div class="v">' + esc(oldest < 0 ? '–' : ago(oldest)) + '</div><div class="s">time since the artifact was locked</div></div>' +
    '<div class="card kpi"><div class="l">People holding locks</div><div class="v">' + fmt(people.length) + '</div><div class="s">' + esc(people.slice(0, 3).join(', ') + (people.length > 3 ? ', …' : '')) + '</div></div>' +
    (f.released ? pickKpi('lf', 'released', 'Unlocked', fmt(sum.released), 'in the last 7 days', '') : '');
  kpiPick('#lk-kpis', 'lf', f.state, renderLocks);
  $('#lf-state').innerHTML = opts([['', 'All statuses'], ['current', 'Locked now'], ['locked', 'Locked under ' + d.warnHours + ' h'], ['old', 'Locked over ' + d.warnHours + ' h'], ['released', 'Unlocked']], f.state);
  var allTypes = [], allPeople = [];
  d.items.forEach(function (l) {
    if (l.artifactType && allTypes.indexOf(l.artifactType) < 0) allTypes.push(l.artifactType);
    if (l.lockedBy && allPeople.indexOf(l.lockedBy) < 0) allPeople.push(l.lockedBy);
  });
  $('#lf-type').innerHTML = opts([['', 'All artifact types']].concat(allTypes.sort().map(function (t) { return [t, t]; })), f.type);
  $('#lf-who').innerHTML = opts([['', 'Locked by anyone']].concat(allPeople.sort().map(function (t) { return [t, t]; })), f.who);
  $('#lf-rel').checked = f.released;
  $('#lf-sync').hidden = !d.canSync;
  $('#lk-synced').textContent = syncedText(d);
  $('#lk-stale').innerHTML = staleBox(d, 'lock');
  $('#lk-note').textContent = 'Design-time artifact locks from CPI (Monitor → Integrations and APIs → Manage Design-Time Artifact Locks): an iFlow, value mapping, script collection or other artifact that someone opened for editing, so nobody else can change it. ' +
    'Locks held for ' + d.warnHours + ' hours or more are flagged (LOCK_WARN_HOURS). This page only shows locks; unlock artifacts in CPI. The data comes from the database, which the n8n workflow "CPI Locks & Queues → Postgres" fills.';
  var rows = d.items.filter(function (l) {
    if (f.state === 'current' && l.state === 'released') return false;
    if (f.state && f.state !== 'current' && l.state !== f.state) return false;
    if (f.type && l.artifactType !== f.type) return false;
    if (f.who && l.lockedBy !== f.who) return false;
    if (f.q && [l.artifactName, l.artifactId, l.packageName, l.packageId].join(' ').toLowerCase().indexOf(f.q) < 0) return false;
    return true;
  });
  S.cache.lockRows = rows;
  $('#lk-count').textContent = fmt(rows.length) + ' of ' + fmt(d.items.length) + ' locks';
  if (!rows.length) { $('#lk-tab').innerHTML = '<div class="empty">' + (d.items.length ? 'No locks match these filters.' : 'No artifact is locked in CPI right now.') + '</div>'; return; }
  $('#lk-tab').innerHTML = '<table><thead><tr><th>Status</th><th>Artifact</th><th>Type</th><th>Package</th><th>Locked by</th><th>Locked since</th><th class="num">Locked for</th></tr></thead><tbody>' +
    rows.map(function (l, i) {
      return '<tr class="click" data-i="' + i + '"><td>' + lockPill(l) + '</td><td><b>' + esc(l.artifactName) + '</b>' + (l.artifactId && l.artifactId !== l.artifactName ? '<div class="muted small">' + esc(l.artifactId) + '</div>' : '') + '</td>' +
        '<td class="nowrap">' + esc(l.artifactType) + '</td><td class="small">' + esc(l.packageName) + '</td><td class="nowrap">' + esc(l.lockedBy) + '</td>' +
        '<td class="nowrap">' + dt(l.createdAt) + '</td>' +
        '<td class="num nowrap' + (l.state === 'old' ? ' bad' : '') + '">' + (l.releasedAt ? '<span class="muted">unlocked ' + dt(l.releasedAt) + '</span>' : esc(ago(l.ageMinutes))) + '</td></tr>';
    }).join('') + '</tbody></table>';
  $$('#lk-tab tr[data-i]').forEach(function (t) { t.onclick = function () { openLock(rows[+t.dataset.i]); }; });
}
function openLock(l) {
  openDrawer(drawerHead('Lock: ' + l.artifactName) +
    '<div class="row" style="margin-bottom:12px">' + lockPill(l) + '<span class="muted">locked ' + esc(ago(l.ageMinutes)) + ' ago by ' + esc(l.lockedBy || 'unknown') + '</span></div>' +
    '<div class="kv">' +
      kv('Artifact', '<b>' + esc(l.artifactName) + '</b>') + kv('Artifact ID', '<span class="mono">' + esc(l.artifactId) + '</span>') +
      kv('Type', esc(l.artifactType)) + kv('Package', esc(l.packageName) + (l.packageId && l.packageId !== l.packageName ? ' <span class="muted mono">(' + esc(l.packageId) + ')</span>' : '')) +
      kv('Locked by', '<b>' + esc(l.lockedBy) + '</b>') + kv('Locked since', esc(dtFull(l.createdAt))) +
      kv('Resource ID', '<span class="mono">' + esc(l.id) + '</span>') +
      kv('First seen', esc(dtFull(l.firstSeenAt))) + kv('Last seen in CPI', esc(dtFull(l.lastSeenAt))) +
      (l.releasedAt ? kv('Unlocked', '<b>' + esc(dtFull(l.releasedAt)) + '</b>') : '') +
    '</div>' +
    '<p class="muted small" style="margin-top:20px">Ask ' + esc(l.lockedBy || 'the person') + ' to save or cancel the edit. An administrator can also unlock it in Integration Suite → Monitor → Integrations and APIs → Manage Design-Time Artifact Locks (unsaved changes are lost). It disappears here after the next sync.</p>');
}

/* Message queues */
function queuePill(q) { return '<span class="pill ' + (Q_PILL[q.state] || '') + '">' + esc(Q_STATES[q.state] || q.state) + '</span>'; }
function loadQueues() {
  var v = $('#v-queues');
  if (!$('#qu-tab', v)) {
    v.innerHTML = '<div class="grid kpis" id="qu-kpis"></div><div id="qu-warn"></div>' +
      '<div class="filters mt"><select id="qf-state" aria-label="Status"></select>' +
      '<input id="qf-q" type="search" placeholder="Search queue or iFlow name" style="min-width:240px;flex:1">' +
      '<label class="check"><input type="checkbox" id="qf-busy"> Only queues with messages</label>' +
      '<label class="check"><input type="checkbox" id="qf-removed"> Show removed</label>' +
      '<button class="btn" id="qf-csv">Export CSV</button><button class="btn" id="qf-sync" hidden>Sync from CPI now</button></div>' +
      '<div id="qu-stale"></div>' +
      '<div class="card"><div class="row" style="margin-bottom:8px"><b id="qu-count"></b><span class="sp"></span><span class="muted small" id="qu-synced"></span></div><div class="scroll" id="qu-tab"></div></div>' +
      '<p class="muted small">JMS message queues from CPI (Monitor → Integrations and APIs → Manage Stores → Message Queues). Open a queue to see its messages. ' +
      'This page only shows queues; retry, move or delete messages in CPI. The data comes from the database, which the n8n workflow "CPI Locks &amp; Queues → Postgres" fills.</p>';
    $('#qf-state').onchange = function () { S.qf.state = this.value; renderQueues(); };
    $('#qf-q').oninput = function () { S.qf.q = this.value.trim().toLowerCase(); renderQueues(); };
    $('#qf-busy').onchange = function () { S.qf.busy = this.checked; renderQueues(); };
    $('#qf-removed').onchange = function () { S.qf.removed = this.checked; loadQueues().catch(fail); };
    $('#qf-csv').onclick = function () { downloadCsv('cpi-message-queues.csv', ['state', 'name', 'messages', 'failed', 'oldest', 'sizeBytes', 'fillGrade', 'active', 'iflows'], S.cache.queueRows || []); };
    $('#qf-sync').onclick = function () { syncRuntime(this, loadQueues); };
  }
  $('#qu-tab').innerHTML = '<div class="empty">Loading…</div>';
  return get('api/queues', S.qf.removed ? { removed: 1 } : {}).then(function (d) {
    if (!d.enabled) { v.innerHTML = '<div class="card"><h2>Message queues are not available yet</h2><p class="muted">' + esc(d.reason) + '</p></div>'; return; }
    S.cache.queues = d;
    setRuntimeBadges('queues', d);
    renderQueues();
  }, function (e) { $('#qu-tab').innerHTML = '<div class="empty bad">' + esc(e.message) + '</div>'; });
}
function renderQueues() {
  var d = S.cache.queues, f = S.qf, sum = d.summary, b = d.broker;
  var pctOf = function (a, m) { return a != null && m ? Math.round(a * 1000 / m) / 10 + '%' : '–'; };
  $('#qu-kpis').innerHTML =
    pickKpi('qf', 'busy', 'Messages in queues', fmt(sum.messages), sum.withMessages + ' of ' + sum.queues + ' queues have messages', sum.messages ? 'warn' : 'good') +
    pickKpi('qf', 'failed', 'Failed messages', fmt(sum.failed), 'retries ran out, check in CPI', sum.failed ? 'alert' : 'good') +
    pickKpi('qf', 'attention', 'Queues full or nearly full', fmt(sum.full + sum.critical), sum.inactive ? sum.inactive + ' inactive' : 'all active', sum.full + sum.critical ? 'alert' : 'good') +
    (b ? '<div class="card kpi"><div class="l">Storage used</div><div class="v">' + pctOf(b.capacity, b.maxCapacity) + '</div><div class="s">' + esc(bytes(b.capacity) + ' of ' + bytes(b.maxCapacity)) + '</div></div>' +
      '<div class="card kpi"><div class="l">Queues used</div><div class="v">' + fmt(b.queues) + ' / ' + fmt(b.maxQueues) + '</div><div class="s">JMS queue limit of the tenant</div></div>' : '');
  kpiPick('#qu-kpis', 'qf', f.state, renderQueues);
  $('#qu-warn').innerHTML = b && b.warnings.length ? '<div class="card mt"><b class="bad">JMS broker warning:</b> ' + esc(b.warnings.join(', ')) + '</div>' : '';
  $('#qf-state').innerHTML = opts([['', 'All statuses'], ['attention', 'Needs attention (full, nearly full, failed, inactive)'], ['busy', 'Has messages'], ['full', 'Full'], ['critical', 'Nearly full'], ['failed', 'Failed messages'], ['inactive', 'Inactive'], ['ok', 'OK']], f.state);
  $('#qf-busy').checked = f.busy;
  $('#qf-removed').checked = f.removed;
  $('#qf-sync').hidden = !d.canSync;
  $('#qu-synced').textContent = syncedText(d);
  $('#qu-stale').innerHTML = staleBox(d, 'queue');
  var rows = d.items.filter(function (q) {
    if (f.state === 'attention' && ['full', 'critical', 'failed', 'inactive'].indexOf(q.state) < 0) return false;
    if (f.state === 'busy' && !(q.messages > 0)) return false;
    if (f.state && ['attention', 'busy'].indexOf(f.state) < 0 && q.state !== f.state) return false;
    if (f.busy && !(q.messages > 0)) return false;
    if (f.q && [q.name].concat(q.iflows).join(' ').toLowerCase().indexOf(f.q) < 0) return false;
    return true;
  });
  S.cache.queueRows = rows;
  $('#qu-count').textContent = fmt(rows.length) + ' of ' + fmt(d.items.length) + ' queues';
  if (!rows.length) { $('#qu-tab').innerHTML = '<div class="empty">' + (d.items.length ? 'No queues match these filters.' : 'No message queues in CPI.') + '</div>'; return; }
  $('#qu-tab').innerHTML = '<table><thead><tr><th>Status</th><th>Queue</th><th class="num">Messages</th><th class="num">Failed</th><th>Oldest message</th><th class="num">Size</th><th class="num">Fill</th><th>Used by iFlows</th></tr></thead><tbody>' +
    rows.map(function (q, i) {
      return '<tr class="click" data-i="' + i + '"><td>' + queuePill(q) + '</td><td><b>' + esc(q.name) + '</b></td>' +
        '<td class="num">' + (q.messages ? '<b>' + fmt(q.messages) + '</b>' : '<span class="muted">0</span>') + '</td>' +
        '<td class="num' + (q.failed ? ' bad' : '') + '">' + (q.failed ? fmt(q.failed) : '<span class="muted">0</span>') + '</td>' +
        '<td class="nowrap">' + (q.oldest ? dt(q.oldest) + '<div class="muted small">' + esc(ago(minutesSince(q.oldest))) + ' ago</div>' : '<span class="muted">–</span>') + '</td>' +
        '<td class="num nowrap">' + esc(bytes(q.sizeBytes)) + '</td><td class="num">' + (q.fillGrade != null ? q.fillGrade + '%' : '–') + '</td>' +
        '<td class="small">' + q.iflows.map(esc).join('<br>') + '</td></tr>';
    }).join('') + '</tbody></table>';
  $$('#qu-tab tr[data-i]').forEach(function (t) { t.onclick = function () { openQueue(rows[+t.dataset.i].name); }; });
}
function openQueue(name) {
  openDrawer(drawerHead('Queue: ' + name) + '<div class="empty">Loading…</div>');
  get('api/queues/' + encodeURIComponent(name)).then(function (d) {
    var q = d.queue, ms = d.messages;
    openDrawer(drawerHead('Queue: ' + q.name) +
      '<div class="row" style="margin-bottom:12px">' + queuePill(q) + '<span class="muted">' + fmt(q.messages) + ' messages, ' + esc(bytes(q.sizeBytes)) + '</span></div>' +
      '<div class="kv">' +
        kv('Queue', '<b>' + esc(q.name) + '</b>') + kv('Messages', fmt(q.messages)) + kv('Failed', q.failed ? '<b class="bad">' + fmt(q.failed) + '</b>' : '0') +
        kv('Size', esc(bytes(q.sizeBytes))) + kv('Fill', q.fillGrade != null ? q.fillGrade + '%' : '–') +
        kv('Active', q.active == null ? '–' : q.active ? 'Yes' : '<b class="bad">No</b>') + kv('Exclusive', q.exclusive ? 'Yes' : 'No') +
        kv('Used by iFlows', q.iflows.map(esc).join('<br>') || '<span class="muted">none found</span>') +
        kv('First seen', esc(dtFull(q.firstSeenAt))) + kv('Last seen in CPI', esc(dtFull(q.lastSeenAt))) +
        (q.removedAt ? kv('Removed', '<b>' + esc(dtFull(q.removedAt)) + '</b>') : '') +
      '</div>' +
      '<h3>Messages in the queue <small class="muted">(' + (ms.length < (q.messages || 0) ? 'showing ' + fmt(ms.length) + ' of ' + fmt(q.messages) : fmt(ms.length)) + ', as of the last sync)</small></h3>' +
      (ms.length ? '<div class="scroll"><table><thead><tr><th>Status</th><th>Created</th><th class="num">Retries</th><th>Next retry</th><th>Sender → receiver</th><th>Message</th></tr></thead><tbody>' +
        ms.map(function (m) {
          var mpl = m.mplId ? (m.hasMpl ? '<a href="#" data-g="' + esc(m.mplId) + '">' + esc(m.flow || m.mplId) + '</a> ' + pill(m.mplStatus) : '<span class="mono">' + esc(m.mplId) + '</span>') : '';
          return '<tr><td>' + (m.failed ? '<span class="pill cert-critical">Failed</span>' : '<span class="pill tk">Waiting</span>') + '</td>' +
            '<td class="nowrap">' + dt(m.createdAt) + '</td><td class="num">' + fmt(m.retryCount) + '</td><td class="nowrap">' + (m.nextRetry ? dt(m.nextRetry) : '<span class="muted">–</span>') + '</td>' +
            '<td class="small">' + esc([m.sender, m.receiver].filter(Boolean).join(' → ')) + (m.messageType ? '<div class="muted">' + esc(m.messageType) + '</div>' : '') + '</td>' +
            '<td class="small">' + mpl + (m.applicationId ? '<div class="muted">App ID ' + esc(m.applicationId) + '</div>' : '') + (m.customStatus ? '<div class="muted">' + esc(m.customStatus) + '</div>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<div class="empty">' + (q.messages ? 'The messages were not read at the last sync.' : 'The queue is empty.') + '</div>') +
      '<p class="muted small" style="margin-top:20px">Retry, move or delete messages in Integration Suite → Monitor → Integrations and APIs → Manage Stores → Message Queues. A message link opens its error in this app when the message processing log is in the database.</p>');
    $$('#dr a[data-g]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); openDetail(a.dataset.g); }; });
  }).catch(function (e) { openDrawer(drawerHead('Queue: ' + name) + '<div class="empty bad">' + esc(e.message) + '</div>'); });
}

/* ---------- Ticket pulse ---------- */
S.tf = { view: 'all', grp: '', responder: '', q: '' };
// Ticket pulse time view: 'day' follows the period picker; week / month / year show the last 12 weeks, 12 months or 5 years.
S.tp = 'day';
try { S.tp = localStorage.getItem('cpiec-tkview') || 'day'; } catch (e) {}
var TP = {
  day: { label: 'Daily', span: 'in the selected period', cur: '', prev: '' },
  week: { label: 'Weekly', span: 'in the last 12 weeks', cur: 'This week', prev: 'last week' },
  month: { label: 'Monthly', span: 'in the last 12 months', cur: 'This month', prev: 'last month' },
  year: { label: 'Yearly', span: 'in the last 5 years', cur: 'This year', prev: 'last year' }
};
if (!TP[S.tp]) S.tp = 'day';
// Group filter for the whole Ticket pulse page (Freshservice agent groups); empty = every group. Remembered per browser.
S.tkGroups = [];
try { S.tkGroups = JSON.parse(localStorage.getItem('cpiec-tkgroups') || '[]'); } catch (e) {}
if (!Array.isArray(S.tkGroups)) S.tkGroups = [];
function tkGroupParam() { return S.tkGroups.length ? JSON.stringify(S.tkGroups) : ''; }
function setTicketGroups(list) {
  S.tkGroups = list;
  try { localStorage.setItem('cpiec-tkgroups', JSON.stringify(list)); } catch (e) {}
  S.tf.grp = '';
  return loadTickets().catch(fail);
}
function tkGroupLabel() {
  var g = S.tkGroups;
  return !g.length ? 'All groups' : g.length === 1 ? g[0] : g.length + ' groups';
}
// Drop-down with one checkbox per group; the page reloads when it closes (or on Apply).
function tkGroupPicker(d) {
  var all = d.groups.all.slice(), have = {};
  all.forEach(function (g) { have[g.name] = true; });
  S.tkGroups.forEach(function (n) { if (!have[n]) all.push({ name: n, n: 0, open: 0 }); });
  return '<details class="dd" id="tk-grp-dd"><summary class="btn' + (S.tkGroups.length ? ' on' : '') + '" title="Filter the whole page by Freshservice group">Group: ' + esc(tkGroupLabel()) + ' ▾</summary>' +
    '<div class="dd-menu" role="group" aria-label="Groups">' +
      '<div class="row dd-head"><button class="btn sm" id="tk-grp-all">All groups</button><span class="sp"></span><button class="btn sm pri" id="tk-grp-apply">Apply</button></div>' +
      '<div class="dd-list">' + (all.length ? all.map(function (g) {
        return '<label><input type="checkbox" value="' + esc(g.name) + '"' + (S.tkGroups.indexOf(g.name) >= 0 ? ' checked' : '') + '><span>' + esc(g.name) + '</span>' +
          '<span class="muted small">' + fmt(g.open) + ' open</span></label>';
      }).join('') : '<div class="empty">No groups in the tickets yet.</div>') + '</div></div></details>';
}
function bindTicketGroupPicker() {
  var dd = $('#tk-grp-dd');
  if (!dd) return;
  var picked = function () { return $$('#tk-grp-dd input[type=checkbox]').filter(function (c) { return c.checked; }).map(function (c) { return c.value; }); };
  var apply = function () {
    var next = picked();
    dd.open = false;
    if (next.slice().sort().join('\n') !== S.tkGroups.slice().sort().join('\n')) setTicketGroups(next);
  };
  dd.ontoggle = function () { if (!dd.open) apply(); };
  $('#tk-grp-apply').onclick = function (e) { e.preventDefault(); apply(); };
  $('#tk-grp-all').onclick = function (e) { e.preventDefault(); $$('#tk-grp-dd input[type=checkbox]').forEach(function (c) { c.checked = false; }); apply(); };
  // Close when clicking elsewhere on the page.
  if (!S.tkGrpDocBound) {
    S.tkGrpDocBound = true;
    document.addEventListener('click', function (e) { var x = $('#tk-grp-dd'); if (x && x.open && !x.contains(e.target)) x.open = false; });
  }
}
// Monthly view: '' = trend of the last 12 months, or one month as YYYY-MM.
S.tkMonth = '';
function monthName(ym) { return MONTHS[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4); }
function tkMonths() {
  var out = [], d = new Date();
  for (var i = 0; i < 13; i++) {
    var x = new Date(d.getFullYear(), d.getMonth() - i, 1);
    out.push(x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0'));
  }
  return out;
}
function tkPicked() { return S.tp === 'month' && S.tkMonth ? S.tkMonth : ''; }
function tkSpan() { return tkPicked() ? 'in ' + monthName(tkPicked()) : TP[S.tp].span; }
function syncRangeVisibility() {
  // Certificates, PGP keys, security material, locks and queues do not depend on the period; Ticket pulse only uses it in the daily view.
  $('#range').hidden = ['certs', 'pgp', 'secmat', 'locks', 'queues'].indexOf(S.tab) >= 0 || (S.tab === 'tickets' && S.tp !== 'day');
}
function setTicketView(tp) {
  S.tp = tp;
  try { localStorage.setItem('cpiec-tkview', tp); } catch (e) {}
  syncRangeVisibility();
  return loadTickets().catch(fail);
}
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function bucketLabel(x, unit) {
  var dd = x.slice(8, 10) + '/' + x.slice(5, 7);
  if (unit === 'hour') return dd + ' ' + x.slice(11, 16);
  if (unit === 'week') return 'Wk ' + dd;
  if (unit === 'month') return MONTHS[+x.slice(5, 7) - 1] + ' ' + x.slice(2, 4);
  if (unit === 'year') return x.slice(0, 4);
  return dd;
}
var TK_VIEWS = { all: 'All open', overdue: 'Overdue', soon: 'Due soon', unassigned: 'Unassigned', quiet: 'No comment for 3+ days' };
var QUIET_DAYS = 3;
// Whole days since the last comment; null when the ticket has no comment.
function daysSince(s) { return s ? Math.max(0, Math.floor((Date.now() - new Date(s)) / 86400000)) : null; }
function sinceText(t) {
  var n = daysSince(t.last_comment_at);
  if (n == null) return '<span class="bad" title="No comment on this ticket yet">No comment</span>';
  var txt = n === 0 ? 'Today' : n + (n === 1 ? ' day' : ' days');
  return '<span class="' + (n >= 7 ? 'bad' : n >= QUIET_DAYS ? 'warn' : '') + '" title="' + esc(dtFull(t.last_comment_at)) + '">' + txt + '</span>';
}

function setTicketBadge(d) {
  var b = $('#tk-badge'), n = d && d.enabled ? d.kpi.overdue : 0;
  b.textContent = n > 99 ? '99+' : String(n);
  b.hidden = !n;
}
function ageText(s) {
  if (!s) return '–';
  var h = (Date.now() - new Date(s)) / 3600000;
  return h < 24 ? Math.max(0, Math.round(h)) + ' h' : Math.floor(h / 24) + ' d';
}
function dueText(s) {
  if (!s) return '<span class="muted">–</span>';
  var h = (new Date(s) - Date.now()) / 3600000;
  var rel = Math.abs(h) < 24 ? Math.round(Math.abs(h)) + ' h' : Math.round(Math.abs(h) / 24) + ' d';
  return h < 0 ? '<span class="bad">' + rel + ' overdue</span>' : '<span title="' + esc(dtFull(s)) + '">in ' + rel + '</span>';
}
function tkMatches(t, f, soonHours) {
  var due = t.due_by ? new Date(t.due_by).getTime() : null, now = Date.now();
  if (f.view === 'overdue' && !(due && due < now)) return false;
  if (f.view === 'soon' && !(due && due >= now && due < now + soonHours * 3600000)) return false;
  if (f.view === 'unassigned' && t.responder) return false;
  if (f.view === 'quiet' && t.last_comment_at && daysSince(t.last_comment_at) < QUIET_DAYS) return false;
  if (f.grp && (t.grp || '(none)') !== f.grp) return false;
  if (f.responder && (t.responder || '(unassigned)') !== f.responder) return false;
  if (f.q && [t.id, t.subject, t.requester, t.entity, t.category, t.sub_category, t.item, t.status, t.pending_reason].join(' ').toLowerCase().indexOf(f.q) < 0) return false;
  return true;
}
function tkKpi(view, label, value, sub, cls) {
  var attrs = view ? ' click' + (S.tf.view === view ? ' sel' : '') + '" data-tv="' + view + '" role="button" tabindex="0' : '';
  return '<div class="card kpi ' + (cls || '') + attrs + '"><div class="l">' + esc(label) + '</div><div class="v">' + value + '</div><div class="s">' + esc(sub || '') + '</div></div>';
}
function countTable(rows, key, empty, cols) {
  if (!rows.length) return '<div class="empty">' + esc(empty) + '</div>';
  var max = Math.max.apply(null, rows.map(function (r) { return r.n; }));
  return '<table><thead><tr><th>' + esc(cols[0]) + '</th><th class="num">Open</th><th></th>' + (cols[1] ? '<th class="num">' + esc(cols[1]) + '</th>' : '') + '</tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr class="click" data-' + key + '="' + esc(r.name) + '"><td>' + esc(r.name) + '</td><td class="num">' + fmt(r.n) + '</td><td><div class="bar"><i style="width:' + Math.round(r.n * 100 / max) + '%"></i></div></td>' +
        (cols[1] ? '<td class="num">' + (r.overdue ? '<b class="bad">' + fmt(r.overdue) + '</b>' : '0') + '</td>' : '') + '</tr>';
    }).join('') + '</tbody></table>';
}
// Rows shown before "Show all" in each Ticket pulse list.
var TK_PAGE = { month: 15, open: 25, closure: 10 };
S.tkMore = {};
S.tm = 'all';
var TM_VIEWS = { all: 'All', open: 'Still open', closed: 'Resolved / closed', missing: 'Missing closure notes' };
function tkStatus(s) {
  var cls = { Open: 'tko', Pending: 'tkp', 'In Progress': 'tkw', Resolved: 'tkd', Closed: 'tkd' }[s] || 'tk';
  return '<span class="pill ' + cls + '">' + esc(s || 'None') + '</span>';
}
function tkId(t) {
  return '<b>' + (t.link ? '<a href="' + esc(t.link) + '" target="_blank" rel="noopener" title="Open in Freshservice" data-ext>' + esc(t.id) + ' ↗</a>' : esc(t.id)) + '</b>';
}
function tkCat(t) {
  var parts = [t.category, t.sub_category, t.item].filter(Boolean);
  return parts.length ? '<span class="small">' + parts.map(esc).join(' <span class="muted">›</span> ') + '</span>' : '<span class="muted">–</span>';
}
function tkOwner(t) {
  return (t.responder ? esc(t.responder) : '<span class="bad">Unassigned</span>') + (t.grp ? '<div class="muted small">' + esc(t.grp) + '</div>' : '');
}
function tkMore(key, shown, total) {
  if (total <= TK_PAGE[key]) return '';
  return '<div class="more"><button class="btn sm" data-more="' + key + '">' + (S.tkMore[key] ? 'Show fewer' : 'Show all ' + fmt(total)) + '</button>' +
    (S.tkMore[key] ? '' : '<span class="muted small">showing ' + fmt(shown) + ' of ' + fmt(total) + '</span>') + '</div>';
}
function tkPage(key, rows) { return S.tkMore[key] ? rows : rows.slice(0, TK_PAGE[key]); }
function bindMore(root, rerender) {
  $$(root + ' [data-more]').forEach(function (b) { b.onclick = function () { S.tkMore[b.dataset.more] = !S.tkMore[b.dataset.more]; rerender(); }; });
}
function bindRows(root, rows) {
  $$(root + ' tr[data-i]').forEach(function (t) { t.onclick = function (e) { if (e.target.closest('[data-ext]')) return; openTicket(rows[+t.dataset.i].id); }; });
}
function loadTickets() {
  var v = $('#v-tickets');
  if (!v.innerHTML) v.innerHTML = '<div class="empty">Loading…</div>';
  return get('api/tickets/pulse', withRange({ view: S.tp, month: tkPicked(), groups: tkGroupParam() })).then(function (d) {
    setTicketBadge(d);
    if (!d.enabled) {
      v.innerHTML = '<div class="card"><h2>Ticket pulse is not available yet</h2><p class="muted">' + esc(d.reason) + '</p></div>';
      return;
    }
    S.cache.tickets = d;
    var span = tkSpan(), open = false;
    try { open = localStorage.getItem('cpiec-tkbreak') === '1'; } catch (e) {}
    v.innerHTML =
      '<div class="filters"><span class="muted small">View</span><div class="seg" role="group" aria-label="View">' +
        Object.keys(TP).map(function (x) { return '<button class="btn' + (x === S.tp ? ' on' : '') + '" data-tp="' + x + '" aria-pressed="' + (x === S.tp) + '">' + TP[x].label + '</button>'; }).join('') +
      '</div>' + (S.tp === 'month' ? '<select id="tk-month-pick" aria-label="Month">' + opts([['', 'Last 12 months']].concat(tkMonths().map(function (m) { return [m, monthName(m)]; })), S.tkMonth) + '</select>' : '') +
      tkGroupPicker(d) +
      '<span class="muted small">' + esc(S.tp === 'day' ? 'Uses the period picker at the top.' : 'Charts and figures cover ' + span + (tkPicked() ? ', per day' : '') + '.') + '</span>' +
      '<span class="sp"></span><span class="muted small">Newest ticket change ' + esc(dt(d.lastChange)) + '</span></div>' +
      (S.tkGroups.length ? '<div class="card tk-grp-note"><span>Showing only ' + (S.tkGroups.length === 1 ? 'group ' : 'groups ') + S.tkGroups.map(function (g) { return '<b>' + esc(g) + '</b>'; }).join(', ') + ' on this page: ' + fmt(d.total) + ' tickets.</span> <button class="btn sm" id="tk-grp-clear">Show all groups</button></div>' : '') +
      (d.stale ? '<div class="card" style="margin-bottom:16px"><b class="bad">The ticket data may be out of date:</b> <span class="muted">the newest ticket change is from ' + esc(d.lastChange ? dt(d.lastChange) : 'never') + ', more than ' + d.staleHours + ' hours ago. Run the n8n workflow "FreshServices Tickets" (and check its Freshservice cookie) to refresh it.</span></div>' : '') +
      '<div class="grid kpis" id="tk-kpis"></div>' +
      '<div class="grid two mt">' +
        '<div class="card"><h2>Created vs. resolved <small>' + esc(span) + '</small></h2><div class="ch sm"><canvas id="c-tk-flow"></canvas></div></div>' +
        '<div class="card"><h2>Open tickets by age <small>since the ticket was created</small></h2><div class="ch sm"><canvas id="c-tk-age"></canvas></div></div>' +
      '</div>' +
      '<h2 class="sec">' + esc(tkPicked() ? monthName(tkPicked()) : 'This month') + '</h2><div class="card" id="tk-month"></div>' +
      '<h2 class="sec">Open tickets</h2>' +
      '<div class="card"><div class="filters"><select id="tf-view" aria-label="Show"></select><select id="tf-grp" aria-label="Group"></select><select id="tf-resp" aria-label="Responder"></select>' +
        '<input id="tf-q" type="search" placeholder="Search ticket, subject, category, requester or entity" style="min-width:220px;flex:1">' +
        '<button class="btn" id="tf-clear">Clear</button><button class="btn" id="tf-csv">Export CSV</button></div>' +
        '<div class="row" style="margin-bottom:8px"><b id="tk-count"></b><span class="sp"></span><div class="seg" role="group" aria-label="Layout">' +
          ['list', 'board'].map(function (x) { return '<button class="btn sm' + (x === S.tkLayout ? ' on' : '') + '" data-tl="' + x + '" aria-pressed="' + (x === S.tkLayout) + '">' + (x === 'list' ? 'List' : 'Board') + '</button>'; }).join('') +
        '</div></div><div class="scroll" id="tk-tab"></div></div>' +
      '<div class="row muted small" id="tk-ws" style="margin-top:8px" hidden></div>' +
      '<h2 class="sec">Closure notes</h2><div class="card" id="tk-closure"></div>' +
      '<details class="card mt" id="tk-break"' + (open ? ' open' : '') + '><summary><b>Breakdowns</b> <span class="muted small">open tickets by group, responder and status; top sub-categories</span></summary>' +
        '<div class="grid half mt">' +
          '<div><h3>By group <small>click to filter the list</small></h3><div class="scroll">' + countTable(d.byGroup, 'tg', 'No open tickets.', ['Group', 'Overdue']) + '</div></div>' +
          '<div><h3>By responder <small>click to filter the list</small></h3><div class="scroll">' + countTable(d.byResponder, 'tr', 'No open tickets.', ['Responder', 'Overdue']) + '</div></div>' +
          '<div><h3>By status</h3><div class="scroll">' + countTable(d.byStatus, 'ts', 'No open tickets.', ['Status']) +
            (d.byPending.length ? '<h3>Pending reasons</h3>' + countTable(d.byPending, 'tp', '', ['Reason']) : '') + '</div></div>' +
          '<div><h3>Top sub-categories <small>tickets created ' + esc(span) + '</small></h3><div class="scroll">' + countTable(d.bySubCategory, 'tc', 'No tickets created in this period.', ['Sub-category']).replace('<th class="num">Open</th>', '<th class="num">Created</th>') + '</div></div>' +
        '</div></details>' +
      '<p class="muted small">Freshservice tickets from the database table the n8n workflow "FreshServices Tickets" fills. Open = any status except Resolved and Closed. Tickets tagged noncharge and changes (Change Process Type Standard, Normal or Emergency) are left out everywhere on this page. The Group filter at the top narrows every figure, chart and list on this page; it only changes what you see, never the data. Due soon = due within ' + d.dueSoonHours + ' hours (TICKETS_DUE_SOON_HOURS).</p>';
    $('#tf-q').value = S.tf.q;
    bindTicketGroupPicker();
    if ($('#tk-grp-clear')) $('#tk-grp-clear').onclick = function () { setTicketGroups([]); };
    if ($('#tk-month-pick')) $('#tk-month-pick').onchange = function () { S.tkMonth = this.value; S.tm = 'all'; loadTickets().catch(fail); };
    $('#tk-break').ontoggle = function () { try { localStorage.setItem('cpiec-tkbreak', this.open ? '1' : '0'); } catch (e) {} };
    $$('#v-tickets [data-tp]').forEach(function (b) { if (b.tagName === 'BUTTON') b.onclick = function () { if (b.dataset.tp !== S.tp) setTicketView(b.dataset.tp); }; });
    $('#tf-view').onchange = function () { S.tf.view = this.value; renderTickets(); };
    $('#tf-grp').onchange = function () { S.tf.grp = this.value; renderTickets(); };
    $('#tf-resp').onchange = function () { S.tf.responder = this.value; renderTickets(); };
    $('#tf-q').oninput = function () { S.tf.q = this.value.trim().toLowerCase(); renderTickets(); };
    $('#tf-clear').onclick = function () { S.tf = { view: 'all', grp: '', responder: '', q: '' }; $('#tf-q').value = ''; renderTickets(); };
    $('#tf-csv').onclick = exportTicketCsv;
    $$('#v-tickets [data-tl]').forEach(function (b) {
      b.onclick = function () {
        S.tkLayout = b.dataset.tl;
        try { localStorage.setItem('cpiec-tklayout', S.tkLayout); } catch (e) {}
        $$('#v-tickets [data-tl]').forEach(function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
        renderTickets();
      };
    });
    var pick = function (patch) { return function () { Object.assign(S.tf, patch(this)); renderTickets(); $('#tk-tab').scrollIntoView({ behavior: 'smooth', block: 'center' }); }; };
    $$('#v-tickets tr[data-tg]').forEach(function (t) { t.onclick = pick(function (el) { return { grp: el.dataset.tg, responder: '' }; }); });
    $$('#v-tickets tr[data-tr]').forEach(function (t) { t.onclick = pick(function (el) { return { responder: el.dataset.tr, grp: '' }; }); });
    $$('#v-tickets tr[data-ts], #v-tickets tr[data-tp]').forEach(function (t) { t.onclick = pick(function (el) { return { q: (el.dataset.ts || el.dataset.tp).toLowerCase() }; }); });
    $$('#v-tickets tr[data-tc]').forEach(function (t) { t.classList.remove('click'); });
    drawTickets(d);
    loadTicketBoardStatus();
    renderMonth();
    renderTickets();
    renderClosure();
  });
}
// One line under the open tickets about the WorkStream copy of the tickets (shown only when the sync is on).
function renderTicketBoardStatus(st) {
  var el = $('#tk-ws');
  if (!el) return;
  if (!st || !st.enabled) { el.hidden = true; return; }
  var l = st.last, text;
  if (st.running) text = 'syncing now…';
  else if (!l) text = 'first sync starts shortly after the server starts, then every ' + st.minutes + ' min';
  else if (!l.ok) text = '<span class="bad">last sync failed (' + esc(l.error) + ')</span>';
  else if (l.skipped) text = 'not synced: ' + esc(l.skipped === 'not connected' ? 'the Kanban board is not connected (use Connect Kanban board in the error details)' : l.skipped);
  else text = 'synced ' + esc(dt(l.at)) + ': ' + fmt(l.tickets) + ' tickets' + (l.created || l.updated || l.removed ? ' (' + [l.created && l.created + ' added', l.updated && l.updated + ' changed', l.removed && l.removed + ' removed'].filter(Boolean).join(', ') + ')' : '') + (l.failed ? ', <span class="bad">' + l.failed + ' failed</span>' : '');
  el.innerHTML = '<span>WorkStream board <b>' + esc(st.board) + '</b> (read only, every ' + st.minutes + ' min): ' + text + '</span>' +
    '<button class="btn sm" id="tk-ws-sync"' + (st.running ? ' disabled' : '') + '>Sync now</button>';
  el.hidden = false;
  $('#tk-ws-sync').onclick = function () {
    renderTicketBoardStatus(Object.assign({}, st, { running: true }));
    request('POST', 'api/kanban/ticket-board/sync').then(renderTicketBoardStatus).catch(function (e) { fail(e); loadTicketBoardStatus(); });
  };
}
function loadTicketBoardStatus() { get('api/kanban/ticket-board').then(renderTicketBoardStatus).catch(function () {}); }
function renderMonth() {
  var d = S.cache.tickets, m = d.month, labels = closureLabels(d);
  var name = tkPicked() ? monthName(tkPicked()) : new Date(m.start).toLocaleString(undefined, { month: 'long', year: 'numeric' });
  var match = function (t) {
    if (S.tm === 'open') return !t.closed;
    if (S.tm === 'closed') return t.closed;
    if (S.tm === 'missing') return t.closed && t.missing && t.missing.length;
    return true;
  };
  var all = m.rows.filter(match), rows = tkPage('month', all);
  var counts = { all: m.created, open: m.open, closed: m.closed, missing: m.incomplete };
  var html = '<h2>Tickets created in ' + esc(name) + ' <small>every status, newest first</small></h2>' +
    '<div class="filters"><div class="seg" role="group" aria-label="Show">' + Object.keys(TM_VIEWS).map(function (x) {
      return '<button class="btn sm' + (x === S.tm ? ' on' : '') + '" data-tm="' + x + '" aria-pressed="' + (x === S.tm) + '">' + esc(TM_VIEWS[x]) + ' <b' + (x === 'missing' && counts[x] ? ' class="bad"' : '') + '>' + fmt(counts[x]) + '</b></button>';
    }).join('') + '</div></div>';
  if (!all.length) {
    html += '<div class="empty">' + (m.created ? 'No tickets this month match this filter.' : (tkPicked() ? 'No tickets were created in ' + esc(name) + '.' : 'No tickets were created this month yet.')) + '</div>';
  } else {
    html += '<div class="scroll"><table><thead><tr><th>Ticket</th><th>Subject</th><th>Category</th><th>Status</th><th>Responder</th><th>Created</th><th>Closure notes</th></tr></thead><tbody>' +
      rows.map(function (t, i) {
        var notes = !t.closed ? '<span class="muted">–</span>'
          : !d.closure.stored ? '<span class="muted">not stored yet</span>'
          : !t.missing ? '<span class="muted" title="Closure notes are checked only for ' + esc(d.closure.groups.join(', ')) + '">not checked</span>'
          : t.missing && t.missing.length ? t.missing.map(function (k) { return '<span class="pill Open">' + esc(labels[k] || k) + '</span>'; }).join(' ')
          : '<span class="ok">✓ Complete</span>';
        return '<tr class="click" data-i="' + i + '"><td class="nowrap">' + tkId(t) + (t.type ? '<div class="muted small">' + esc(t.type) + '</div>' : '') + '</td>' +
          '<td>' + esc(short(t.subject, 90)) + '</td><td>' + tkCat(t) + '</td>' +
          '<td>' + tkStatus(t.status) + '</td><td class="small">' + tkOwner(t) + '</td>' +
          '<td class="nowrap small">' + esc(dt(t.created_at)) + '</td><td>' + notes + '</td></tr>';
      }).join('') + '</tbody></table></div>' + tkMore('month', rows.length, all.length);
  }
  $('#tk-month').innerHTML = html;
  $$('#tk-month [data-tm]').forEach(function (b) { b.onclick = function () { S.tm = b.dataset.tm; renderMonth(); }; });
  bindMore('#tk-month', renderMonth);
  bindRows('#tk-month', rows);
}
// Board layout of the open tickets: one column per Freshservice status, plus the tickets closed in the month shown
// above. Read only: nothing can be dragged or changed, and the app never writes to Freshservice.
var TK_STATUS_ORDER = ['Open', 'In Progress', 'Pending', 'Awaiting Approval', 'Waiting on Customer', 'Waiting on Third Party', 'On Hold'];
S.tkLayout = 'list';
try { if (localStorage.getItem('cpiec-tklayout') === 'board') S.tkLayout = 'board'; } catch (e) {}
function tkBoardColumns(open, closed) {
  var cols = {};
  open.forEach(function (t) { var k = t.status || 'None'; (cols[k] = cols[k] || []).push(t); });
  var rank = function (k) { var i = TK_STATUS_ORDER.indexOf(k); return i < 0 ? TK_STATUS_ORDER.length : i; };
  var list = Object.keys(cols).sort(function (a, b) { return rank(a) - rank(b) || a.localeCompare(b); })
    .map(function (k) { return { title: k, rows: cols[k] }; });
  if (closed) list.push({ title: 'Resolved / closed', rows: closed, done: true });
  return list;
}
function renderBoard(open) {
  var d = S.cache.tickets, f = S.tf;
  // Closed tickets only fit when the list is not narrowed to an open-only view (overdue, due soon, ...).
  var closed = f.view === 'all' ? d.month.rows.filter(function (t) { return t.closed && tkMatches(t, f, d.dueSoonHours); })
    .sort(function (a, b) { return new Date(b.updated_at) - new Date(a.updated_at); }) : null;
  var name = tkPicked() ? monthName(tkPicked()) : 'this month';
  if (!open.length && !(closed && closed.length)) { $('#tk-tab').innerHTML = '<div class="empty">No tickets match these filters.</div>'; return; }
  var rows = [];
  $('#tk-tab').innerHTML = '<div class="kb">' + tkBoardColumns(open, closed).map(function (c) {
    return '<section class="kb-col" aria-label="' + esc(c.title) + '"><h3>' + (c.done ? '<span class="pill tkd">' + esc(c.title) + '</span>' : tkStatus(c.title)) +
      ' <span class="muted">' + fmt(c.rows.length) + '</span>' + (c.done ? ' <small>created ' + esc(name) + '</small>' : '') + '</h3>' +
      (c.rows.length ? c.rows.map(function (t) {
        var i = rows.push(t) - 1;
        var foot = c.done ? '<span class="muted">closed ' + esc(dt(t.updated_at)) + '</span>'
          : '<span title="Age since created">' + ageText(t.created_at) + ' old</span>' + (t.due_by ? ' · ' + dueText(t.due_by) : '');
        return '<article class="kb-card" data-k="' + i + '" tabindex="0">' +
          '<div class="kb-top">' + tkId(t) + (t.type ? '<span class="muted small">' + esc(t.type) + '</span>' : '') + '</div>' +
          '<div class="kb-sub">' + esc(short(t.subject, 110)) + '</div>' +
          (t.pending_reason && !c.done ? '<div class="muted small">' + esc(t.pending_reason) + '</div>' : '') +
          '<div class="small">' + tkOwner(t) + '</div>' +
          '<div class="small kb-foot">' + foot + '</div></article>';
      }).join('') : '<div class="empty small">None</div>') + '</section>';
  }).join('') + '</div><p class="muted small">Read only: the board shows tickets as they are in Freshservice and nothing here can be moved or edited. Change a ticket in Freshservice and it moves to its new column after the next n8n refresh.</p>';
  $$('#tk-tab .kb-card').forEach(function (el) {
    var go = function (e) { if (e.target.closest('[data-ext]')) return; openTicket(rows[+el.dataset.k].id); };
    el.onclick = go;
    el.onkeydown = function (e) { if (e.key === 'Enter') go(e); };
  });
}
function renderTickets() {
  var d = S.cache.tickets, f = S.tf, k = d.kpi;
  $('#tk-kpis').innerHTML =
    tkKpi('all', 'Open tickets', fmt(k.open), 'all open tickets', '') +
    tkKpi('overdue', 'Overdue', fmt(k.overdue), 'past the due date', k.overdue ? 'alert' : 'good') +
    tkKpi('soon', 'Due soon', fmt(k.dueSoon), 'due within ' + d.dueSoonHours + ' hours', k.dueSoon ? 'warn' : '') +
    tkKpi('unassigned', 'Unassigned', fmt(k.unassigned), 'open, no responder', k.unassigned ? 'warn' : '') +
    createdKpi(d) +
    tkKpi('', 'First response', k.frtMedianH == null ? '–' : k.frtMedianH + ' h', 'median, tickets created ' + tkSpan(), '');
  $$('#tk-kpis [data-tv]').forEach(function (el) {
    var go = function () { S.tf.view = el.dataset.tv; renderTickets(); $('#tk-tab').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    el.onclick = go;
    el.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } };
  });
  $('#tf-view').innerHTML = opts(Object.keys(TK_VIEWS).map(function (x) { return [x, TK_VIEWS[x]]; }), f.view);
  $('#tf-grp').innerHTML = opts([['', 'All groups']].concat(d.byGroup.map(function (g) { return [g.name, g.name]; })), f.grp);
  $('#tf-resp').innerHTML = opts([['', 'All responders']].concat(d.byResponder.map(function (r) { return [r.name, r.name]; })), f.responder);
  if (document.activeElement !== $('#tf-q')) $('#tf-q').value = f.q;
  var all = d.open.filter(function (t) { return tkMatches(t, f, d.dueSoonHours); });
  S.cache.ticketRows = all;
  $('#tk-count').textContent = fmt(all.length) + ' of ' + fmt(k.open) + ' open tickets' + (d.open.length < k.open ? ' (the list holds the first ' + fmt(d.open.length) + ')' : '') + ', overdue first';
  if (S.tkLayout === 'board') { renderBoard(all); return; }
  if (!all.length) { $('#tk-tab').innerHTML = '<div class="empty">No open tickets match these filters.</div>'; return; }
  var rows = tkPage('open', all);
  $('#tk-tab').innerHTML = '<table><thead><tr><th>Ticket</th><th>Subject</th><th>Category</th><th>Status</th><th>Responder</th><th class="num">Age</th><th>Due</th><th class="num">Since last comment</th><th>Last comment</th></tr></thead><tbody>' +
    rows.map(function (t, i) {
      return '<tr class="click" data-i="' + i + '"><td class="nowrap">' + tkId(t) + (t.type ? '<div class="muted small">' + esc(t.type) + '</div>' : '') + '</td>' +
        '<td>' + esc(short(t.subject, 90)) + (t.requester || t.entity ? '<div class="muted small">' + esc([t.requester, t.entity].filter(Boolean).join(' · ')) + '</div>' : '') + '</td>' +
        '<td>' + tkCat(t) + '</td>' +
        '<td>' + tkStatus(t.status) + (t.pending_reason ? '<div class="muted small">' + esc(t.pending_reason) + '</div>' : '') + '</td>' +
        '<td class="small">' + tkOwner(t) + '</td>' +
        '<td class="num nowrap">' + ageText(t.created_at) + '</td><td class="nowrap">' + dueText(t.due_by) + '</td>' +
        '<td class="num nowrap">' + sinceText(t) + '</td>' +
        '<td class="small nowrap">' + (t.last_comment_at ? esc(dt(t.last_comment_at)) + '<div class="muted">' + esc([t.last_comment_by, t.last_comment_type].filter(Boolean).join(' · ')) + '</div>' : '<span class="muted">–</span>') + '</td></tr>';
    }).join('') + '</tbody></table>' + tkMore('open', rows.length, all.length);
  bindMore('#tk-tab', renderTickets);
  bindRows('#tk-tab', rows);
}
function closureLabels(d) {
  var labels = {};
  d.closure.fields.forEach(function (f) { labels[f.key] = f.label; });
  return labels;
}
function renderClosure() {
  var d = S.cache.tickets, c = d.closure, span = tkSpan(), labels = closureLabels(d);
  var scope = c.groups && c.groups.length ? ' in ' + c.groups.join(', ') : '';
  var head = '<h2>Resolved / closed tickets' + esc(scope) + ' missing closure notes <small>' + esc(span) + '; each needs ' + esc(c.fields.map(function (f) { return f.label; }).join(', ')) + '</small></h2>';
  if (!c.stored) {
    $('#tk-closure').innerHTML = head + '<p class="muted" style="margin:0">These fields are not in the tickets table yet. The n8n workflow "FreshServices Tickets" has to store <span class="mono">issue_summary</span>, <span class="mono">correction_solution</span> and <span class="mono">root_cause</span> first.</p>';
    return;
  }
  var rows = tkPage('closure', c.rows);
  var body = !c.closed ? '<div class="empty">No tickets were resolved or closed ' + esc(span) + '.</div>'
    : !c.rows.length ? '<div class="empty">All ' + fmt(c.closed) + ' resolved or closed tickets have every closure note.</div>'
    : '<div class="scroll"><table><thead><tr><th>Ticket</th><th>Subject</th><th>Status</th><th>Responder</th><th>Closed</th><th>Missing</th></tr></thead><tbody>' +
      rows.map(function (t, i) {
        return '<tr class="click" data-i="' + i + '"><td class="nowrap">' + tkId(t) + '</td>' +
          '<td>' + esc(short(t.subject, 90)) + '</td><td>' + tkStatus(t.status) + '</td><td class="small">' + tkOwner(t) + '</td>' +
          '<td class="nowrap small">' + esc(dt(t.closed_at)) + '</td>' +
          '<td>' + t.missing.map(function (m) { return '<span class="pill Open">' + esc(labels[m] || m) + '</span>'; }).join(' ') + '</td></tr>';
      }).join('') + '</tbody></table></div>' + tkMore('closure', rows.length, c.rows.length);
  var count = c.closed ? ' <span class="' + (c.rows.length ? 'bad' : 'muted') + '" style="font-weight:600">' + fmt(c.incomplete) + ' of ' + fmt(c.closed) + ' (' + pct(c.incomplete, c.closed) + ')</span>' : '';
  $('#tk-closure').innerHTML = head.replace('</h2>', count + '</h2>') + body;
  bindMore('#tk-closure', renderClosure);
  bindRows('#tk-closure', rows);
}
function createdKpi(d) {
  var k = d.kpi, net = k.created - k.resolved, tp = TP[S.tp];
  if (tkPicked()) {
    return tkKpi('', 'Created in ' + monthName(tkPicked()), fmt(k.created), fmt(k.resolved) + ' resolved (' + (net > 0 ? '+' : '') + fmt(net) + ' net)', '');
  }
  if (S.tp === 'day' || !d.series.length) {
    return tkKpi('', 'Created', fmt(k.created), 'in period · ' + fmt(k.resolved) + ' resolved (' + (net > 0 ? '+' : '') + fmt(net) + ' net)', '');
  }
  var cur = d.series[d.series.length - 1], prev = d.series[d.series.length - 2];
  return tkKpi('', tp.cur + ': created', fmt(cur.created), fmt(cur.resolved) + ' resolved' + (prev ? ' · ' + tp.prev + ' ' + fmt(prev.created) + ' created, ' + fmt(prev.resolved) + ' resolved' : ''), '');
}
function drawTickets(d) {
  if (!window.Chart) return;
  var grid = css('--line');
  Chart.defaults.color = css('--muted');
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  var unit = d.range.unit;
  var labels = d.series.map(function (p) { return bucketLabel(p.bucket, unit); });
  chart('c-tk-flow', {
    type: 'bar',
    data: { labels: labels, datasets: [
      { label: 'Created', data: d.series.map(function (p) { return p.created; }), backgroundColor: css('--accent'), borderRadius: 2 },
      { label: 'Resolved / closed', data: d.series.map(function (p) { return p.resolved; }), backgroundColor: css('--ok'), borderRadius: 2 }
    ] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: grid }, ticks: { precision: 0 } } } }
  });
  chart('c-tk-age', {
    type: 'bar',
    data: { labels: d.aging.map(function (a) { return a.name; }), datasets: [{ data: d.aging.map(function (a) { return a.n; }), backgroundColor: d.aging.map(function (a, i) { return i >= 3 ? css('--bad') : i === 2 ? css('--warn') : css('--accent'); }), borderRadius: 2 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: { beginAtZero: true, grid: { color: grid }, ticks: { precision: 0 } } } }
  });
}
function openTicket(id) {
  openDrawer(drawerHead('Ticket ' + id) + '<div class="empty">Loading…</div>');
  get('api/tickets/' + encodeURIComponent(id)).then(function (t) {
    openDrawer(drawerHead('Ticket ' + t.id) +
      '<p style="margin-top:0"><b>' + esc(t.subject || '(no subject)') + '</b></p>' +
      '<div class="row" style="margin-bottom:12px">' + pill(t.status, 'tk') + (t.pending_reason ? '<span class="muted">' + esc(t.pending_reason) + '</span>' : '') + '<span class="sp"></span>' +
        (t.link ? '<a class="btn sm" href="' + esc(t.link) + '" target="_blank" rel="noopener">Open in Freshservice ↗</a>' : '') + '</div>' +
      '<div class="kv">' +
        kv('Type', esc(t.type)) + kv('Group', esc(t.grp)) + kv('Responder', t.responder ? esc(t.responder) : '<span class="bad">Unassigned</span>') +
        kv('Requester', esc(t.requester)) + kv('Impacted entity', esc(t.entity)) +
        kv('Category', esc(t.category)) + kv('Sub-category', esc(t.sub_category)) + kv('Item', esc(t.item)) +
        kv('Created', esc(dtFull(t.created_at)) + ' <span class="muted">(' + ageText(t.created_at) + ' ago)</span>') +
        kv('Due', t.due_by ? esc(dtFull(t.due_by)) + ' · ' + dueText(t.due_by) : '') +
        kv('Last updated', esc(dtFull(t.updated_at))) +
        kv('First response', t.frt_secs ? Math.round(t.frt_secs / 360) / 10 + ' h' : '') +
        kv('Tags', esc(t.tags)) +
      '</div>' +
      (t.closed || t.issue_summary || t.correction_solution || t.root_cause ? '<h3>Closure notes</h3><div class="box">' +
        [['Issue/Investigation Summary', t.issue_summary], ['Correction Solution', t.correction_solution], ['Root Cause', t.root_cause]].map(function (f) {
          return '<div class="lbl">' + esc(f[0]) + '</div><div class="txt">' + (f[1] && String(f[1]).trim() ? esc(f[1]) : '<span class="bad">Missing</span>') + '</div>';
        }).join('') + '</div>' : '') +
      (t.last_comment_at ? '<h3>Last comment</h3><div class="box"><div class="muted small">' + esc(dtFull(t.last_comment_at)) + ' · ' + esc([t.last_comment_by, t.last_comment_type].filter(Boolean).join(' · ')) + '</div><div class="txt" style="margin-top:6px">' + esc(t.last_comment_text || '') + '</div></div>' : '') +
      (t.details ? '<h3>Description</h3><div class="box rich" id="tk-desc"></div>' : ''));
    if (t.details) $('#tk-desc').appendChild(safeHtml(t.details));
  }).catch(function (e) { openDrawer(drawerHead('Ticket ' + id) + '<div class="empty bad">' + esc(e.message) + '</div>'); });
}
// Freshservice descriptions are HTML. Keep only formatting tags and safe links; drop scripts, styles, event
// handlers and images (the page's security policy blocks outside images anyway).
var SAFE_TAGS = ['P', 'BR', 'DIV', 'SPAN', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'SUB', 'SUP', 'UL', 'OL', 'LI',
  'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TH', 'TD', 'CAPTION', 'A', 'PRE', 'CODE', 'BLOCKQUOTE',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HR', 'FONT', 'SMALL', 'BIG', 'DL', 'DT', 'DD'];
var DROP_TAGS = ['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'SVG', 'MATH', 'LINK', 'META', 'BASE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE'];
function safeHtml(html) {
  var doc = new DOMParser().parseFromString('<body>' + String(html) + '</body>', 'text/html');
  var out = document.createDocumentFragment();
  function copy(src, dst) {
    Array.prototype.forEach.call(src.childNodes, function (n) {
      if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.nodeValue)); return; }
      if (n.nodeType !== 1 || DROP_TAGS.indexOf(n.tagName) >= 0) return;
      if (n.tagName === 'IMG') { dst.appendChild(document.createTextNode(n.getAttribute('alt') ? '[image: ' + n.getAttribute('alt') + ']' : '[image]')); return; }
      if (SAFE_TAGS.indexOf(n.tagName) < 0) { copy(n, dst); return; } // unknown tag: keep its text
      var el = document.createElement(n.tagName === 'FONT' ? 'span' : n.tagName.toLowerCase());
      if (n.tagName === 'A') {
        var href = (n.getAttribute('href') || '').trim();
        if (/^(https?:|mailto:)/i.test(href)) { el.setAttribute('href', href); el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
      }
      ['colspan', 'rowspan'].forEach(function (a) { var v = n.getAttribute(a); if (v && /^[0-9]{1,3}$/.test(v)) el.setAttribute(a, v); });
      copy(n, el);
      dst.appendChild(el);
    });
  }
  copy(doc.body, out);
  return out;
}
function exportTicketCsv() {
  var rows = S.cache.ticketRows || [];
  var cols = ['id', 'subject', 'type', 'status', 'pending_reason', 'grp', 'responder', 'requester', 'entity', 'category', 'sub_category', 'item', 'created_at', 'due_by', 'updated_at', 'last_comment_at', 'last_comment_by', 'days_since_last_comment'];
  var q = function (v) { v = v == null ? '' : String(v); return '"' + v.split('"').join('""') + '"'; };
  var val = function (r, c) { return c === 'days_since_last_comment' ? daysSince(r.last_comment_at) : r[c]; };
  var csv = cols.join(',') + NL + rows.map(function (r) { return cols.map(function (c) { return q(val(r, c)); }).join(','); }).join(NL);
  var a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'open-tickets.csv';
  a.click();
  toast('Exported ' + rows.length + ' tickets');
}

/* ---------- Start ---------- */
document.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) closeDrawer(); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });
$('#ov').onclick = closeDrawer;
$$('#tabs button').forEach(function (b) { b.onclick = function () { show(b.dataset.t); }; });
try { var savedRange = localStorage.getItem('cpiec-range'); if (savedRange) $('#range').value = savedRange; } catch (e) {}
$('#range').onchange = function () { try { localStorage.setItem('cpiec-range', this.value); } catch (e) {} S.ef.offset = 0; load(); };
$('#refresh').onclick = refreshAll;
// Back from the Kanban sign-in (see /kanban/oauth/callback).
(function () {
  var q = new URLSearchParams(window.location.search), k = q.get('kanban');
  if (!k) return;
  history.replaceState(null, '', window.location.pathname);
  setTimeout(function () { if (k === 'connected') toast('Kanban board connected'); else toast('Kanban sign-in failed: ' + (q.get('msg') || 'unknown error'), true); }, 300);
})();
loadMeta().then(function () { return show('dash'); }).catch(fail);
