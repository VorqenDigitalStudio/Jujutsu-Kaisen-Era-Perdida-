// Exclusividade das 10 técnicas inatas — Redis/Upstash compartilhado entre usuários.
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const KEY = 'jjk:inatas:claims';
const TECHNIQUES = ['limitless','ten-shadows','cursed-speech','boogie-woogie','idle-transfiguration','shrine','blood-manipulation','projection-sorcery','disaster-flames','star-rage'];

async function redis(command) {
  const response = await fetch(REDIS_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + REDIS_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(command)
  });
  const payload = await response.json();
  if (!response.ok || payload.error) throw new Error(payload.error || 'Falha no Redis');
  return payload.result;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (!REDIS_URL || !REDIS_TOKEN) return res.status(500).json({ error: 'Banco de dados não configurado.' });

  try {
    if (req.method === 'GET') {
      const raw = await redis(['HGETALL', KEY]) || [];
      const claims = {};
      for (let i = 0; i < raw.length; i += 2) {
        try { claims[raw[i]] = JSON.parse(raw[i + 1]); } catch (_) {}
      }
      return res.status(200).json({ claims });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' });
    const { action, technique, name, owner } = req.body || {};
    if (!TECHNIQUES.includes(technique) || typeof owner !== 'string' || !owner || owner.length > 100) {
      return res.status(400).json({ error: 'Dados inválidos.' });
    }

    if (action === 'claim') {
      const value = JSON.stringify({ name: String(name || 'Anônimo').trim().slice(0, 40) || 'Anônimo', owner });
      const result = await redis(['EVAL',
        "local current=redis.call('HGET',KEYS[1],ARGV[1]); if current then local ok,obj=pcall(cjson.decode,current); if ok and obj.owner==ARGV[3] then redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]); return 1 end; return 0 end; redis.call('HSET',KEYS[1],ARGV[1],ARGV[2]); return 1",
        '1', KEY, technique, value, owner
      ]);
      return res.status(200).json({ acquired: Number(result) === 1 });
    }

    if (action === 'release') {
      const result = await redis(['EVAL',
        "local current=redis.call('HGET',KEYS[1],ARGV[1]); if not current then return 0 end; local ok,obj=pcall(cjson.decode,current); if ok and obj.owner==ARGV[2] then redis.call('HDEL',KEYS[1],ARGV[1]); return 1 end; return 0",
        '1', KEY, technique, owner
      ]);
      return res.status(200).json({ released: Number(result) === 1 });
    }

    return res.status(400).json({ error: 'Ação inválida.' });
  } catch (error) {
    return res.status(500).json({ error: String(error.message || 'Erro interno').slice(0, 180) });
  }
};
