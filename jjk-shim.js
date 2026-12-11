/* Shim: dá ao index.html as funções claude.use('db' | 'user' | 'sample')
   db     -> /api/db (Upstash Redis)
   sample -> /api/ai (Groq)                                              */
(function () {
  const post = async (url, body) => {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('[jjk]', url, j.error || r.status); throw new Error(j.error || 'HTTP ' + r.status); }
    return j;
  };
  const clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  /* ---------- usuário (id anônimo guardado no navegador) ---------- */
  let memUid = null;
  const uid = () => {
    try {
      let v = localStorage.getItem('jjk_uid');
      if (!v) { v = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); localStorage.setItem('jjk_uid', v); }
      return v;
    } catch (e) { return memUid || (memUid = String(Math.random()).slice(2) + Date.now()); }
  };
  const user = { id: async () => uid() };

  /* ---------- banco: polling de um snapshot único ---------- */
  const store = {}; let loaded = false, seq = 0, applied = 0, inflight = false, timer = null;
  const listeners = [];
  const snapOf = (path, v) => ({ id: path.split('/').pop(), exists: v !== undefined, data: () => clone(v) });
  const sliceOf = l => {
    if (l.type === 'doc') return store[l.path];
    const o = {}; for (const k in store) if (k.startsWith(l.name + '/')) o[k.slice(l.name.length + 1)] = store[k];
    return o;
  };
  const fire = () => {
    for (const l of listeners) {
      const s = sliceOf(l), sig = JSON.stringify(s === undefined ? null : s);
      if (l.sig === sig) continue; l.sig = sig;
      if (l.type === 'doc') l.cb(snapOf(l.path, s));
      else { const ids = Object.keys(s).sort(); l.cb({ size: ids.length, docs: ids.map(id => snapOf(l.name + '/' + id, s[id])) }); }
    }
  };
  async function poll(force) {
    if (inflight && !force) return;
    const my = ++seq; inflight = true;
    try {
      const j = await post('/api/db', { op: 'snapshot' });
      if (my > applied) { applied = my; for (const k in store) delete store[k]; Object.assign(store, j.docs || {}); loaded = true; fire(); }
    } catch (e) {
      if (!loaded) { loaded = true; listeners.forEach(l => l.err && l.err(e)); loaded = false; }
    } finally { if (my === seq) inflight = false; }
  }
  function start() {
    if (timer) return;
    poll(true);
    timer = setInterval(() => { if (!document.hidden) poll(); }, 2500);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(true); });
  }
  const listen = (l, cb, err) => { listeners.push(Object.assign(l, { cb, err, sig: undefined })); start(); if (loaded) fire(); return () => { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); }; };
  const write = async (body) => { const j = await post('/api/db', body); await poll(true); return j; };

  const db = {
    doc: path => ({
      id: path.split('/').pop(), path,
      get: async () => { const j = await post('/api/db', { op: 'get', path }); return snapOf(path, j.exists ? j.data : undefined); },
      set: data => write({ op: 'set', path, data }),
      update: data => write({ op: 'update', path, data }),
      delete: () => write({ op: 'delete', path }),
      acquire: async o => { const j = await post('/api/db', { op: 'acquire', path, holder: o.holder, ttlMs: o.ttlMs }); return { acquired: !!j.acquired }; },
      onSnapshot: (cb, err) => listen({ type: 'doc', path }, cb, err)
    }),
    collection: name => ({ onSnapshot: (cb, err) => listen({ type: 'col', name }, cb, err) })
  };

  /* ---------- IA (Groq) ---------- */
  const sample = { json: async (prompt, opts) => (await post('/api/ai', { prompt, tier: (opts && opts.modelTier) || 'default' })).json };

  const mods = { db, user, sample };
  window.claude = { use: async name => mods[name] || null };
})();
