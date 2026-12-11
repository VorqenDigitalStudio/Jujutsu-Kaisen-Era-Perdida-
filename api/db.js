// Banco do jogo no Upstash Redis (REST). Todos os docs ficam num hash só: path -> JSON.
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const HASH = 'jjk:docs';
const OK_PATH = /^(?:(?:techniques|battle)\/[a-z0-9_-]{1,40}|scene\/current|battlelog\/current)$/;

async function redis(cmd) {
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || 'upstash ' + r.status);
  return j.result;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function withLock(path, fn) {
  const key = 'jjk:lock:' + path, tok = Math.random().toString(36).slice(2);
  for (let i = 0; i < 20; i++) {
    if ((await redis(['SET', key, tok, 'NX', 'PX', '3000'])) === 'OK') {
      try { return await fn(); } finally { if ((await redis(['GET', key])) === tok) await redis(['DEL', key]); }
    }
    await sleep(100);
  }
  throw new Error('ocupado');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'método inválido' });
  if (!URL_ || !TOKEN) return res.status(500).json({ error: 'Upstash não configurado (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN)' });
  try {
    const { op, path, data, holder, ttlMs } = req.body || {};
    if (op === 'snapshot') {
      const flat = (await redis(['HGETALL', HASH])) || [], docs = {};
      for (let i = 0; i < flat.length; i += 2) { try { docs[flat[i]] = JSON.parse(flat[i + 1]); } catch (e) {} }
      return res.status(200).json({ docs });
    }
    if (typeof path !== 'string' || !OK_PATH.test(path)) return res.status(400).json({ error: 'path inválido' });
    if (op === 'get') {
      const v = await redis(['HGET', HASH, path]);
      return res.status(200).json(v ? { exists: true, data: JSON.parse(v) } : { exists: false });
    }
    if (op === 'delete') { await redis(['HDEL', HASH, path]); return res.status(200).json({ ok: true }); }
    if (op === 'acquire') {
      const ttl = Math.max(500, Math.min(60000, parseInt(ttlMs) || 4000)), key = 'jjk:lease:' + path, h = String(holder || '').slice(0, 80);
      if (!h) return res.status(400).json({ error: 'holder' });
      let ok = (await redis(['SET', key, h, 'NX', 'PX', ttl])) === 'OK';
      if (!ok && (await redis(['GET', key])) === h) { await redis(['PEXPIRE', key, ttl]); ok = true; }
      return res.status(200).json({ acquired: ok });
    }
    if (op === 'set' || op === 'update') {
      if (!data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'data inválido' });
      if (JSON.stringify(data).length > 30000) return res.status(413).json({ error: 'doc grande demais' });
      if (op === 'set') { await redis(['HSET', HASH, path, JSON.stringify(data)]); return res.status(200).json({ ok: true }); }
      return await withLock(path, async () => {
        const cur = await redis(['HGET', HASH, path]);
        if (!cur) return res.status(404).json({ error: 'doc não existe' });
        await redis(['HSET', HASH, path, JSON.stringify(Object.assign(JSON.parse(cur), data))]);
        return res.status(200).json({ ok: true });
      });
    }
    return res.status(400).json({ error: 'op inválida' });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 200) });
  }
};
