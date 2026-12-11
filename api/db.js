
const { cmd, sameOrigin, limit } = require('./_redis');

const COLLECTIONS = new Set([
  'techniques',
  'battle',
  'scene',
  'battlelog',
]);

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_SIZE = 100000;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'método inválido' });
  }

  if (!sameOrigin(req)) {
    return res.status(403).json({ error: 'origem inválida' });
  }

  try {
    const b = typeof req.body === 'string'
      ? JSON.parse(req.body || '{}')
      : (req.body || {});

    const { op, c, id } = b;

    if (!COLLECTIONS.has(c)) {
      return res.status(400).json({ error: 'coleção inválida' });
    }

    const key = `jjk:c:${c}`;

    // LISTAR DOCUMENTOS
    if (op === 'list') {
      const flat = (await cmd('HGETALL', key)) || [];
      const docs = {};

      if (!Array.isArray(flat)) {
        throw new Error('Resposta inválida do Redis ao listar documentos.');
      }

      for (let i = 0; i < flat.length; i += 2) {
        try {
          docs[flat[i]] = JSON.parse(flat[i + 1]);
        } catch {
          // Ignora documentos corrompidos individualmente.
        }
      }

      return res.status(200).json({
        docs,
        size: Object.keys(docs).length,
      });
    }

    if (!ID.test(String(id || ''))) {
      return res.status(400).json({ error: 'id inválido' });
    }

    // BUSCAR DOCUMENTO
    if (op === 'get') {
      const value = await cmd('HGET', key, id);

      if (value === null || value === undefined) {
        return res.status(200).json({ data: null });
      }

      try {
        return res.status(200).json({ data: JSON.parse(value) });
      } catch {
        throw new Error('Documento inválido armazenado no Redis.');
      }
    }

    // SALVAR OU ATUALIZAR
    if (op === 'set' || op === 'update') {
      if (!(await limit(req, 'w', 120, 60))) {
        return res.status(429).json({
          error: 'muitas requisições, aguarde um pouco',
        });
      }

      let data = b.data;

      if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data)
      ) {
        return res.status(400).json({ error: 'dados inválidos' });
      }

      if (op === 'update') {
        const current = await cmd('HGET', key, id);
        let previous = {};

        if (current) {
          try {
            previous = JSON.parse(current);
          } catch {
            throw new Error('Não foi possível ler o documento atual.');
          }
        }

        data = { ...previous, ...data };
      }

      const serialized = JSON.stringify(data);

      if (serialized.length > MAX_SIZE) {
        return res.status(413).json({
          error: 'documento grande demais',
        });
      }

      await cmd('HSET', key, id, serialized);

      return res.status(200).json({ ok: true });
    }

    // EXCLUIR DOCUMENTO
    if (op === 'delete') {
      await cmd('HDEL', key, id);
      return res.status(200).json({ ok: true });
    }

    // BLOQUEIO DE AÇÃO SIMULTÂNEA
    if (op === 'acquire') {
      const holder = String(b.holder || '').slice(0, 100);

      if (!holder) {
        return res.status(400).json({
          error: 'identificador do bloqueio ausente',
        });
      }

      const ttl = Math.max(
        500,
        Math.min(60000, parseInt(b.ttlMs, 10) || 4000)
      );

      const lockKey = `jjk:lock:${c}:${id}`;

      const result = await cmd(
        'SET',
        lockKey,
        holder,
        'PX',
        ttl,
        'NX'
      );

      if (result === 'OK') {
        return res.status(200).json({ acquired: true });
      }

      const currentHolder = await cmd('GET', lockKey);

      if (currentHolder === holder) {
        await cmd('PEXPIRE', lockKey, ttl);
        return res.status(200).json({ acquired: true });
      }

      return res.status(200).json({ acquired: false });
    }

    return res.status(400).json({
      error: 'operação inválida',
    });

  } catch (error) {
    console.error('[API DB ERROR]', error);

    return res.status(500).json({
      error: String(error.message || 'Erro interno no banco').slice(0, 200),
    });
  }
};
