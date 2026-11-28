import { deleteFile, editFile, listFiles, readFile, searchWorkspace, writeFile } from './files';
import { runShellCommand } from './shell';
import { gitClone, gitCommit, gitDiff, gitLog, gitPush, gitRepos, gitStatus } from './git';

/** Coding workspace tools (files + shell) - see ./shared.ts */
export const workspaceTools = {
    listFiles,
    readFile,
    searchWorkspace,
    writeFile,
    editFile,
    deleteFile,
    runShellCommand,
};

/** Git tools for repositories inside the workspace */
export const gitTools = {
    gitRepos,
    gitStatus,
    gitDiff,
    gitLog,
    gitCommit,
    gitClone,
    gitPush,
};
