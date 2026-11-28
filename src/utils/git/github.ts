import { getGitToken } from './index';

/**
 * Minimal GitHub REST client for the Actions screen: workflow runs, jobs + steps, re-run,
 * cancel and manual dispatch. Uses the same personal access token as git push (needs the
 * `repo` + `workflow` scopes, or fine-grained "Actions: read and write").
 */

const API = 'https://api.github.com';

export type WorkflowRun = {
    id: number;
    name: string;
    displayTitle: string;
    runNumber: number;
    event: string;
    status: 'queued' | 'in_progress' | 'completed' | 'waiting' | 'requested' | 'pending' | string;
    conclusion: 'success' | 'failure' | 'cancelled' | 'skipped' | 'timed_out' | 'action_required' | 'neutral' | null | string;
    branch: string;
    sha: string;
    actor: string | null;
    htmlUrl: string;
    createdAt: number;
    updatedAt: number;
    workflowId: number;
};

export type WorkflowJob = {
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    startedAt: number | null;
    completedAt: number | null;
    htmlUrl: string;
    steps: { number: number; name: string; status: string; conclusion: string | null }[];
};

export type Workflow = {
    id: number;
    name: string;
    path: string;
    state: string;
    /** Whether the file declares `workflow_dispatch` - unknown until fetched, so null */
    htmlUrl: string;
};

export type WorkflowArtifact = { id: number; name: string; sizeInBytes: number; expired: boolean; createdAt: number };

export class GitHubApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await getGitToken();
    const response = await fetch(`${API}${path}`, {
        ...init,
        headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            ...(init.headers as Record<string, string> | undefined),
        },
    });
    if (response.status === 204 || response.status === 202) return undefined as T;
    const text = await response.text();
    let body: any = null;
    try {
        body = text ? JSON.parse(text) : null;
    } catch {
        body = null;
    }
    if (!response.ok) {
        const message = body?.message || `GitHub returned ${response.status}`;
        if (response.status === 401) throw new GitHubApiError(401, 'GitHub rejected the token. Update it in Git settings.');
        if (response.status === 404) throw new GitHubApiError(404, token ? 'Repository not found, or the token cannot access it.' : 'Repository not found. Private repositories need a token in Git settings.');
        if (response.status === 403 && /rate limit/i.test(message)) throw new GitHubApiError(403, 'GitHub rate limit reached. Add a token in Git settings for a higher limit.');
        throw new GitHubApiError(response.status, message);
    }
    return body as T;
}

const time = (value: string | null | undefined) => (value ? new Date(value).getTime() : 0);

function mapRun(run: any): WorkflowRun {
    return {
        id: run.id,
        name: run.name ?? 'Workflow',
        displayTitle: run.display_title ?? run.head_commit?.message?.split('\n')[0] ?? '',
        runNumber: run.run_number,
        event: run.event,
        status: run.status,
        conclusion: run.conclusion,
        branch: run.head_branch ?? '',
        sha: String(run.head_sha ?? '').slice(0, 7),
        actor: run.actor?.login ?? null,
        htmlUrl: run.html_url,
        createdAt: time(run.created_at),
        updatedAt: time(run.updated_at),
        workflowId: run.workflow_id,
    };
}

export async function listWorkflowRuns(owner: string, repo: string, { branch, perPage = 25 }: { branch?: string; perPage?: number } = {}): Promise<WorkflowRun[]> {
    const params = new URLSearchParams({ per_page: String(perPage) });
    if (branch) params.set('branch', branch);
    const body = await api<{ workflow_runs: any[] }>(`/repos/${owner}/${repo}/actions/runs?${params.toString()}`);
    return (body?.workflow_runs ?? []).map(mapRun);
}

export async function getWorkflowRun(owner: string, repo: string, runId: number): Promise<WorkflowRun> {
    return mapRun(await api<any>(`/repos/${owner}/${repo}/actions/runs/${runId}`));
}

export async function listRunJobs(owner: string, repo: string, runId: number): Promise<WorkflowJob[]> {
    const body = await api<{ jobs: any[] }>(`/repos/${owner}/${repo}/actions/runs/${runId}/jobs?per_page=50`);
    return (body?.jobs ?? []).map((job) => ({
        id: job.id,
        name: job.name,
        status: job.status,
        conclusion: job.conclusion,
        startedAt: job.started_at ? time(job.started_at) : null,
        completedAt: job.completed_at ? time(job.completed_at) : null,
        htmlUrl: job.html_url,
        steps: (job.steps ?? []).map((step: any) => ({ number: step.number, name: step.name, status: step.status, conclusion: step.conclusion })),
    }));
}

export async function listRunArtifacts(owner: string, repo: string, runId: number): Promise<WorkflowArtifact[]> {
    const body = await api<{ artifacts: any[] }>(`/repos/${owner}/${repo}/actions/runs/${runId}/artifacts`);
    return (body?.artifacts ?? []).map((artifact) => ({
        id: artifact.id,
        name: artifact.name,
        sizeInBytes: artifact.size_in_bytes,
        expired: !!artifact.expired,
        createdAt: time(artifact.created_at),
    }));
}

export async function listWorkflows(owner: string, repo: string): Promise<Workflow[]> {
    const body = await api<{ workflows: any[] }>(`/repos/${owner}/${repo}/actions/workflows?per_page=50`);
    return (body?.workflows ?? []).map((workflow) => ({ id: workflow.id, name: workflow.name, path: workflow.path, state: workflow.state, htmlUrl: workflow.html_url }));
}

export async function rerunWorkflowRun(owner: string, repo: string, runId: number, { failedOnly = false }: { failedOnly?: boolean } = {}): Promise<void> {
    await api(`/repos/${owner}/${repo}/actions/runs/${runId}/${failedOnly ? 'rerun-failed-jobs' : 'rerun'}`, { method: 'POST' });
}

export async function cancelWorkflowRun(owner: string, repo: string, runId: number): Promise<void> {
    await api(`/repos/${owner}/${repo}/actions/runs/${runId}/cancel`, { method: 'POST' });
}

/** Start a workflow that has a `workflow_dispatch` trigger */
export async function dispatchWorkflow(owner: string, repo: string, workflowId: number | string, ref: string, inputs: Record<string, string> = {}): Promise<void> {
    await api(`/repos/${owner}/${repo}/actions/workflows/${workflowId}/dispatches`, { method: 'POST', body: JSON.stringify({ ref, inputs }) });
}

export function runOutcome(run: Pick<WorkflowRun, 'status' | 'conclusion'>): 'success' | 'failure' | 'running' | 'queued' | 'cancelled' | 'skipped' {
    if (run.status !== 'completed') return run.status === 'in_progress' ? 'running' : 'queued';
    if (run.conclusion === 'success') return 'success';
    if (run.conclusion === 'cancelled') return 'cancelled';
    if (run.conclusion === 'skipped' || run.conclusion === 'neutral') return 'skipped';
    return 'failure';
}
