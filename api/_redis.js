
const URL_ =
  process.env.UPSTASH_REDIS_REST_URL ||
  process.env.KV_REST_API_URL;

const TOKEN =
  process.env.UPSTASH_REDIS_REST_TOKEN ||
  process.env.KV_REST_API_TOKEN;

async function cmd(...args) {
  if (!URL_ || !TOKEN) {
    throw new Error('Banco não configurado: variáveis do Upstash ausentes.');
  }

  const response = await fetch(URL_, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args.map(String)),
  });

  if (!response.ok) {
    throw new Error(`Erro no Redis: HTTP ${response.status}`);
  }

  const result = await response.json();

  if (result.error) {
    throw new Error(`Redis: ${result.error}`);
  }

  return result.result;
}

function sameOrigin(req) {
  const origin = req.headers.origin;

  if (!origin) return false;

  try {
    const originUrl = new URL(origin);
    const host = req.headers.host;

    return originUrl.host === host;
  } catch {
    return false;
  }
}

async function limit(req, bucket, max, windowSec) {
  const ip = String(
    req.headers['x-forwarded-for'] || 'unknown'
  ).split(',')[0].trim();

  const key = `jjk:rl:${bucket}:${ip}`;

  const count = await cmd('INCR', key);

  if (Number(count) === 1) {
    await cmd('EXPIRE', key, windowSec);
  }

  return Number(count) <= max;
}

module.exports = {
  cmd,
  sameOrigin,
  limit,
};
