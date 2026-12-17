import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { WORKSPACE_FILE_LIMIT_BYTES, WORKSPACE_LIMIT_BYTES } from '@arena/protocol';

export type WorkspaceFiles = Readonly<Record<string, string>>;

export class WorkspaceQuotaError extends RangeError {}
export class WorkspaceFormatError extends TypeError {}

export function validateWorkspacePath(path: string) {
  if (
    (!path.endsWith('.js') && !path.endsWith('.md')) ||
    /[\\\0]/u.test(path) ||
    /^[a-z]:/i.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw new WorkspaceFormatError('Invalid relative JavaScript or Markdown workspace path: ' + path);
}

function checkSize(size: number, total: number) {
  if (size > WORKSPACE_FILE_LIMIT_BYTES || total > WORKSPACE_LIMIT_BYTES)
    throw new WorkspaceQuotaError('Workspace source exceeds its byte quota');
}

async function walk(root: string, visit: (path: string, size: number) => Promise<void>, prefix = '') {
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) await walk(root, visit, path + '/');
    else if (entry.isFile()) await visit(path, (await lstat(join(root, path))).size);
    else throw new Error('Workspace contains a link or special file: ' + path);
  }
}

const operations = new Map<string, Promise<unknown>>();
async function withDirectory<T>(root: string, work: () => Promise<T>) {
  const previous = operations.get(root);
  const pending = previous ? previous.then(work, work) : work();
  operations.set(root, pending);
  try {
    return await pending;
  } finally {
    if (operations.get(root) === pending) operations.delete(root);
  }
}

export class SeatWorkspace {
  private constructor(readonly files: WorkspaceFiles) {
    Object.freeze(this);
  }

  static fromFiles(files: WorkspaceFiles): SeatWorkspace {
    if (!files || typeof files !== 'object' || Array.isArray(files))
      throw new WorkspaceFormatError('Expected a workspace file map');
    const copy: Record<string, string> = Object.create(null);
    let total = 0;
    for (const [path, source] of Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) {
      validateWorkspacePath(path);
      if (typeof source !== 'string') throw new WorkspaceFormatError('Expected text source for ' + path);
      const size = Buffer.byteLength(source);
      checkSize(size, (total += size));
      let parent = dirname(path);
      while (parent !== '.') {
        if (Object.hasOwn(files, parent)) throw new WorkspaceFormatError('File used as a directory: ' + parent);
        parent = dirname(parent);
      }
      copy[path] = source;
    }
    if (!Object.hasOwn(copy, 'index.js')) throw new WorkspaceFormatError('Workspace requires index.js');
    return new SeatWorkspace(Object.freeze(copy));
  }

  static async fromDisk(directory: string): Promise<SeatWorkspace> {
    const root = resolve(directory);
    return withDirectory(root, async () => {
      if (!(await lstat(root)).isDirectory()) throw new Error('Expected a workspace directory');
      const files: Record<string, string> = Object.create(null);
      let total = 0;
      await walk(root, async (path, size) => {
        validateWorkspacePath(path);
        checkSize(size, (total += size));
        files[path] = await readFile(join(root, path), 'utf8');
      });
      return SeatWorkspace.fromFiles(files);
    });
  }

  static loadFromDisk = SeatWorkspace.fromDisk;

  getFiles(): WorkspaceFiles {
    return this.files;
  }

  getFile(path: string): string | undefined {
    validateWorkspacePath(path);
    return this.files[path];
  }

  withFile(path: string, source: string): SeatWorkspace {
    return SeatWorkspace.fromFiles({ ...this.files, [path]: source });
  }

  withoutFile(path: string): SeatWorkspace {
    validateWorkspacePath(path);
    const remaining = { ...this.files };
    delete remaining[path];
    return SeatWorkspace.fromFiles(remaining);
  }

  async saveToDisk(directory: string): Promise<void> {
    const root = resolve(directory);
    await withDirectory(root, () => this.writeFiles(root));
  }

  private async writeFiles(root: string) {
    const parent = dirname(root);
    if (parent === root) throw new Error('A filesystem root cannot be a workspace');
    await mkdir(parent, { recursive: true });
    const previous = await lstat(root).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
      return undefined;
    });
    if (previous) {
      if (!previous.isDirectory()) throw new Error('Expected a workspace directory');
      await walk(root, async () => {});
    }
    const stage = await mkdtemp(join(parent, '.' + basename(root) + '-'));
    const files = join(stage, 'files'),
      backup = join(stage, 'previous');
    let keepBackup = false;
    try {
      await mkdir(files);
      for (const [path, source] of Object.entries(this.files)) {
        const target = join(files, path);
        await mkdir(dirname(target), { recursive: true });
        // Exclusive creation also detects names that collide on this filesystem.
        await writeFile(target, source, { flag: 'wx' });
      }
      if (previous) await rename(root, backup);
      try {
        await rename(files, root);
      } catch (error) {
        if (previous) {
          keepBackup = true;
          await rename(backup, root);
          keepBackup = false;
        }
        throw error;
      }
    } finally {
      if (!keepBackup) await rm(stage, { recursive: true, force: true });
    }
  }
}
