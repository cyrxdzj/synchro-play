import { useCallback, useEffect, useRef, useState } from 'react';

const PING_INTERVAL_MS = 3000;

const FATAL_CLOSE_CODES = new Map([
    [4001, { code: 'MASTER_REPLACED', message: '该房间已在另一个主控页面打开' }],
    [4003, { code: 'ROOM_CLOSED', message: '房间已经结束' }],
    [4404, { code: 'ROOM_NOT_FOUND', message: '房间不存在或已经结束' }],
]);

function websocketUrl() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}/ws`;
}

function emptyPresence() {
    return { masterOnline: false, slaveCount: 0 };
}

/**
 * 管理与中心服务器之间的 WebSocket：
 * - 自动握手（hello / hello-ok）与断线重连
 * - 通过 ping/pong 估算本机与服务器的时钟差，供播放位置外推使用
 * - 接收权威的房间状态并分发给页面
 */
export function useRoomSocket({ roomId, role }) {
    const normalizedRoomId = roomId ? String(roomId).trim().toUpperCase() : null;

    const [state, setState] = useState(null);
    const [presence, setPresence] = useState(emptyPresence);
    const [status, setStatus] = useState(normalizedRoomId ? 'connecting' : 'idle');
    const [fatalError, setFatalError] = useState(null);
    const [notice, setNotice] = useState(null);
    const [joinUrl, setJoinUrl] = useState(null);
    const [libraryVersion, setLibraryVersion] = useState(0);
    const [attempt, setAttempt] = useState(0);

    const socketRef = useRef(null);
    const offsetRef = useRef(0);
    const clockSyncedRef = useRef(false);

    useEffect(() => {
        if (!normalizedRoomId) {
            setState(null);
            setPresence(emptyPresence());
            setStatus('idle');
            setFatalError(null);
            setJoinUrl(null);
            return undefined;
        }

        let disposed = false;
        let fatal = false;
        let reconnectTimer = null;
        let pingTimer = null;
        let retryCount = 0;
        let ws = null;

        setState(null);
        setPresence(emptyPresence());
        setFatalError(null);
        setJoinUrl(null);
        setStatus('connecting');

        const clearTimers = () => {
            if (reconnectTimer) {
                window.clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
            if (pingTimer) {
                window.clearInterval(pingTimer);
                pingTimer = null;
            }
        };

        const markFatal = (code, message) => {
            fatal = true;
            setFatalError({ code, message });
            setStatus('error');
        };

        const stopPinging = () => {
            if (pingTimer) {
                window.clearInterval(pingTimer);
                pingTimer = null;
            }
        };

        const startPinging = () => {
            stopPinging();
            const sendPing = () => {
                if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'ping', t0: Date.now() }));
                }
            };
            sendPing();
            pingTimer = window.setInterval(sendPing, PING_INTERVAL_MS);
        };

        const scheduleReconnect = () => {
            if (disposed || fatal) return;
            retryCount += 1;
            const delay = Math.min(800 * 2 ** Math.min(retryCount - 1, 3), 6000);
            setStatus('reconnecting');
            reconnectTimer = window.setTimeout(() => {
                reconnectTimer = null;
                connect();
            }, delay);
        };

        const handleMessage = (raw) => {
            let message;
            try {
                message = JSON.parse(raw);
            } catch {
                return;
            }
            if (!message || typeof message.type !== 'string') return;

            switch (message.type) {
                case 'hello-ok': {
                    retryCount = 0;
                    offsetRef.current = Number(message.serverTime) - Date.now();
                    clockSyncedRef.current = false;
                    setState(message.state || null);
                    setPresence(message.presence || emptyPresence());
                    if (message.joinUrl) setJoinUrl(message.joinUrl);
                    setFatalError(null);
                    setStatus('open');
                    startPinging();
                    break;
                }
                case 'state': {
                    setState(message.state || null);
                    break;
                }
                case 'presence': {
                    setPresence(message.presence || emptyPresence());
                    break;
                }
                case 'library': {
                    setLibraryVersion((version) => version + 1);
                    break;
                }
                case 'pong': {
                    const t0 = Number(message.t0);
                    const serverTime = Number(message.serverTime);
                    if (!Number.isFinite(t0) || !Number.isFinite(serverTime)) return;
                    const receivedAt = Date.now();
                    const sample = serverTime - (t0 + receivedAt) / 2;
                    if (!clockSyncedRef.current || Math.abs(sample - offsetRef.current) > 1500) {
                        offsetRef.current = sample;
                        clockSyncedRef.current = true;
                    } else {
                        offsetRef.current = offsetRef.current * 0.7 + sample * 0.3;
                    }
                    break;
                }
                case 'room-closed': {
                    const messageText =
                        message.reason === 'master-ended'
                            ? '主控已结束房间'
                            : message.reason === 'master-timeout'
                              ? '主控长时间离线，房间已关闭'
                              : '房间已关闭';
                    markFatal('ROOM_CLOSED', messageText);
                    break;
                }
                case 'error': {
                    if (
                        message.fatal ||
                        message.code === 'ROOM_NOT_FOUND' ||
                        message.code === 'MASTER_REPLACED' ||
                        message.code === 'ROOM_CLOSED'
                    ) {
                        markFatal(message.code || 'FATAL_ERROR', message.message || '连接已终止');
                    } else {
                        setNotice({
                            code: message.code || 'ERROR',
                            message: message.message || '操作失败',
                            id: `${Date.now()}-${Math.random()}`,
                        });
                    }
                    break;
                }
                default:
                    break;
            }
        };

        const connect = () => {
            if (disposed) return;
            clearTimers();
            setStatus(retryCount > 0 ? 'reconnecting' : 'connecting');

            try {
                ws = new WebSocket(websocketUrl());
            } catch {
                ws = null;
                scheduleReconnect();
                return;
            }
            socketRef.current = ws;

            ws.onopen = () => {
                if (disposed || socketRef.current !== ws) return;
                ws.send(JSON.stringify({ type: 'hello', role, roomId: normalizedRoomId }));
            };

            ws.onmessage = (event) => {
                if (disposed || socketRef.current !== ws) return;
                handleMessage(event.data);
            };

            ws.onerror = () => {
                // 浏览器随后会触发 close，由 onclose 统一处理重连。
            };

            ws.onclose = (event) => {
                if (disposed || socketRef.current !== ws) return;
                socketRef.current = null;
                stopPinging();

                if (fatal) {
                    setStatus('error');
                    return;
                }
                const fatalByCode = FATAL_CLOSE_CODES.get(event.code);
                if (fatalByCode) {
                    markFatal(fatalByCode.code, fatalByCode.message);
                    return;
                }
                scheduleReconnect();
            };
        };

        connect();

        return () => {
            disposed = true;
            clearTimers();
            const current = socketRef.current;
            socketRef.current = null;
            if (current) {
                current.onopen = null;
                current.onmessage = null;
                current.onerror = null;
                current.onclose = null;
                try {
                    current.close(1000, 'leave');
                } catch {
                    // 忽略关闭失败。
                }
            }
        };
    }, [normalizedRoomId, role, attempt]);

    const send = useCallback((message) => {
        const socket = socketRef.current;
        if (!socket || socket.readyState !== WebSocket.OPEN) return false;
        try {
            socket.send(JSON.stringify(message));
            return true;
        } catch {
            return false;
        }
    }, []);

    const sendControl = useCallback(
        (payload) => {
            return send({ type: 'control', ...payload });
        },
        [send],
    );

    const getServerNow = useCallback(() => Date.now() + offsetRef.current, []);

    const reconnect = useCallback(() => {
        setAttempt((value) => value + 1);
    }, []);

    return {
        state,
        presence,
        status,
        fatalError,
        notice,
        joinUrl,
        libraryVersion,
        sendMessage: send,
        sendControl,
        getServerNow,
        reconnect,
    };
}
