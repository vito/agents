/* Only this trusted, versioned application executes. Gist files are data. */
(async function bootContext() {
  'use strict';
  const main = document.querySelector('main');
  const hosted = document.body.dataset.hosted === 'true';
  const params = new URLSearchParams(location.search);
  const validID = id => /^[0-9a-f]{1,64}$/i.test(id);
  function parseGist(value) {
    value = value.trim();
    if (validID(value)) return value.toLowerCase();
    let url;
    try { url = new URL(value); } catch (_) { throw new Error('Enter a hexadecimal gist ID or a https://gist.github.com/owner/id URL.'); }
    const parts = url.pathname.split('/').filter(Boolean);
    const id = parts.at(-1);
    if (url.protocol !== 'https:' || url.hostname !== 'gist.github.com' || url.username || url.password || url.port ||
        parts.length < 1 || parts.length > 2 || !validID(id)) throw new Error('Enter a hexadecimal gist ID or a https://gist.github.com/owner/id URL.');
    return id.toLowerCase();
  }
  function errorMessage(error) {
    main.textContent = 'Unable to load Context: ' + error.message;
    main.setAttribute('role', 'alert');
  }
  async function getJSON(url, credentials = 'omit', redirect = 'error') {
    const response = await fetch(url, {signal: AbortSignal.timeout(30000), credentials, redirect, referrerPolicy: 'no-referrer'});
    if (!response.ok) throw new Error(`HTTP ${response.status} loading Context. GitHub rate limits may require waiting before retrying.`);
    try { return await response.json(); }
    catch (_) { throw new Error('Invalid or incomplete JSON. Re-export and publish context.json.'); }
  }
  // The gist's current context.json, from an already fetched gist object.
  async function gistDoc(gist) {
    const file = gist && gist.files && gist.files['context.json'];
    if (!file || typeof file !== 'object') throw new Error('This gist has no context.json.');
    // Plain text, only ever a fallback title for untitled exports.
    const description = typeof gist.description === 'string' ? gist.description : '';
    if (file.truncated !== true && typeof file.content === 'string') {
      try { return {doc: JSON.parse(file.content), description}; }
      catch (_) { throw new Error('The gist context.json is invalid or incomplete. Re-export and publish it.'); }
    }
    // A gist API response can omit content when its total inline budget is
    // exhausted. Never parse a truncated prefix, nor fetch an arbitrary URL.
    let raw;
    try { raw = new URL(file.raw_url); } catch (_) { throw new Error('Truncated context.json has no usable raw_url.'); }
    if (raw.protocol !== 'https:' || raw.hostname !== 'gist.githubusercontent.com' || raw.username || raw.password || raw.port) {
      throw new Error('Unexpected context.json raw_url; expected HTTPS gist.githubusercontent.com.');
    }
    return {doc: await getJSON(raw.href), description};
  }
  // Point the rendered pages' relative links at this hosted viewer.
  function hostLinks(gist) {
    document.querySelectorAll('a[href^="index.html"],a[href^="questions.html"]').forEach(a => {
      const match = /^(index|questions)\.html(#.*)?$/.exec(a.getAttribute('href'));
      if (!match) return;
      const url = new URL(location.href);
      url.search = ''; url.searchParams.set('gist', gist);
      if (match[1] === 'questions') url.searchParams.set('view', 'questions');
      url.hash = match[2] || '';
      a.setAttribute('href', url.pathname + url.search + url.hash);
    });
  }
  function reveal() {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (_) { return; }
    const el = document.getElementById(id);
    if (!el) return;
    for (let p = el.parentElement; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    el.classList.remove('hide');
    el.scrollIntoView();
  }
  try {
    if (hosted && !params.has('gist')) {
      // This markup is constant; form values are never interpreted as HTML.
      main.innerHTML = '<h1>Context viewer</h1><p>Read a Context shared as a GitHub gist. The gist must contain <code>context.json</code>.</p>' +
        '<form id="open-gist"><label for="gist-input">Gist ID or URL</label><input id="gist-input" name="gist" required autocomplete="off" placeholder="https://gist.github.com/owner/id"><button type="submit">Open Context</button></form>' +
        '<p id="gist-error" role="alert"></p><p class="sub">The viewer fetches JSON only. Answers stay in this browser; nothing is written to the gist. Anyone with a secret gist link can read it.</p>';
      document.getElementById('open-gist').addEventListener('submit', event => {
        event.preventDefault();
        try {
          const url = new URL(location.href);
          url.search = ''; url.hash = '';
          url.searchParams.set('gist', parseGist(document.getElementById('gist-input').value));
          location.assign(url.href);
        } catch (error) { document.getElementById('gist-error').textContent = error.message; }
      });
      return;
    }
    let gist = null;
    if (hosted) {
      const id = params.get('gist');
      if (!validID(id || '')) throw new Error('Invalid gist ID; expected hexadecimal characters.');
      gist = id.toLowerCase();
      if (params.has('view') && !['context', 'questions', 'history', 'diff'].includes(params.get('view'))) throw new Error('Unknown view; use context, questions, history or diff.');
    }
    const questions = hosted ? params.get('view') === 'questions' : document.body.dataset.view === 'questions';
    let doc, fallbackTitle = '';
    if (gist) {
      document.body.dataset.gist = gist;
      const meta = await getJSON('https://api.github.com/gists/' + gist);
      // Older revisions, their history and the changes between them.
      if (['history', 'diff'].includes(params.get('view')) || params.has('rev')) {
        if (typeof openContextHistory !== 'function') throw new Error('This viewer cannot show revisions.');
        window.addEventListener('hashchange', reveal);
        await openContextHistory({id: gist, meta, getJSON, gistDoc, hostLinks, reveal});
        return;
      }
      ({doc, description: fallbackTitle} = await gistDoc(meta));
    } else {
      if (location.protocol === 'file:') throw new Error('Browsers block file:// JSON fetches. Serve this directory over HTTP, or export again with offlineHtml: true.');
      // Portable HTTP hosting keeps normal authenticated/redirect behavior;
      // only untrusted gist metadata is constrained to non-redirecting fetches.
      doc = await getJSON('./context.json', 'same-origin', 'follow');
    }
    renderContext(doc, questions, fallbackTitle);
    if (hosted) {
      hostLinks(gist);
      // A gist keeps every revision of context.json; link to them.
      const nav = document.querySelector('main nav');
      if (nav && typeof openContextHistory === 'function') {
        const a = document.createElement('a');
        const url = new URL(location.href);
        url.search = ''; url.hash = '';
        url.searchParams.set('gist', gist); url.searchParams.set('view', 'history');
        a.href = url.pathname + url.search;
        a.textContent = 'History';
        nav.appendChild(a);
      }
    }
    initContextInteractions(questions);
    window.addEventListener('hashchange', reveal);
    reveal();
  } catch (error) { errorMessage(error); }
})();
