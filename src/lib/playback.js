/**
 * 根据服务器下发的“锚点状态”推算当前应该播放到的位置。
 * state.position 是 anchorServerTime 时刻的位置；播放中则按服务器时间向前推进。
 */
export function expectedPosition(state, serverNow) {
    if (!state || !state.video) return 0;

    const base = Number.isFinite(state.position) ? Math.max(0, state.position) : 0;
    let position = base;
    if (state.isPlaying) {
        position += Math.max(0, serverNow - state.anchorServerTime) / 1000;
    }
    if (Number.isFinite(state.duration) && state.duration > 0) {
        position = Math.min(position, state.duration);
    }
    return Math.max(0, position);
}

export function formatTime(seconds) {
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const total = Math.floor(safe);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hours > 0) {
        return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function normalizeRoomCode(input) {
    return String(input || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 6);
}

export function isValidRoomCode(code) {
    return /^[A-Z0-9]{6}$/.test(code);
}
