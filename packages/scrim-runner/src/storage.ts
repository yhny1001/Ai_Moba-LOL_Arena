import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function atomicFile(path: string, data: string | Uint8Array) {
  const temp = join(dirname(path), '.' + randomUUID() + '.tmp');
  try {
    await writeFile(temp, data, { flag: 'wx' });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
export async function jsonFile(path: string, data: unknown) {
  await atomicFile(path, JSON.stringify(data));
}
export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}
export async function children(dir: string) {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const names = await Promise.all(entries.map(async (d) => {
      if (d.name.startsWith('.')) return undefined;
      if (d.isDirectory()) return d.name;
      if (d.isSymbolicLink()) {
        try {
          if ((await stat(join(dir, d.name))).isDirectory()) return d.name;
        } catch {
          return undefined;
        }
      }
      return undefined;
    }));
    return names.filter((name): name is string => name !== undefined).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}
// Immutable directories are the commit unit. A reader sees all files for a generation
// (or both halves of a replay) in one rename. Hidden staging directories are ignored.
export async function publishDirectory<T>(dest: string, fill: (stage: string) => Promise<T>) {
  const parent = dirname(dest);
  await mkdir(parent, { recursive: true });
  const stage = await mkdtemp(join(parent, '.pending-'));
  try {
    const result = await fill(stage);
    try {
      await rename(stage, dest);
    } catch (error) {
      // Windows reports EPERM for a rename onto an existing directory.
      if ((error as NodeJS.ErrnoException).code === 'EPERM' && await stat(dest).then(s => s.isDirectory(), () => false))
        throw Object.assign(new Error('Directory already exists'), { code: 'EEXIST', cause: error });
      throw error;
    }
    return result;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
