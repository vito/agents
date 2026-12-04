/* Hosted viewer only: a gist's revisions of context.json, the changes between
   them, and how to restore one. Read-only, like the rest of the viewer:
   nothing is written to the gist. The GitHub API is asked for the gist and
   its revision list once per page load; revision contents come from
   gist.githubusercontent.com, which its rate limit does not count, and
   moving between revisions stays in this page. */
async function openContextHistory(options) {
  'use strict';
  const {id, meta, getJSON, gistDoc, hostLinks, reveal} = options;
  const main = document.querySelector('main');
  const shaShape = /^[0-9a-f]{40}$/;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
  const short = sha => sha.slice(0, 7);
  const plural = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);
  const description = typeof meta.description === 'string' ? meta.description.trim() : '';
  const login = meta.owner && typeof meta.owner.login === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(meta.owner.login) ? meta.owner.login : '';
  const fetchOptions = () => ({signal: AbortSignal.timeout(30000), credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'});

  // Revisions, newest first, a page of 100 at a time.
  const revisions = [];
  let next = 'https://api.github.com/gists/' + id + '/commits?per_page=100';
  async function loadMore() {
    const response = await fetch(next, fetchOptions());
    if (!response.ok) throw new Error(`HTTP ${response.status} listing revisions. GitHub rate limits may require waiting before retrying.`);
    let page;
    try { page = await response.json(); } catch (_) { page = null; }
    if (!Array.isArray(page)) throw new Error('Invalid revision list from GitHub.');
    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
    for (const c of page) {
      if (!c || typeof c.version !== 'string' || !shaShape.test(c.version)) throw new Error('Invalid revision list from GitHub.');
      if (revisions.some(r => r.sha === c.version)) continue;
      const cs = c.change_status && typeof c.change_status === 'object' ? c.change_status : {};
      const at = typeof c.committed_at === 'string' && !isNaN(Date.parse(c.committed_at)) ? new Date(c.committed_at) : null;
      revisions.push({sha: c.version, at, additions: count(cs.additions), deletions: count(cs.deletions)});
    }
    // Follow only GitHub's own next page of this gist's revisions.
    const link = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') || '');
    next = null;
    if (link) {
      try {
        const url = new URL(link[1]);
        if (url.origin === 'https://api.github.com' && url.pathname === '/gists/' + id + '/commits') next = url.href;
      } catch (_) { /* no further pages */ }
    }
  }
  // A revision's index, loading older pages until it turns up.
  async function locate(sha) {
    for (;;) {
      const i = revisions.findIndex(r => r.sha === sha);
      if (i >= 0 || !next) return i;
      await loadMore();
    }
  }
  // Make sure the revision before index i is known, if there is one.
  async function olderOf(i) {
    if (i + 1 >= revisions.length && next) await loadMore();
    return revisions[i + 1] || null;
  }

  // A revision's context.json: its text, parsed and validated, or why not.
  function fromText(text) {
    let doc;
    try { doc = JSON.parse(text); } catch (_) { return {text, error: 'context.json is not valid JSON in this revision.'}; }
    try { return {text, doc, model: parseContext(doc)}; } catch (error) { return {text, doc, error: error.message}; }
  }
  async function fetchRevision(sha) {
    if (!login) {
      // Without an owner there is no raw URL to build: ask the API instead.
      const gist = await getJSON('https://api.github.com/gists/' + id + '/' + sha);
      if (!gist || !gist.files || !gist.files['context.json']) return {missing: true};
      const {doc} = await gistDoc(gist);
      return fromText(JSON.stringify(doc, null, 2) + '\n');
    }
    const response = await fetch(`https://gist.githubusercontent.com/${login}/${id}/raw/${sha}/context.json`, fetchOptions());
    if (response.status === 404) return {missing: true};
    if (!response.ok) throw new Error(`HTTP ${response.status} loading revision ${short(sha)}.`);
    return fromText(await response.text());
  }
  const docs = new Map();
  function revision(sha) {
    if (!docs.has(sha)) docs.set(sha, fetchRevision(sha).catch(error => { docs.delete(sha); throw error; }));
    return docs.get(sha);
  }

  await loadMore();
  if (!revisions.length) throw new Error('This gist has no revisions.');
  // The gist response already holds the latest content, when it is whole.
  const current = meta.files && meta.files['context.json'];
  const head = Array.isArray(meta.history) && meta.history[0];
  if (head && head.version === revisions[0].sha && current && current.truncated !== true && typeof current.content === 'string') {
    docs.set(revisions[0].sha, Promise.resolve(fromText(current.content)));
  }

  function href(params, hash = '') {
    const url = new URL(location.href);
    url.search = ''; url.hash = '';
    url.searchParams.set('gist', id);
    for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
    return url.pathname + url.search + hash;
  }
  // In-page navigation: label is HTML already escaped by the caller.
  const go = (params, label, attrs = '', hash = '') => `<a data-nav href="${esc(href(params, hash))}"${attrs}>${label}</a>`;
  const latestHref = esc(href({}));
  const when = r => r.at ? `<time datetime="${esc(r.at.toISOString())}">${esc(r.at.toISOString().slice(0, 16).replace('T', ' '))} UTC</time>` : 'an unknown time';
  const revLink = r => go({rev: r.sha}, `<code>${short(r.sha)}</code>`, ` title="${r.sha}"`);
  const onGitHub = sha => `https://gist.github.com/${login ? login + '/' : ''}${id}/${sha}`;
  const generic = t => !t.trim() || t === 'Context';
  function titleOf(model) {
    const t = model ? model.viewer.title : '';
    return generic(t) ? (description || 'Context') : t;
  }
  async function latestTitle() {
    try { return titleOf((await revision(revisions[0].sha)).model); } catch (_) { return titleOf(null); }
  }
  const statusOf = b => b.status === 'superseded' || b.status === 'dropped' ? b.status : 'active';
  const kindBadge = k => `<span class="kind k-${k}">${k.toUpperCase()}</span>`;

  // Line diff of two texts: common ends trimmed, the middle by LCS (or, if
  // that would be too large, replaced whole).
  function lineDiff(a, b) {
    const x = a.split('\n'), y = b.split('\n');
    let s = 0, e = 0;
    while (s < x.length && s < y.length && x[s] === y[s]) s++;
    while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
    const xm = x.slice(s, x.length - e), ym = y.slice(s, y.length - e), n = xm.length, m = ym.length;
    let mid = [];
    if (n * m > 4e6) mid = [...xm.map(t => ['-', t]), ...ym.map(t => ['+', t])];
    else {
      const w = m + 1, lcs = new Uint32Array((n + 1) * w);
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = xm[i] === ym[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
      let i = 0, j = 0;
      while (i < n || j < m) {
        if (i < n && j < m && xm[i] === ym[j]) { mid.push([' ', xm[i]]); i++; j++; }
        else if (i < n && (j === m || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) mid.push(['-', xm[i++]]);
        else mid.push(['+', ym[j++]]);
      }
    }
    return [...x.slice(0, s).map(t => [' ', t]), ...mid, ...x.slice(x.length - e).map(t => [' ', t])];
  }
  // Changed lines with two lines of context; longer unchanged runs fold.
  function diffHtml(lines) {
    const keep = lines.map(() => false);
    lines.forEach(([op], i) => { if (op !== ' ') for (let k = Math.max(0, i - 2); k <= Math.min(lines.length - 1, i + 2); k++) keep[k] = true; });
    let out = '', skipped = 0;
    const fold = () => { if (skipped) out += `<div class="gap">⋯ ${plural(skipped, 'unchanged line')}</div>`; skipped = 0; };
    lines.forEach(([op, t], i) => {
      if (!keep[i]) { skipped++; return; }
      fold();
      out += `<div class="${op === '+' ? 'add' : op === '-' ? 'del' : 'ctx'}"><span>${op}</span>${esc(t) || ' '}</div>`;
    });
    fold();
    return '<div class="diff">' + out + '</div>';
  }
  const ins = s => `<ins>${esc(s)}</ins>`, del = s => `<del>${esc(s)}</del>`;
  const was = (a, b) => (a ? del(a) : '<i>none</i>') + ' → ' + (b ? ins(b) : '<i>none</i>');
  const setChange = (a, b, label) => {
    const gone = a.filter(x => !b.includes(x)), come = b.filter(x => !a.includes(x));
    return gone.length || come.length ? [label, [...come.map(ins), ...gone.map(del)].join(' ')] : null;
  };
  // What changed in a block, field by field, as [label, html] pairs.
  function fieldChanges(a, b) {
    const out = [];
    if (a.kind !== b.kind) out.push(['kind', kindBadge(a.kind) + ' → ' + kindBadge(b.kind)]);
    if (statusOf(a) !== statusOf(b)) out.push(['status', was(statusOf(a), statusOf(b))]);
    if (a.pin !== b.pin) out.push(['pin', b.pin ? ins('pinned') : del('pinned')]);
    if ((a.number ?? null) !== (b.number ?? null)) out.push(['number', was(a.number == null ? '' : 'Q-' + a.number, b.number == null ? '' : 'Q-' + b.number)]);
    if ((a.priority ?? null) !== (b.priority ?? null)) out.push(['priority', was(a.priority || '', b.priority || '')]);
    out.push(setChange(a.tags, b.tags, 'tags'), setChange(a.supersedes, b.supersedes, 'supersedes'));
    if (a.summary !== b.summary) out.push(['summary', was(a.summary, b.summary)]);
    if (a.blocks !== b.blocks) out.push(['blocks', was(a.blocks, b.blocks)]);
    const opt = o => o.key + '. ' + o.text + (o.recommended ? ' (recommended)' : '');
    const ao = a.options.map(opt), bo = b.options.map(opt);
    if (ao.join('\n') !== bo.join('\n')) out.push(['options', diffHtml(lineDiff(ao.join('\n'), bo.join('\n')))]);
    if (a.text !== b.text) out.push(['text', diffHtml(lineDiff(a.text, b.text))]);
    return out.filter(Boolean);
  }
  function fieldsHtml(fields) {
    return fields.length ? '<dl class="fields">' + fields.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('') + '</dl>' : '';
  }
  // One block's entry in a diff: added and removed blocks show whole.
  function diffCard(b, change, sha, fields) {
    const link = go({rev: sha}, esc(b.id), ' class="bid"', '#b-' + b.id);
    const status = statusOf(b) === 'active' ? '' : ` <span class="tag">${statusOf(b)}</span>`;
    return `<div class="blk k-${b.kind} change ${change}"><div class="h">${kindBadge(b.kind)}<span class="chg">${change.toUpperCase()}</span>${b.number != null ? `<span class="qn">Q-${b.number}</span>` : ''}${link}${status}</div>${fieldsHtml(fields)}</div>\n`;
  }
  function whole(b, sign) {
    const lines = t => t.split('\n').map(l => [sign, l]), mark = sign === '+' ? ins : del;
    const f = [];
    if (b.priority) f.push(['priority', mark(b.priority)]);
    if (b.pin) f.push(['pin', mark('pinned')]);
    if (b.tags.length) f.push(['tags', b.tags.map(mark).join(' ')]);
    if (b.supersedes.length) f.push(['supersedes', b.supersedes.map(mark).join(' ')]);
    if (b.summary) f.push(['summary', mark(b.summary)]);
    if (b.blocks) f.push(['blocks', mark(b.blocks)]);
    if (b.options.length) f.push(['options', diffHtml(b.options.map(o => [sign, o.key + '. ' + o.text + (o.recommended ? ' (recommended)' : '')]))]);
    f.push(['text', diffHtml(lines(b.text))]);
    return f;
  }

  let seq = 0, shown = null;
  function render(token, html, title) {
    if (token !== seq) return false;
    main.className = '';
    main.innerHTML = html;
    document.title = title;
    return true;
  }
  // Not a <nav>: the page's own nav is sticky, and these would stack on it.
  function revNav(links) { return '<div class="rev-links">' + links.filter(Boolean).join('') + '</div>\n'; }

  async function showHistory(token) {
    const title = await latestTitle();
    let page = `<h1>${esc(title)} — history</h1><div class="sub">${plural(revisions.length, 'revision')}${next ? ' so far' : ''} of this gist, newest first. Open one to read the Context as it was then, see what changed in it, or restore it. Nothing here writes to the gist.</div>\n`;
    page += revNav([`<a href="${latestHref}">Latest</a>`]);
    page += '<ol class="revs">' + revisions.map((r, i) => {
      const lines = r.additions == null ? '' : `<span class="lines"><ins>+${r.additions}</ins> <del>−${r.deletions ?? 0}</del></span>`;
      return `<li>${when(r)} ${revLink(r)}${i === 0 ? ' <span class="tag">latest</span>' : ''}${lines}<span class="acts">${go({rev: r.sha}, 'View')}${go({view: 'diff', rev: r.sha}, 'Changes')}${i ? go({view: 'diff', base: r.sha}, 'Compare with latest') : ''}</span></li>`;
    }).join('') + '</ol>\n';
    if (next) page += '<button id="rev-more" class="secondary">Load older revisions</button>\n';
    if (!render(token, page, title + ' — history')) return;
    const more = document.getElementById('rev-more');
    if (more) more.addEventListener('click', async () => {
      more.disabled = true;
      try { await loadMore(); await route(); } catch (error) { more.disabled = false; more.textContent = 'Retry: ' + error.message; }
    });
  }

  async function showRevision(token, sha) {
    const i = await locate(sha);
    if (i < 0) throw new Error(`Revision ${short(sha)} is not in this gist's history.`);
    const r = revisions[i], older = await olderOf(i), newer = revisions[i - 1];
    const [doc, latest] = await Promise.all([revision(sha), i ? revision(revisions[0].sha).catch(() => ({})) : null]);
    let bar = `<div class="rev-bar"><div><b>Revision ${revLink(r)}</b>, published ${when(r)} — ${i ? `${plural(i, 'newer revision')} since. <a href="${latestHref}">Latest</a>` : 'the latest.'}</div>`;
    bar += revNav([
      older ? go({rev: older.sha}, '← Older', ' data-key="older"') : '',
      newer ? go({rev: newer.sha}, 'Newer →', ' data-key="newer"') : '',
      go({view: 'diff', rev: sha}, 'Changes in this revision'),
      i ? go({view: 'diff', base: sha}, 'Compare with latest') : '',
      go({view: 'history'}, 'All revisions'),
      `<a href="${esc(onGitHub(sha))}">On GitHub ↗</a>`,
    ]);
    if (i && doc.model) {
      bar += '<div class="rev-restore"><button id="rev-restore">Copy restore prompt</button><button id="rev-download" class="secondary">Download context.json</button><span class="toast" id="rev-toast"></span>' +
        '<span class="sub">Hand the prompt to the agent that publishes this gist, or upload the file as the gist\'s context.json.</span><textarea id="rev-prompt" readonly></textarea></div>';
    }
    bar += '</div>\n';
    if (token !== seq) return;
    if (doc.missing || doc.error) {
      const why = doc.missing ? 'This revision of the gist has no context.json.' : 'This revision cannot be shown: ' + doc.error;
      render(token, `<h1>${esc(await latestTitle())}</h1>` + bar + `<p role="alert">${esc(why)}</p>`, 'Revision ' + short(sha));
      return;
    }
    renderContext(doc.doc, false, description);
    document.title += ' — revision ' + short(sha);
    hostLinks(id);
    main.querySelector('h1').insertAdjacentHTML('afterend', bar);
    const nav = main.querySelector('nav');
    if (nav) nav.insertAdjacentHTML('beforeend', go({view: 'history'}, 'History'));
    initContextInteractions(false);
    const restore = document.getElementById('rev-restore');
    if (restore) {
      restore.addEventListener('click', () => {
        const prompt = restorePrompt(r, doc.model, latest && latest.model);
        const box = document.getElementById('rev-prompt');
        box.style.display = 'block'; box.value = prompt;
        copy(prompt);
      });
      document.getElementById('rev-download').addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([doc.text], {type: 'application/json'}));
        a.download = 'context.json';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      });
    }
    reveal();
  }

  // What to tell the publishing agent to return its Context to revision r.
  function restorePrompt(r, model, latest) {
    const viewer = model.viewer, q = JSON.stringify;
    const since = latest ? latest.all.map(b => b.id).filter(b => !model.known.has(b)) : [];
    const title = generic(viewer.title) ? (description || '<name what this Context explains>') : viewer.title;
    const steps = [`importContext(from: ${q('https://gist.github.com/' + id + '#' + r.sha)}, onConflict: REPLACE) to bring back every Block as that revision recorded it.`];
    if (since.length) steps.push(`blockDrop(ids: ${q(since)}, forget: true) to delete the ${plural(since.length, 'Block')} added since, which that revision does not have (skip any this session does not hold).`);
    else if (!latest) steps.push('Delete (blockDrop with forget: true) any Block that revision does not have.');
    steps.push(`exportContext(formats: [JSON], path: <a new, empty directory>, title: ${q(title)}, repo: ${q(viewer.repo)}, lead: ${q(viewer.lead)}) with that revision's page settings. Use a directory no earlier export wrote to: a context.json already there would keep the deleted Blocks. Then publish its context.json to gist ${id}, so the gist's latest revision matches the restored one.`);
    return `Restore the Context to revision ${r.sha} of gist https://gist.github.com/${id}` +
      (r.at ? ` (published ${r.at.toISOString()})` : '') + ', undoing every change published since:\n\n' +
      steps.map((s, n) => `${n + 1}. ${s}`).join('\n') +
      '\n\nBlocks this session holds that never reached the gist are not part of that revision: keep or drop them as they deserve.\n';
  }
  function toast(t) { const el = document.getElementById('rev-toast'); if (el) { el.textContent = t; setTimeout(() => { el.textContent = ''; }, 2000); } }
  function copy(t) {
    const fallback = () => {
      const box = document.getElementById('rev-prompt'); box.select();
      try { document.execCommand('copy'); toast('Copied.'); } catch (_) { toast('Copy failed: select the prompt and copy it.'); }
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(() => toast('Copied.'), fallback);
    else fallback();
  }

  async function showDiff(token, rev, base) {
    const afterSha = rev || revisions[0].sha;
    const i = await locate(afterSha);
    if (i < 0) throw new Error(`Revision ${short(afterSha)} is not in this gist's history.`);
    const older = await olderOf(i), newer = revisions[i - 1];
    let before = older;
    if (base) {
      const j = await locate(base);
      if (j < 0) throw new Error(`Revision ${short(base)} is not in this gist's history.`);
      before = revisions[j];
    }
    const after = revisions[i];
    const [a, b] = await Promise.all([before ? revision(before.sha) : {missing: true}, revision(after.sha)]);
    const title = await latestTitle();
    let page = `<h1>${esc(title)} — changes</h1><div class="sub">context.json ${before && !a.missing ? `from ${revLink(before)} (${when(before)})` : 'from nothing'} to ${revLink(after)} (${when(after)})`;
    const nav = revNav([
      !base && older ? go({view: 'diff', rev: older.sha}, '← Older change', ' data-key="older"') : '',
      !base && newer ? go({view: 'diff', rev: newer.sha}, 'Newer change →', ' data-key="newer"') : '',
      base ? go({view: 'diff', rev: after.sha}, 'Changes in ' + short(after.sha)) : '',
      before ? go({rev: before.sha}, 'View before') : '',
      go({rev: after.sha}, 'View after'),
      go({view: 'history'}, 'All revisions'),
    ]);
    const broken = [[before, a], [after, b]].find(([r, d]) => r && d.error);
    if (broken) {
      render(token, page + '.</div>\n' + nav + `<p role="alert">${esc(`Revision ${short(broken[0].sha)} cannot be compared: ${broken[1].error}`)}</p>`, title + ' — changes');
      return;
    }
    if (b.missing) {
      render(token, page + '.</div>\n' + nav + '<p role="alert">This revision of the gist has no context.json.</p>', title + ' — changes');
      return;
    }
    const prior = a.model ? a.model.known : new Map(), now = b.model;
    const added = now.all.filter(x => !prior.has(x.id));
    const removed = a.model ? a.model.all.filter(x => !now.known.has(x.id)) : [];
    const changed = now.all.filter(x => prior.has(x.id)).map(x => ({b: x, fields: fieldChanges(prior.get(x.id), x)})).filter(c => c.fields.length);
    const settings = [];
    if (a.model) {
      const va = a.model.viewer, vb = now.viewer;
      if (va.title !== vb.title) settings.push(['title', `${del(va.title)} → ${ins(vb.title)}`]);
      if (va.repo !== vb.repo) settings.push(['repo', `${va.repo ? del(va.repo) : '<i>none</i>'} → ${vb.repo ? ins(vb.repo) : '<i>none</i>'}`]);
      if (va.lead.join('\n') !== vb.lead.join('\n')) settings.push(['at a glance', `${va.lead.map(del).join(' ') || '<i>none</i>'} → ${vb.lead.map(ins).join(' ') || '<i>none</i>'}`]);
    }
    page += `: ${plural(added.length, 'block')} added, ${changed.length} changed, ${removed.length} removed${settings.length ? ', page settings changed' : ''}.</div>\n` + nav;
    if (!added.length && !changed.length && !removed.length && !settings.length) {
      page += `<p class="sub">${a.text === b.text ? 'context.json did not change here; another file of the gist did.' : 'No block or page setting changed; only the file\'s formatting or bookkeeping did.'}</p>`;
    }
    if (settings.length) page += '<h2>Page settings</h2>' + fieldsHtml(settings);
    if (changed.length) page += '<h2>Changed</h2>' + changed.map(c => diffCard(c.b, 'changed', after.sha, c.fields)).join('');
    if (added.length) page += '<h2>Added</h2>' + added.map(x => diffCard(x, 'added', after.sha, whole(x, '+'))).join('');
    if (removed.length) page += '<h2>Removed</h2>' + removed.map(x => diffCard(x, 'removed', before.sha, whole(x, '-'))).join('');
    render(token, page, title + ' — changes');
  }

  async function route() {
    const token = ++seq;
    shown = location.search;
    try {
      const params = new URLSearchParams(location.search);
      const view = params.get('view') || 'context', rev = params.get('rev'), base = params.get('base');
      for (const [name, value] of [['rev', rev], ['base', base]]) {
        if (value != null && !shaShape.test(value)) throw new Error(`Invalid ${name}; expected a 40-character revision hash.`);
      }
      if (view === 'questions') throw new Error('Older revisions are read-only: answer questions at the latest revision.');
      if (view === 'history') await showHistory(token);
      else if (view === 'diff') await showDiff(token, rev, base);
      else await showRevision(token, rev);
    } catch (error) {
      render(token, `<h1>Context history</h1>${revNav([`<a href="${latestHref}">Latest</a>`, go({view: 'history'}, 'All revisions')])}<p role="alert">Unable to load: ${esc(error.message)}</p>`, 'Context history');
    }
  }
  main.addEventListener('click', event => {
    const a = event.target.closest('a[data-nav]');
    if (!a || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState(null, '', a.href);
    if (!location.hash) window.scrollTo(0, 0);
    route();
  });
  // Fragment links within a revision also pop state: only a new query re-routes.
  window.addEventListener('popstate', () => { if (location.search !== shown) route(); });
  // ← and → walk to the older and newer revision or change.
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (event.target.closest && event.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = {ArrowLeft: 'older', ArrowRight: 'newer'}[event.key];
    const a = key && main.querySelector(`a[data-key="${key}"]`);
    if (a) { event.preventDefault(); a.click(); }
  });
  await route();
}
