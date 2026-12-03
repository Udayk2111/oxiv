// File storage for Node.js: resumes are kept as files in DATA_DIR/resumes.
import fs from 'node:fs/promises';
import path from 'node:path';

export function folderFiles(dir) {
  const safe = (key) => {
    if (!/^[A-Za-z0-9._-]+$/.test(key) || key.startsWith('.')) throw new Error('Invalid file key');
    return path.join(dir, key);
  };
  return {
    async put(key, bytes) {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(safe(key), bytes);
    },
    async get(key) {
      try {
        return new Uint8Array(await fs.readFile(safe(key)));
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    async delete(key) {
      await fs.rm(safe(key), { force: true });
    },
  };
}
