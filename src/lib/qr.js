import { isValidRoomCode, normalizeRoomCode } from './playback.js';

/**
 * 从二维码内容中解析本系统的房间号。
 * 支持主控二维码里的完整 URL（.../join/ABCDEF）、任意包含 /join/ABCDEF 的链接，以及直接写 6 位连接码。
 */
export function extractRoomCodeFromQrData(rawValue) {
    const text = String(rawValue ?? '').trim();
    if (!text) return null;

    if (/^[A-Za-z0-9]{6}$/.test(text)) {
        const normalized = normalizeRoomCode(text);
        return isValidRoomCode(normalized) ? normalized : null;
    }

    let candidate = null;
    try {
        const url = new URL(text);
        const segments = url.pathname.split('/').filter(Boolean);
        const joinIndex = segments.findIndex((segment) => segment.toLowerCase() === 'join');
        if (joinIndex >= 0 && joinIndex + 1 < segments.length) {
            candidate = segments[joinIndex + 1];
        }
    } catch {
        // 不是完整 URL 时继续用正则匹配。
    }

    if (!candidate) {
        const match = text.match(/\/join\/([A-Za-z0-9]{6})(?:[/?#]|$)/i);
        candidate = match?.[1] || null;
    }
    if (!candidate || !/^[A-Za-z0-9]{6}$/.test(candidate)) return null;

    const normalized = normalizeRoomCode(candidate);
    return isValidRoomCode(normalized) ? normalized : null;
}
