const { sameOrigin, limit } = require('./_redis');

const API = process.env.ANTHROPIC_API_URL || 'https://api.anthropic.com/v1/messages';
const MODELS = {
  quick: process.env.ANTHROPIC_MODEL_QUICK || 'claude-haiku-5-5',
  default: process.env.ANTHROPIC_MODEL_DEFAULT || 'claude-sonnet-5-5',
};

function parseJson(t) {
  t = String(t).replace(/```json|```/g, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), z = t.lastIndexOf('}');
  if (a >= 0 && z > a) return JSON.parse(t.slice(a, z + 1));
  throw new Error('resposta da IA não era JSON');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'método inválido' });
  if (!sameOrigin(req)) return res.status(403).json({ error: 'origem inválida' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'ANTHROPIC_API_KEY não configurada no Vercel.' });
  if (!(await limit(req, 'ai', 20, 60))) return res.status(429).json({ error: 'muitas requisições, aguarde um pouco' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  let msgs = typeof b.input === 'string' ? [{ role: 'user', content: b.input }] : b.input;
  if (!Array.isArray(msgs) || !msgs.length) return res.status(400).json({ error: 'entrada inválida' });
  msgs = msgs.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') }));
  if (msgs.reduce((n, m) => n + m.content.length, 0) > 8000) return res.status(413).json({ error: 'texto grande demais' });
  const body = {
    model: b.tier === 'quick' ? MODELS.quick : MODELS.default,
    max_tokens: 1024,
    messages: msgs,
  };
  if (b.json) body.system = 'Responda SOMENTE com um objeto JSON válido, sem texto antes ou depois e sem blocos de código.';
  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok) return res.status(502).json({ error: (j.error && j.error.message) || 'erro na API da Anthropic' });
    const text = (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('');
    return res.json(b.json ? { json: parseJson(text), text } : { text });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 200) });
  }
};
