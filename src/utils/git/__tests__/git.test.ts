/**
 * Runs the real isomorphic-git against the RNFS adapter, with RNFS backed by node's fs in a temp
 * folder - covers the adapter's error codes and binary handling end to end.
 */
import nodeFs from 'fs';


jest.mock('isomorphic-git', () => jest.requireActual(require('path').join(process.cwd(), 'node_modules/isomorphic-git/index.cjs')));

jest.mock('@dr.pogodin/react-native-fs', () => {
    const fs = require('fs');
    const toStat = (path: string) => {
        const s = fs.statSync(path);
        return { path, name: path.split('/').pop(), size: s.size, mode: s.mode, ctime: s.ctime, mtime: s.mtime, originalFilepath: path, isFile: () => s.isFile(), isDirectory: () => s.isDirectory() };
    };
    return {
        DocumentDirectoryPath: fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'oxcode-git-')),
        exists: async (path: string) => fs.existsSync(path),
        stat: async (path: string) => toStat(path),
        readDir: async (path: string) => fs.readdirSync(path).map((name: string) => toStat(`${path}/${name}`)),
        readFile: async (path: string, encoding: string) => (encoding === 'base64' ? fs.readFileSync(path).toString('base64') : fs.readFileSync(path, 'utf8')),
        writeFile: async (path: string, data: string, encoding: string) => fs.writeFileSync(path, encoding === 'base64' ? Buffer.from(data, 'base64') : data),
        mkdir: async (path: string) => { fs.mkdirSync(path, { recursive: true }); },
        unlink: async (path: string) => fs.rmSync(path, { recursive: true, force: true }),
        moveFile: async (from: string, to: string) => fs.renameSync(from, to),
    };
});

jest.mock('@/store/UIStore', () => {
    const store: Record<string, any> = {};
    return {
        __esModule: true,
        default: {
            getFromStorage: async (key: string, fallback: any) => (key in store ? store[key] : fallback),
            setToStorage: async (key: string, value: any) => { store[key] = value; },
        },
    };
});

import * as Git from '@/utils/git';
import * as Workspace from '@/utils/workspace';
import gitFs from '@/utils/git/fs';

// The mock above made the temp folder (jest hoists mocks above everything else)
const TMP: string = jest.requireMock('@dr.pogodin/react-native-fs').DocumentDirectoryPath;

afterAll(() => {
    nodeFs.rmSync(TMP, { recursive: true, force: true });
});

describe('workspace files', () => {
    test('write, read, edit, search, list', async () => {
        expect(Workspace.WORKSPACE_ROOT).toBe(`${TMP}/workspace`);
        const created = await Workspace.writeTextFile('demo/src/app.ts', 'const a = 1;\nconsole.log(a);\n');
        expect(created.created).toBe(true);
        expect(created.diff.additions).toBe(2);

        const edited = await Workspace.editTextFile('demo/src/app.ts', [{ oldText: 'const a = 1;', newText: 'const a = 2;' }]);
        expect(edited.diff).toMatchObject({ additions: 1, deletions: 1 });
        expect((await Workspace.readTextFile('demo/src/app.ts')).content).toBe('const a = 2;\nconsole.log(a);\n');

        const search = await Workspace.searchFiles({ path: 'demo', glob: '*.ts', query: 'console' });
        expect(search.matches).toEqual([{ path: 'demo/src/app.ts', line: 2, text: 'console.log(a);' }]);

        const tree = await Workspace.listTree('demo', { depth: 3 });
        expect(tree.text).toContain('src/');
        expect(tree.text).toContain('app.ts');

        await expect(Workspace.readTextFile('../escape')).rejects.toThrow('outside the workspace');
    });
});

describe('fs adapter', () => {
    test('node error codes and binary round trip', async () => {
        const base = `${TMP}/workspace`;
        await expect(gitFs.promises.readFile(`${base}/missing`)).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(gitFs.promises.mkdir(`${base}/demo`)).rejects.toMatchObject({ code: 'EEXIST' });
        await expect(gitFs.promises.rmdir(`${base}/demo`)).rejects.toMatchObject({ code: 'ENOTEMPTY' });
        const bytes = new Uint8Array([0, 1, 2, 250, 255]);
        await gitFs.promises.writeFile(`${base}/bin.dat`, bytes);
        expect(Array.from(await gitFs.promises.readFile(`${base}/bin.dat`) as Uint8Array)).toEqual([0, 1, 2, 250, 255]);
        await gitFs.promises.unlink(`${base}/bin.dat`);
    });
});

describe('git', () => {
    test('init, status, diff, commit, log, branches', async () => {
        await Git.initRepository('demo');
        const repos = await Git.listRepositories();
        expect(repos.map((repo) => repo.dir)).toEqual(['demo']);

        let status = await Git.getStatus('demo');
        expect(status).toEqual([{ path: 'src/app.ts', change: 'untracked', staged: false, partiallyStaged: false }]);

        await Git.stageAll('demo');
        status = await Git.getStatus('demo');
        expect(status[0]).toMatchObject({ change: 'added', staged: true });

        const first = await Git.commit('demo', 'Initial commit');
        expect(first.files).toBe(1);
        expect(await Git.getStatus('demo')).toEqual([]);

        await Workspace.editTextFile('demo/src/app.ts', [{ oldText: 'console.log(a);', newText: 'console.log(a * 2);' }]);
        await Workspace.writeTextFile('demo/README.md', '# Demo\n');
        status = await Git.getStatus('demo');
        expect(status.map((file) => `${file.change}:${file.path}`)).toEqual(['untracked:README.md', 'modified:src/app.ts']);

        const diff = await Git.getFileDiff('demo', 'src/app.ts');
        expect(diff.additions).toBe(1);
        expect(diff.deletions).toBe(1);
        expect(diff.hunks[0].lines.find((line) => line.kind === 'add')?.text).toBe('console.log(a * 2);');

        await Git.stageFile('demo', 'src/app.ts');
        expect((await Git.getStatus('demo')).find((file) => file.path === 'src/app.ts')).toMatchObject({ staged: true });
        await Git.unstageFile('demo', 'src/app.ts');
        expect((await Git.getStatus('demo')).find((file) => file.path === 'src/app.ts')).toMatchObject({ staged: false });

        await Git.discardFile('demo', { path: 'src/app.ts', change: 'modified', staged: false, partiallyStaged: false });
        expect((await Workspace.readTextFile('demo/src/app.ts')).content).toBe('const a = 2;\nconsole.log(a);\n');

        await Git.commit('demo', 'Add readme', { stageEverything: true });
        const log = await Git.getLog('demo');
        expect(log.map((entry) => entry.message)).toEqual(['Add readme', 'Initial commit']);
        expect(log[0].author).toBe('OxCode User');

        await Git.checkoutBranch('demo', 'feature', { create: true });
        const branches = await Git.getBranches('demo');
        expect(branches.current).toBe('feature');
        expect(branches.local.sort()).toEqual(['feature', 'main']);
    });

    test('helpers', () => {
        expect(Git.repoNameFromUrl('https://github.com/crossberry-in/oxcode.git')).toBe('oxcode');
        expect(Git.parseGitHubRemote('https://github.com/crossberry-in/oxcode.git')).toEqual({ owner: 'crossberry-in', repo: 'oxcode' });
        expect(Git.parseGitHubRemote('git@github.com:crossberry-in/noxs')).toEqual({ owner: 'crossberry-in', repo: 'noxs' });
        expect(Git.parseGitHubRemote('https://gitlab.com/a/b')).toBeNull();
    });
});
