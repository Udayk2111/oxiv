// Adapters for Cloudflare: the D1 database, and resume storage inside D1.
const norm = (params) => params.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));

export function d1Database(d1) {
  const prep = (sql, params = []) => {
    const s = d1.prepare(sql);
    return params.length ? s.bind(...norm(params)) : s;
  };
  const meta = (r) => ({ lastId: r.meta?.last_row_id, changes: r.meta?.changes });
  return {
    async get(sql, ...params) { return (await prep(sql, params).first()) ?? undefined; },
    async all(sql, ...params) { return (await prep(sql, params).all()).results; },
    async run(sql, ...params) { return meta(await prep(sql, params).run()); },
    // D1 runs a batch as a single transaction: all statements succeed or none do
    async batch(stmts) {
      if (!stmts.length) return [];
      return (await d1.batch(stmts.map((s) => prep(s.sql, s.params)))).map(meta);
    },
  };
}

// A D1 row holds at most about 2 MB, so files are stored in chunks.
const CHUNK = 512 * 1024;

export function d1Files(db) {
  return {
    async put(key, bytes) {
      await db.run('DELETE FROM files WHERE key = ?', key);
      for (let i = 0, seq = 0; i < bytes.length; i += CHUNK, seq++) {
        await db.run('INSERT INTO files (key, seq, data) VALUES (?, ?, ?)', key, seq, bytes.subarray(i, i + CHUNK));
      }
    },
    async get(key) {
      const rows = await db.all('SELECT data FROM files WHERE key = ? ORDER BY seq', key);
      if (!rows.length) return null;
      const parts = rows.map((r) => new Uint8Array(r.data));
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) { out.set(p, at); at += p.length; }
      return out;
    },
    async delete(key) {
      await db.run('DELETE FROM files WHERE key = ?', key);
    },
  };
}

/** Optional: resumes in an R2 bucket instead (bind it as RESUMES). */
export function r2Files(bucket) {
  return {
    async put(key, bytes) { await bucket.put(key, bytes); },
    async get(key) {
      const obj = await bucket.get(key);
      return obj ? new Uint8Array(await obj.arrayBuffer()) : null;
    },
    async delete(key) { await bucket.delete(key); },
  };
}
