import * as RNFS from '@dr.pogodin/react-native-fs';
import { Buffer } from 'buffer';

/**
 * The node-style `fs.promises` API isomorphic-git expects, implemented on top of
 * @dr.pogodin/react-native-fs (the file system library the rest of the app uses).
 *
 * Binary data crosses the bridge as base64. Errors carry node's `code` (ENOENT, EEXIST,
 * ENOTDIR, ENOTEMPTY) because isomorphic-git branches on them.
 */

type Encoding = 'utf8' | { encoding?: string | null } | undefined | null;

function encodingOf(options: Encoding): 'utf8' | null {
    if (!options) return null;
    if (typeof options === 'string') return options === 'utf8' || options === 'utf-8' ? 'utf8' : null;
    return options.encoding === 'utf8' || options.encoding === 'utf-8' ? 'utf8' : null;
}

function fsError(code: string, syscall: string, path: string): Error & { code: string } {
    const error = new Error(`${code}: ${syscall} '${path}'`) as Error & { code: string; path: string; syscall: string };
    error.code = code;
    error.path = path;
    error.syscall = syscall;
    return error;
}

function parentOf(path: string): string {
    const index = path.replace(/\/+$/, '').lastIndexOf('/');
    return index <= 0 ? '/' : path.slice(0, index);
}

class Stats {
    type: 'file' | 'dir';
    mode: number;
    size: number;
    ino = 0;
    uid = 1;
    gid = 1;
    dev = 1;
    mtimeMs: number;
    ctimeMs: number;
    constructor(type: 'file' | 'dir', size: number, mtimeMs: number, ctimeMs: number) {
        this.type = type;
        this.mode = type === 'dir' ? 0o40755 : 0o100644;
        this.size = size;
        this.mtimeMs = mtimeMs;
        this.ctimeMs = ctimeMs;
    }
    isFile() { return this.type === 'file'; }
    isDirectory() { return this.type === 'dir'; }
    isSymbolicLink() { return false; }
}

function toMillis(value: unknown): number {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
    if (typeof value === 'string') return new Date(value).getTime() || 0;
    return 0;
}

async function stat(path: string): Promise<Stats> {
    if (!(await RNFS.exists(path))) throw fsError('ENOENT', 'stat', path);
    const result = await RNFS.stat(path);
    return new Stats(result.isDirectory() ? 'dir' : 'file', Number(result.size) || 0, toMillis(result.mtime), toMillis(result.ctime ?? result.mtime));
}

async function readFile(path: string, options?: Encoding): Promise<string | Uint8Array> {
    if (!(await RNFS.exists(path))) throw fsError('ENOENT', 'open', path);
    if (encodingOf(options) === 'utf8') return RNFS.readFile(path, 'utf8');
    const base64 = await RNFS.readFile(path, 'base64');
    return Buffer.from(base64, 'base64');
}

async function writeFile(path: string, data: string | Uint8Array, _options?: Encoding): Promise<void> {
    const parent = parentOf(path);
    if (!(await RNFS.exists(parent))) throw fsError('ENOENT', 'open', path);
    if (typeof data === 'string') {
        await RNFS.writeFile(path, data, 'utf8');
        return;
    }
    await RNFS.writeFile(path, Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64'), 'base64');
}

async function unlink(path: string): Promise<void> {
    if (!(await RNFS.exists(path))) throw fsError('ENOENT', 'unlink', path);
    await RNFS.unlink(path);
}

async function readdir(path: string): Promise<string[]> {
    if (!(await RNFS.exists(path))) throw fsError('ENOENT', 'scandir', path);
    const info = await RNFS.stat(path);
    if (!info.isDirectory()) throw fsError('ENOTDIR', 'scandir', path);
    const items = await RNFS.readDir(path);
    return items.map((item) => item.name);
}

async function mkdir(path: string): Promise<void> {
    if (await RNFS.exists(path)) throw fsError('EEXIST', 'mkdir', path);
    if (!(await RNFS.exists(parentOf(path)))) throw fsError('ENOENT', 'mkdir', path);
    await RNFS.mkdir(path);
}

async function rmdir(path: string): Promise<void> {
    if (!(await RNFS.exists(path))) throw fsError('ENOENT', 'rmdir', path);
    const items = await RNFS.readDir(path);
    if (items.length > 0) throw fsError('ENOTEMPTY', 'rmdir', path);
    await RNFS.unlink(path);
}

/** Android app storage has no symlinks - git falls back to writing the link target as a file */
async function readlink(path: string): Promise<string> {
    throw fsError('ENOENT', 'readlink', path);
}

async function symlink(target: string, path: string): Promise<void> {
    await writeFile(path, target, 'utf8');
}

async function chmod(): Promise<void> {
    // Not supported by the storage - executable bits are tracked in the index only
}

export const gitFs = {
    promises: {
        readFile,
        writeFile,
        unlink,
        readdir,
        mkdir,
        rmdir,
        stat,
        lstat: stat,
        readlink,
        symlink,
        chmod,
    },
};

export default gitFs;
