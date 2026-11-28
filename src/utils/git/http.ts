/**
 * isomorphic-git HTTP client over XMLHttpRequest. React Native's fetch has no streaming body and
 * goes through Blob for binary data; XHR with `responseType = 'arraybuffer'` hands the packfile
 * over directly and accepts an ArrayBuffer request body.
 */

type GitHttpRequest = {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: AsyncIterableIterator<Uint8Array> | Uint8Array[];
    signal?: AbortSignal;
    onProgress?: (progress: { loaded: number; total: number }) => void;
};

type GitHttpResponse = {
    url: string;
    method: string;
    statusCode: number;
    statusMessage: string;
    headers: Record<string, string>;
    body: Uint8Array[];
};

async function collect(body: GitHttpRequest['body']): Promise<Uint8Array | undefined> {
    if (!body) return undefined;
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
        chunks.push(chunk);
        size += chunk.byteLength;
    }
    const result = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return result;
}

function parseHeaders(raw: string): Record<string, string> {
    const headers: Record<string, string> = {};
    raw.trim().split(/[\r\n]+/).forEach((line) => {
        const index = line.indexOf(':');
        if (index > 0) headers[line.slice(0, index).trim().toLowerCase()] = line.slice(index + 1).trim();
    });
    return headers;
}

export async function request({ url, method = 'GET', headers = {}, body, signal }: GitHttpRequest): Promise<GitHttpResponse> {
    const payload = await collect(body);
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url, true);
        xhr.responseType = 'arraybuffer';
        Object.entries(headers).forEach(([key, value]) => xhr.setRequestHeader(key, value));
        const onAbort = () => xhr.abort();
        signal?.addEventListener('abort', onAbort, { once: true } as any);
        xhr.onload = () => {
            signal?.removeEventListener('abort', onAbort);
            const buffer = xhr.response as ArrayBuffer | null;
            resolve({
                url: (xhr as any).responseURL || url,
                method,
                statusCode: xhr.status,
                statusMessage: xhr.statusText || String(xhr.status),
                headers: parseHeaders(xhr.getAllResponseHeaders() || ''),
                body: buffer ? [new Uint8Array(buffer)] : [],
            });
        };
        xhr.onerror = () => {
            signal?.removeEventListener('abort', onAbort);
            reject(new Error(`Network request to ${new URL(url).host} failed`));
        };
        xhr.onabort = () => reject(new Error('Request aborted'));
        xhr.ontimeout = () => reject(new Error('Request timed out'));
        xhr.send(payload ? payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) : null);
    });
}

export const gitHttp = { request };
export default gitHttp;
