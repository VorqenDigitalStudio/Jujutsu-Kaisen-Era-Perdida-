const { cmd, sameOrigin, limit } = require('./_redis');

const COLLECTIONS = new Set(['techniques', 'battle', 'scene', 'battlelog']);
const ID = /^[A-Za-z0-9_\-]{1,80}$/;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'método inválido' });
  if (!sameOrigin(req)) return res.status(403).json({ error: 'origem inválida' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const { op, c, id } = b;
  try {
    if (!COLLECTIONS.has(c)) return res.status(400).json({ error: 'coleção inválida' });
    const key = 'jjk:c:' + c;
    if (op === 'list') {
      const flat = (await cmd('HGETALL', key)) || [];
      const docs = {};
      for (let i = 0; i < flat.length; i += 2) { try { docs[flat[i]] = JSON.parse(flat[i + 1]); } catch {} }
      return res.json({ docs });
    }
    if (!ID.test(String(id || ''))) return res.status(400).json({ error: 'id inválido' });
    if (op === 'get') {
      const v = await cmd('HGET', key, id);
      return res.json({ data: v ? JSON.parse(v) : null });
    }
    if (op === 'set' || op === 'update') {
      if (!(await limit(req, 'w', 120, 60))) return res.status(429).json({ error: 'muitas requisições' });
      let data = b.data;
      if (!data || typeof data !== 'object') return res.status(400).json({ error: 'dados inválidos' });
      if (op === 'update') {
        const cur = await cmd('HGET', key, id);
        data = { ...(cur ? JSON.parse(cur) : {}), ...data };
      }
      const s = JSON.stringify(data);
      if (s.length > 100000) return res.status(413).json({ error: 'documento grande demais' });
      await cmd('HSET', key, id, s);
      return res.json({ ok: true });
    }
    if (op === 'delete') {
      await cmd('HDEL', key, id);
      return res.json({ ok: true });
    }
    if (op === 'acquire') {
      const holder = String(b.holder || '').slice(0, 100);
      const ttl = Math.max(500, Math.min(60000, parseInt(b.ttlMs) || 4000));
      const lk = `jjk:lock:${c}:${id}`;
      const ok = await cmd('SET', lk, holder, 'PX', ttl, 'NX');
      if (ok === 'OK') return res.json({ acquired: true });
      if ((await cmd('GET', lk)) === holder) { await cmd('PEXPIRE', lk, ttl); return res.json({ acquired: true }); }
      return res.json({ acquired: false });
    }
    return res.status(400).json({ error: 'operação inválida' });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 200) });
  }
};
