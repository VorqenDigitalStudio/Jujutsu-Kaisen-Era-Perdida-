// Proxy para a Groq. A chave fica só no servidor (GROQ_API_KEY).
const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
// "quick" = avaliações rápidas; "default" = julgamento da rodada. Troque por env se a Groq mudar os modelos.
const MODELS = {
  quick: [process.env.GROQ_MODEL_QUICK || 'openai/gpt-oss-20b', 'openai/gpt-oss-120b'],
  default: [process.env.GROQ_MODEL_DEFAULT || 'openai/gpt-oss-120b', 'openai/gpt-oss-20b']
};
const SYSTEM = 'Você responde SOMENTE com um objeto JSON válido, sem texto antes ou depois e sem markdown.';

function parseJson(t) {
  try { return JSON.parse(t); } catch (e) {}
  const m = String(t).match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
  return null;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'método inválido' });
  const key = process.env.GROQ_API_KEY;
  if (!key) return res.status(500).json({ error: 'GROQ_API_KEY não configurada' });
  const { prompt, tier } = req.body || {};
  if (typeof prompt !== 'string' || prompt.length < 10 || prompt.length > 9000) return res.status(400).json({ error: 'prompt inválido' });
  let lastErr = 'falha';
  for (const model of MODELS[tier === 'quick' ? 'quick' : 'default']) {
    const body = {
      model, temperature: 0.3, max_completion_tokens: 2000,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: prompt }]
    };
    if (model.startsWith('openai/gpt-oss')) { body.reasoning_effort = 'low'; body.include_reasoning = false; }
    try {
      const ac = new AbortController(), to = setTimeout(() => ac.abort(), 17000);
      const r = await fetch(GROQ, { method: 'POST', signal: ac.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      clearTimeout(to);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { lastErr = (j.error && j.error.message) || 'groq ' + r.status; if (r.status === 400 || r.status === 404) continue; return res.status(502).json({ error: lastErr }); }
      const out = parseJson(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content);
      if (out && typeof out === 'object') return res.status(200).json({ json: out, model });
      lastErr = 'resposta sem JSON';
    } catch (e) { lastErr = String(e.message || e); }
  }
  return res.status(502).json({ error: String(lastErr).slice(0, 200) });
};
