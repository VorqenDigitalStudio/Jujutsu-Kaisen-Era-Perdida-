/* Substitui o runtime "claude" do claude.ai: banco compartilhado (polling) + IA via /api. */
(function () {
  if (window.claude && window.claude.use) return;
  var uid = null;
  try { uid = localStorage.getItem('jjk_uid'); } catch (e) {}
  if (!uid) {
    uid = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
    try { localStorage.setItem('jjk_uid', uid); } catch (e) {}
  }
  function call(ep, body) {
    return fetch('/api/' + ep, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); });
  }
  var pollers = new Set();
  function bump() { pollers.forEach(function (f) { f(); }); }
  function snap(id, data) { return { id: id, exists: data != null, data: function () { return data == null ? undefined : data; }, metadata: { fromCache: false } }; }
  function watch(fetcher, build, cb, errcb) {
    var last = null, dead = false, busy = false;
    function tick() {
      if (dead || busy || document.hidden) return;
      busy = true;
      fetcher().then(function (j) {
        var s = JSON.stringify(j);
        if (s !== last) { last = s; cb(build(j)); }
      }).catch(function (e) { if (errcb && last === null) errcb(e); }).then(function () { busy = false; });
    }
    pollers.add(tick); tick();
    var iv = setInterval(tick, 2500);
    return function () { dead = true; clearInterval(iv); pollers.delete(tick); };
  }
  function split(p) { var i = p.indexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; }
  var db = {
    doc: function (path) {
      var a = split(path), c = a[0], id = a[1];
      function w(op, extra) { return call('db', Object.assign({ op: op, c: c, id: id }, extra || {})); }
      return {
        get: function () { return w('get').then(function (j) { return snap(id, j.data); }); },
        set: function (data) { return w('set', { data: data }).then(function (r) { bump(); return r; }); },
        update: function (data) { return w('update', { data: data }).then(function (r) { bump(); return r; }); },
        delete: function () { return w('delete').then(function (r) { bump(); return r; }); },
        acquire: function (o) { return w('acquire', { holder: o && o.holder, ttlMs: o && o.ttlMs }); },
        onSnapshot: function (cb, errcb) {
          return watch(function () { return w('get'); }, function (j) { return snap(id, j.data); }, cb, errcb);
        }
      };
    },
    collection: function (c) {
      return {
        onSnapshot: function (cb, errcb) {
          return watch(function () { return call('db', { op: 'list', c: c }); }, function (j) {
            var ids = Object.keys(j.docs || {});
            return { docs: ids.map(function (k) { return snap(k, j.docs[k]); }), size: ids.length, metadata: { fromCache: false } };
          }, cb, errcb);
        }
      };
    }
  };
  var user = { id: function () { return Promise.resolve(uid); }, isOwner: function () { return Promise.resolve(false); }, canEdit: function () { return Promise.resolve(true); } };
  function sample(input, opts) {
    return call('ai', { input: input, tier: opts && opts.modelTier }).then(function (j) { return { text: j.text, truncated: false }; });
  }
  sample.json = function (input, opts) {
    return call('ai', { input: input, tier: opts && opts.modelTier, json: true }).then(function (j) { return j.json; });
  };
  window.claude = {
    use: function (name) {
      return Promise.resolve(name === 'db' ? db : name === 'user' ? user : name === 'sample' ? sample : null);
    }
  };
})();
