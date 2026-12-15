export class ApiError extends Error {
    constructor(message, { status = 0, code = 'NETWORK_ERROR' } = {}) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
        this.code = code;
    }
}

async function requestJson(url, options = {}) {
    let response;
    try {
        response = await fetch(url, {
            ...options,
            headers: {
                Accept: 'application/json',
                ...(options.body ? { 'Content-Type': 'application/json' } : {}),
                ...(options.headers || {}),
            },
        });
    } catch {
        throw new ApiError('无法连接中心服务器，请确认服务器正在运行', { status: 0, code: 'NETWORK_ERROR' });
    }

    const contentType = response.headers.get('content-type') || '';
    let payload = null;
    if (contentType.includes('application/json')) {
        try {
            payload = await response.json();
        } catch {
            payload = null;
        }
    }

    if (!response.ok) {
        throw new ApiError(payload?.message || `请求失败（${response.status}）`, {
            status: response.status,
            code: payload?.error || 'HTTP_ERROR',
        });
    }
    return payload;
}

export async function createRoom() {
    const data = await requestJson('/api/rooms', { method: 'POST' });
    return data.room;
}

export async function getRoom(code, host = null) {
    const query = host ? `?host=${encodeURIComponent(host)}` : '';
    const data = await requestJson(`/api/rooms/${encodeURIComponent(code)}${query}`);
    return data.room;
}

export async function fetchNetworkInfo() {
    return requestJson('/api/network');
}

export async function closeRoom(code) {
    return requestJson(`/api/rooms/${encodeURIComponent(code)}`, { method: 'DELETE' });
}

export async function fetchVideos() {
    const data = await requestJson('/api/videos');
    return Array.isArray(data?.videos) ? data.videos : [];
}

export async function deleteVideo(videoId) {
    return requestJson(`/api/videos/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
}

/**
 * 上传影片到中心服务器。用 XMLHttpRequest 是为了能获取上传进度。
 */
export function uploadVideo(file, onProgress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/videos');
        xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
        xhr.setRequestHeader('x-file-name', encodeURIComponent(file.name));

        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && typeof onProgress === 'function') {
                onProgress(Math.min(1, Math.max(0, event.loaded / event.total)));
            }
        };

        xhr.onload = () => {
            let payload = null;
            try {
                payload = JSON.parse(xhr.responseText);
            } catch {
                payload = null;
            }
            if (xhr.status >= 200 && xhr.status < 300 && payload?.video) {
                resolve(payload.video);
            } else {
                reject(
                    new ApiError(payload?.message || `上传失败（${xhr.status}）`, {
                        status: xhr.status,
                        code: payload?.error || 'UPLOAD_FAILED',
                    }),
                );
            }
        };
        xhr.onerror = () => {
            reject(new ApiError('上传过程中网络连接中断，请检查与中心服务器的连接', { code: 'NETWORK_ERROR' }));
        };
        xhr.onabort = () => {
            reject(new ApiError('上传已取消', { code: 'ABORTED' }));
        };

        xhr.send(file);
    });
}
