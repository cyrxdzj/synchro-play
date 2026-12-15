const ROOM_STORAGE_KEY = 'synchro-play.roomId';

/**
 * 主控端把当前房间号保存在当前标签页的 sessionStorage 中：
 * 刷新页面或短暂断线后可以回到同一个房间，不会让从控掉线。
 */
export function loadStoredRoomId() {
    try {
        return window.sessionStorage.getItem(ROOM_STORAGE_KEY);
    } catch {
        return null;
    }
}

export function storeRoomId(roomId) {
    try {
        window.sessionStorage.setItem(ROOM_STORAGE_KEY, roomId);
    } catch {
        // 浏览器禁用存储时忽略即可，房间仍可正常使用。
    }
}

export function clearStoredRoomId() {
    try {
        window.sessionStorage.removeItem(ROOM_STORAGE_KEY);
    } catch {
        // 忽略。
    }
}
