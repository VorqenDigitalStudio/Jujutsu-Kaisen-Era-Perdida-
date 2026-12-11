const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

async function cmd(...args) {
  if (!URL_ || !TOKEN) throw new Error('Banco não configurado (faltam as variáveis do Upstash Redis).');
  const r = await fetch(URL_, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify(args.map(String)),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

function sameOrigin(req) {
  const o = req.headers.origin;
  if (!o) return true;
  try { return new URL(o).host === req.headers.host; } catch { return false; }
}

async function limit(req, bucket, max, windowSec) {
  try {
    const ip = String(req.headers['x-forwarded-for'] || 'x').split(',')[0].trim();
    const k = `jjk:rl:${bucket}:${ip}`;
    const n = await cmd('INCR', k);
    if (n === 1) await cmd('EXPIRE', k, windowSec);
    return n <= max;
  } catch { return true; }
}

module.exports = { cmd, sameOrigin, limit };
