
const { sameOrigin, limit } = require('./_redis');

const API = 'https://api.groq.com/openai/v1/chat/completions';

const MODELS = {
  quick: process.env.GROQ_MODEL_QUICK || 'openai/gpt-oss-20b',
  default: process.env.GROQ_MODEL_DEFAULT || 'openai/gpt-oss-120b',
};

function parseJson(value) {
  const text = String(value || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  try {
    return JSON.parse(text);
  } catch {}

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');

  if (start !== -1 && end > start) {
    const parsed = JSON.parse(text.slice(start, end + 1));

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed;
    }
  }

  throw new Error('A IA retornou um JSON inválido.');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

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

  try {
    if (!(await limit(req, 'ai', 20, 60))) {
      return res.status(429).json({
        error: 'muitas requisições, aguarde um pouco'
      });
    }

    const b = typeof req.body === 'string'
      ? JSON.parse(req.body || '{}')
      : (req.body || {});

    let msgs = typeof b.input === 'string'
      ? [{ role: 'user', content: b.input }]
      : b.input;

    if (!Array.isArray(msgs) || !msgs.length || msgs.length > 30) {
      return res.status(400).json({ error: 'entrada inválida' });
    }

    msgs = msgs.map((message) => {
      if (!message || typeof message !== 'object') {
        throw new Error('Mensagem inválida.');
      }

      const role = ['system', 'assistant'].includes(message.role)
        ? message.role
        : 'user';

      return {
        role,
        content: String(message.content || '')
      };
    });

    const totalLength = msgs.reduce(
      (total, message) => total + message.content.length,
      0
    );

    if (!totalLength || totalLength > 8000) {
      return res.status(413).json({ error: 'texto inválido ou grande demais' });
    }

    if (b.json) {
      const instruction =
        'Responda somente com um objeto JSON válido, sem texto antes ou depois.';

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

    const response = await fetch(API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error('[GROQ ERROR]', response.status, result);

      return res.status(502).json({
        error: result.error?.message || `Erro na Groq: HTTP ${response.status}`
      });
    }

    const output = result.choices?.[0]?.message?.content;

    if (typeof output !== 'string' || !output.trim()) {
      throw new Error('A Groq retornou uma resposta vazia.');
    }

    if (b.json) {
      return res.status(200).json({
        json: parseJson(output),
        text: output
      });
    }

    return res.status(200).json({
      text: output
    });

  } catch (error) {
    console.error('[API AI ERROR]', error);

    return res.status(500).json({
      error: String(error.message || 'Erro interno na IA').slice(0, 200)
    });
  }
};
