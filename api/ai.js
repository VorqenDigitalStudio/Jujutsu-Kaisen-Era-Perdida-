
const { sameOrigin, limit } = require('./_redis');

const API = 'https://api.groq.com/openai/v1/chat/completions';

const MODELS = {
  quick: process.env.GROQ_MODEL_QUICK || 'openai/gpt-oss-20b',
  default: process.env.GROQ_MODEL_DEFAULT || 'openai/gpt-oss-120b',
};

function parseJson(t) {
  t = String(t).replace(/```json|```/g, '').trim();

  try {
    return JSON.parse(t);
  } catch {}

  const a = t.indexOf('{');
  const z = t.lastIndexOf('}');

  if (a >= 0 && z > a) {
    return JSON.parse(t.slice(a, z + 1));
  }

  throw new Error('resposta da IA não era JSON');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'método inválido' });
  }

  if (!sameOrigin(req)) {
    return res.status(403).json({ error: 'origem inválida' });
  }

  if (!process.env.GROQ_API_KEY) {
    return res.status(500).json({
      error: 'GROQ_API_KEY não configurada na Vercel.'
    });
  }

  if (!(await limit(req, 'ai', 20, 60))) {
    return res.status(429).json({
      error: 'muitas requisições, aguarde um pouco'
    });
  }

  try {
    const b = typeof req.body === 'string'
      ? JSON.parse(req.body || '{}')
      : (req.body || {});

    let msgs = typeof b.input === 'string'
      ? [{ role: 'user', content: b.input }]
      : b.input;

    if (!Array.isArray(msgs) || !msgs.length) {
      return res.status(400).json({ error: 'entrada inválida' });
    }

    msgs = msgs.map(m => ({
      role: ['system', 'assistant'].includes(m.role)
        ? m.role
        : 'user',
      content: String(m.content || '')
    }));

    if (msgs.reduce((n, m) => n + m.content.length, 0) > 8000) {
      return res.status(413).json({ error: 'texto grande demais' });
    }

    if (b.json) {
      const instruction =
        'Responda SOMENTE com um objeto JSON válido, sem texto antes ou depois e sem blocos de código.';

      const systemIndex = msgs.findIndex(m => m.role === 'system');

      if (systemIndex >= 0) {
        msgs[systemIndex].content += '\n' + instruction;
      } else {
        msgs.unshift({
          role: 'system',
          content: instruction
        });
      }
    }

    const body = {
      model: b.tier === 'quick' ? MODELS.quick : MODELS.default,
      messages: msgs,
      max_completion_tokens: 1024
    };

    if (b.json) {
      body.response_format = { type: 'json_object' };
    }

    const r = await fetch(API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    const j = await r.json();

    if (!r.ok) {
      return res.status(502).json({
        error: j.error?.message || 'erro na API da Groq'
      });
    }

    const text = j.choices?.[0]?.message?.content || '';

    return res.json(
      b.json
        ? { json: parseJson(text), text }
        : { text }
    );

  } catch (e) {
    return res.status(500).json({
      error: String(e.message || e).slice(0, 200)
    });
  }
};
