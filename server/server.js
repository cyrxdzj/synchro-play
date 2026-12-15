import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createServer } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const DEFAULT_PORT = 3011;
export const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.ogg', '.ogv', '.mov', '.m4v']);

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024 * 1024;
const MAX_WS_MESSAGE_BYTES = 16 * 1024;
const ROOM_IDLE_TTL_MS = 10 * 60 * 1000;
const MASTER_ABSENT_TTL_MS = 15 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 30 * 1000;

const VIRTUAL_INTERFACE_PATTERN =
    /(virtual|vethernet|vmware|vbox|virtualbox|hyper-v|wsl|docker|tailscale|zerotier|cfw|clash|mihomo|tap|tun|loopback|bluetooth|teredo|isatap|npcap)/i;

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function jsonError(res, status, code, message) {
    return res.status(status).json({ error: code, message });
}

function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function isFiniteNumber(value) {
    return typeof value === 'number' && Number.isFinite(value);
}

async function removeFileWithRetry(filePath, attempts = 8, delayMs = 120) {
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
            await fsp.unlink(filePath);
            return;
        } catch (error) {
            lastError = error;
            if (error?.code === 'ENOENT') throw error;
            if (!['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
    }
    throw lastError;
}

function sanitizeUploadName(rawName) {
    let name = String(rawName || '').replace(/\\/g, '/');
    name = path.posix.basename(name).trim();
    name = name
        .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
        .replace(/[. ]+$/g, '')
        .trim();

    if (!name) {
        return { error: '缺少文件名' };
    }

    const rawExt = path.extname(name);
    const ext = rawExt.toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) {
        return { error: '仅支持 MP4、WebM、OGG、MOV、M4V 格式的视频' };
    }

    let base = name.slice(0, name.length - rawExt.length).replace(/[. ]+$/g, '').replace(/^\.+/, '').trim();
    if (!base) base = 'video';
    base = Array.from(base).slice(0, 80).join('');

    return { base, ext };
}

function humanizeVideoName(fileName) {
    const ext = path.extname(fileName);
    let base = fileName.slice(0, fileName.length - ext.length);
    if (base.toLowerCase() === 'demo') return '演示视频（含音频）';
    base = base.replace(/_+/g, ' ').trim();
    return base || '未命名视频';
}

function isLoopbackHostname(hostname) {
    const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return normalized === 'localhost' || normalized === '::1' || normalized.startsWith('127.');
}

function rankLanCandidates(interfaces = os.networkInterfaces()) {
    const candidates = [];

    for (const [name, addresses] of Object.entries(interfaces)) {
        for (const address of addresses || []) {
            const family = address.family;
            if (family !== 'IPv4' && family !== 4) continue;
            if (address.internal) continue;
            if (address.address.startsWith('169.254.')) continue;

            let score = 0;
            if (address.address.startsWith('192.168.')) score += 40;
            else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address.address)) score += 35;
            else if (address.address.startsWith('10.')) score += 30;
            else score += 10;

            if (VIRTUAL_INTERFACE_PATTERN.test(name)) score -= 60;
            else score += 50;

            if (/wi-?fi|wlan|ethernet|以太网|无线/i.test(name)) score += 10;

            candidates.push({ address: address.address, score, name });
        }
    }

    candidates.sort((a, b) => b.score - a.score);
    return candidates;
}

/**
 * 列出本机所有可用的非回环 IPv4 地址，并按照适合局域网访问的程度排序。
 * 同时保留虚拟网卡（VPN、虚拟机等），方便用户在多网卡环境中手动选择。
 */
export function listLanAddresses(interfaces = os.networkInterfaces()) {
    const seen = new Set();
    return rankLanCandidates(interfaces)
        .filter((candidate) => {
            if (seen.has(candidate.address)) return false;
            seen.add(candidate.address);
            return true;
        })
        .map((candidate, index) => ({
            address: candidate.address,
            name: candidate.name,
            recommended: index === 0,
        }));
}

/**
 * 挑选一个最适合让局域网内其他设备访问的本机 IPv4 地址。
 * 虚拟网卡（VPN、虚拟机、WSL 等）会被降权，Wi-Fi / 有线网卡会被优先。
 */
export function preferredLanIp(interfaces = os.networkInterfaces()) {
    return rankLanCandidates(interfaces)[0]?.address || null;
}

// ---------------------------------------------------------------------------
// 房间状态
// ---------------------------------------------------------------------------

function createInitialRoomState(now) {
    return {
        video: null,
        isPlaying: false,
        position: 0,
        anchorServerTime: now,
        duration: null,
        revision: 0,
        updatedBy: null,
        updatedAt: now,
    };
}

function computeRoomPosition(room, atServerTime) {
    const state = room.state;
    const base = Math.max(0, isFiniteNumber(state.position) ? state.position : 0);
    let position = base;
    if (state.isPlaying) {
        position += Math.max(0, atServerTime - state.anchorServerTime) / 1000;
    }
    if (isFiniteNumber(state.duration) && state.duration > 0) {
        position = Math.min(position, state.duration);
    }
    return Math.max(0, position);
}

function snapshotRoomState(room) {
    return {
        ...room.state,
        video: room.state.video ? { ...room.state.video } : null,
    };
}

// ---------------------------------------------------------------------------
// 服务器工厂
// ---------------------------------------------------------------------------

export function createSynchroServer(options = {}) {
    const envPort = process.env.PORT !== undefined && process.env.PORT !== '' ? Number(process.env.PORT) : DEFAULT_PORT;
    const configuredPort = options.port ?? envPort;
    const host = options.host ?? process.env.HOST ?? '0.0.0.0';
    const mediaDir = path.resolve(options.mediaDir ?? process.env.MEDIA_DIR ?? path.join(PROJECT_ROOT, 'media'));
    const distDir = path.resolve(options.distDir ?? path.join(PROJECT_ROOT, 'dist'));
    const maxUploadBytes = options.maxUploadBytes ?? MAX_UPLOAD_BYTES;

    fs.mkdirSync(mediaDir, { recursive: true });
    const indexHtmlPath = path.join(distDir, 'index.html');

    /** @type {Map<string, any>} */
    const rooms = new Map();
    /** @type {Set<WebSocket>} */
    const sockets = new Set();
    let actualPort = Number.isFinite(configuredPort) ? configuredPort : DEFAULT_PORT;

    // ------------------------------------------------------------------
    // 影片库
    // ------------------------------------------------------------------

    function makeVideoRecord(name, stat) {
        return {
            id: name,
            title: humanizeVideoName(name),
            url: `/media/${encodeURIComponent(name)}`,
            size: stat.size,
            mtime: stat.mtimeMs,
        };
    }

    async function listVideos() {
        let entries;
        try {
            entries = await fsp.readdir(mediaDir, { withFileTypes: true });
        } catch (error) {
            if (error?.code === 'ENOENT') return [];
            throw error;
        }

        const videos = [];
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (entry.name.startsWith('.') || entry.name.includes('.uploading-')) continue;
            const ext = path.extname(entry.name).toLowerCase();
            if (!VIDEO_EXTENSIONS.has(ext)) continue;
            try {
                const stat = await fsp.stat(path.join(mediaDir, entry.name));
                videos.push(makeVideoRecord(entry.name, stat));
            } catch {
                // 文件可能在列目录与 stat 之间被移除，忽略即可。
            }
        }

        videos.sort((a, b) => {
            if (a.id === 'demo.mp4' && b.id !== 'demo.mp4') return -1;
            if (b.id === 'demo.mp4' && a.id !== 'demo.mp4') return 1;
            return b.mtime - a.mtime || a.title.localeCompare(b.title, 'zh-CN');
        });
        return videos;
    }

    async function pickUniqueVideoName(base, ext) {
        let candidate = `${base}${ext}`;
        let index = 2;
        for (;;) {
            try {
                await fsp.access(path.join(mediaDir, candidate));
                candidate = `${base} (${index})${ext}`;
                index += 1;
            } catch {
                return candidate;
            }
        }
    }

    // ------------------------------------------------------------------
    // 来源地址（用于二维码与邀请链接）
    // ------------------------------------------------------------------

    function requestProtocol(req) {
        const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
        return forwardedProto === 'https' ? 'https' : 'http';
    }

    function requestPort(req) {
        const hostHeader = req.headers.host || `localhost:${actualPort}`;
        const portMatch = hostHeader.match(/:(\d+)$/);
        return portMatch ? portMatch[1] : String(actualPort);
    }

    function requestOrigin(req) {
        const hostHeader = req.headers.host || `localhost:${actualPort}`;
        let hostname;
        try {
            hostname = new URL(`http://${hostHeader}`).hostname;
        } catch {
            hostname = 'localhost';
        }

        const protocol = requestProtocol(req);
        if (!isLoopbackHostname(hostname)) {
            return `${protocol}://${hostHeader}`;
        }

        const effectivePort = requestPort(req);
        const lanIp = preferredLanIp();
        if (lanIp) return `http://${lanIp}:${effectivePort}`;
        return `http://localhost:${effectivePort}`;
    }

    function hostOverrideFromQuery(req) {
        const rawHost = req.query?.host;
        if (rawHost === undefined || rawHost === null) return { host: null };
        const host = String(rawHost).trim();
        if (!host) return { host: null };
        if (!net.isIPv4(host)) {
            return { error: 'IP 地址格式不正确，请输入有效的 IPv4 地址' };
        }
        return { host };
    }

    function buildJoinUrl(req, roomId, hostOverride = null) {
        if (hostOverride) {
            return `${requestProtocol(req)}://${hostOverride}:${requestPort(req)}/join/${roomId}`;
        }
        return `${requestOrigin(req)}/join/${roomId}`;
    }

    function qrPathFor(roomId, hostOverride = null) {
        const query = hostOverride ? `?host=${encodeURIComponent(hostOverride)}` : '';
        return `/api/rooms/${roomId}/qr${query}`;
    }

    function publicRoomInfo(room, req, hostOverride = null) {
        return {
            id: room.id,
            joinUrl: buildJoinUrl(req, room.id, hostOverride),
            qrUrl: qrPathFor(room.id, hostOverride),
            createdAt: room.createdAt,
            masterOnline: Boolean(room.master),
            slaveCount: room.slaves.size,
            qrHost: hostOverride,
        };
    }

    function getRoom(rawCode) {
        return rooms.get(String(rawCode || '').trim().toUpperCase()) || null;
    }

    function generateRoomCode() {
        for (let attempt = 0; attempt < 1000; attempt += 1) {
            let code = '';
            for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
                code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
            }
            if (!rooms.has(code)) return code;
        }
        throw new Error('无法生成唯一的房间码');
    }

    function createRoom() {
        const now = Date.now();
        const room = {
            id: generateRoomCode(),
            createdAt: now,
            lastActivity: now,
            masterOfflineAt: null,
            master: null,
            slaves: new Set(),
            state: createInitialRoomState(now),
        };
        rooms.set(room.id, room);
        return room;
    }

    // ------------------------------------------------------------------
    // WebSocket 广播
    // ------------------------------------------------------------------

    function sendJson(ws, payload) {
        if (!ws || ws.readyState !== WebSocket.OPEN) return false;
        try {
            ws.send(JSON.stringify(payload));
            return true;
        } catch {
            return false;
        }
    }

    function sendError(ws, code, message, fatal = false) {
        sendJson(ws, { type: 'error', code, message, fatal });
    }

    function broadcastRoom(room, payload) {
        if (room.master) sendJson(room.master, payload);
        for (const slave of room.slaves) sendJson(slave, payload);
    }

    function presenceOf(room) {
        return {
            masterOnline: Boolean(room.master),
            slaveCount: room.slaves.size,
        };
    }

    function broadcastPresence(room) {
        broadcastRoom(room, { type: 'presence', presence: presenceOf(room) });
    }

    function broadcastState(room) {
        broadcastRoom(room, {
            type: 'state',
            state: snapshotRoomState(room),
            serverTime: Date.now(),
        });
    }

    async function broadcastLibrary() {
        const videos = await listVideos();
        const payload = { type: 'library', videos };
        for (const ws of sockets) {
            if (ws.meta) sendJson(ws, payload);
        }
    }

    function clearVideoFromRooms(videoId) {
        const now = Date.now();
        for (const room of rooms.values()) {
            if (room.state.video?.id !== videoId) continue;
            room.state.video = null;
            room.state.isPlaying = false;
            room.state.position = 0;
            room.state.anchorServerTime = now;
            room.state.duration = null;
            room.state.updatedBy = 'master';
            room.state.updatedAt = now;
            room.state.revision += 1;
            room.lastActivity = now;
            broadcastState(room);
        }
    }

    function closeRoom(room, reason) {
        if (!rooms.has(room.id)) return;
        rooms.delete(room.id);

        const participants = [];
        if (room.master) participants.push(room.master);
        for (const slave of room.slaves) participants.push(slave);
        room.master = null;
        room.slaves.clear();

        for (const ws of participants) {
            ws.meta = null;
            sendJson(ws, { type: 'room-closed', reason });
            try {
                ws.close(4003, reason);
            } catch {
                // 套接字可能已经断开。
            }
        }
    }

    // ------------------------------------------------------------------
    // 同步控制逻辑
    // ------------------------------------------------------------------

    function commitState(room, actorRole, atTime) {
        room.state.updatedBy = actorRole;
        room.state.updatedAt = atTime;
        room.state.revision += 1;
        room.lastActivity = atTime;
        broadcastState(room);
    }

    async function handleControl(ws, room, meta, message) {
        const action = message.action;
        const state = room.state;
        const now = Date.now();

        if (action === 'select-video') {
            if (meta.role !== 'master' || room.master !== ws) {
                sendError(ws, 'NOT_MASTER', '只有主控可以选择视频');
                return;
            }
            const videoId = typeof message.videoId === 'string' ? message.videoId : '';
            const video = (await listVideos()).find((item) => item.id === videoId);
            if (!video) {
                sendError(ws, 'VIDEO_NOT_FOUND', '视频不存在或已经被移除');
                return;
            }

            state.video = { ...video };
            state.isPlaying = false;
            state.position = 0;
            state.anchorServerTime = now;
            state.duration = null;
            commitState(room, 'master', now);
            return;
        }

        if (!state.video) {
            // 还没有影片时，播放/暂停/拖动都没有意义。
            return;
        }

        switch (action) {
            case 'play': {
                if (state.isPlaying) return;
                let startPosition = state.position;
                if (isFiniteNumber(state.duration) && state.duration > 0 && startPosition >= state.duration - 0.05) {
                    startPosition = 0;
                }
                state.position = Math.max(0, startPosition);
                state.isPlaying = true;
                state.anchorServerTime = now;
                commitState(room, meta.role, now);
                return;
            }
            case 'pause': {
                if (!state.isPlaying) return;
                state.position = computeRoomPosition(room, now);
                state.isPlaying = false;
                state.anchorServerTime = now;
                commitState(room, meta.role, now);
                return;
            }
            case 'seek': {
                if (!isFiniteNumber(message.position)) return;
                let position = Math.max(0, message.position);
                if (isFiniteNumber(state.duration) && state.duration > 0) {
                    position = Math.min(position, state.duration);
                }
                state.position = position;
                state.anchorServerTime = now;
                commitState(room, meta.role, now);
                return;
            }
            case 'ended': {
                if (!state.isPlaying) return;
                if (typeof message.videoId === 'string' && message.videoId !== state.video.id) return;
                state.position = isFiniteNumber(state.duration) && state.duration > 0
                    ? state.duration
                    : computeRoomPosition(room, now);
                state.isPlaying = false;
                state.anchorServerTime = now;
                commitState(room, meta.role, now);
                return;
            }
            case 'report-duration': {
                if (typeof message.videoId !== 'string' || message.videoId !== state.video.id) return;
                if (!isFiniteNumber(message.duration) || message.duration <= 0) return;
                if (!isFiniteNumber(state.duration) || Math.abs(state.duration - message.duration) > 0.01) {
                    state.duration = message.duration;
                    if (state.isPlaying && state.position > state.duration) {
                        state.position = state.duration;
                    }
                }
                return;
            }
            default:
                sendError(ws, 'UNKNOWN_ACTION', '不支持的控制操作');
        }
    }

    // ------------------------------------------------------------------
    // WebSocket 服务
    // ------------------------------------------------------------------

    const httpServer = createServer();
    const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 64 * 1024 });

    function handleSocketClose(ws) {
        const meta = ws.meta;
        ws.meta = null;
        if (!meta) return;

        const room = rooms.get(meta.roomId);
        if (!room) return;
        const now = Date.now();

        if (meta.role === 'master') {
            if (room.master === ws) {
                room.master = null;
                room.masterOfflineAt = now;
                room.lastActivity = now;
                broadcastPresence(room);
            }
        } else if (room.slaves.delete(ws)) {
            room.lastActivity = now;
            broadcastPresence(room);
        }
    }

    async function handleWsMessage(ws, rawMessage, req) {
        let message;
        try {
            message = JSON.parse(rawMessage.toString('utf8'));
        } catch {
            sendError(ws, 'BAD_JSON', '消息不是合法的 JSON');
            return;
        }
        if (!isPlainObject(message) || typeof message.type !== 'string') {
            sendError(ws, 'BAD_MESSAGE', '消息格式不正确');
            return;
        }

        if (message.type === 'ping') {
            sendJson(ws, { type: 'pong', t0: message.t0, serverTime: Date.now() });
            return;
        }

        if (!ws.meta) {
            if (message.type !== 'hello') {
                sendError(ws, 'HELLO_REQUIRED', '请先发送 hello 消息', true);
                ws.close(4400, 'hello required');
                return;
            }

            const role = message.role === 'master' || message.role === 'slave' ? message.role : null;
            if (!role) {
                sendError(ws, 'BAD_ROLE', '身份必须是 master 或 slave', true);
                ws.close(4400, 'bad role');
                return;
            }

            const room = getRoom(message.roomId);
            if (!room) {
                sendError(ws, 'ROOM_NOT_FOUND', '房间不存在或已经结束', true);
                ws.close(4404, 'room not found');
                return;
            }

            const now = Date.now();
            ws.meta = { role, roomId: room.id };

            if (role === 'master') {
                const previousMaster = room.master;
                if (previousMaster && previousMaster !== ws) {
                    previousMaster.meta = null;
                    sendJson(previousMaster, {
                        type: 'error',
                        code: 'MASTER_REPLACED',
                        message: '该房间已在另一个主控页面打开，本页面不再控制房间',
                        fatal: true,
                    });
                    try {
                        previousMaster.close(4001, 'master replaced');
                    } catch {
                        // 忽略已断开的旧连接。
                    }
                }
                room.master = ws;
                room.masterOfflineAt = null;
            } else {
                room.slaves.add(ws);
            }
            room.lastActivity = now;

            sendJson(ws, {
                type: 'hello-ok',
                role,
                roomId: room.id,
                state: snapshotRoomState(room),
                serverTime: now,
                presence: presenceOf(room),
                joinUrl: buildJoinUrl(req, room.id),
            });
            broadcastPresence(room);
            return;
        }

        const meta = ws.meta;
        const room = rooms.get(meta.roomId);
        if (!room) {
            sendError(ws, 'ROOM_CLOSED', '房间已经结束', true);
            ws.close(4003, 'room closed');
            return;
        }

        if (message.type === 'hello') {
            sendError(ws, 'ALREADY_JOINED', '已经加入房间，无需重复发送 hello');
            return;
        }

        if (message.type === 'control') {
            await handleControl(ws, room, meta, message);
            return;
        }

        if (message.type === 'close-room') {
            if (meta.role !== 'master' || room.master !== ws) {
                sendError(ws, 'NOT_MASTER', '只有主控可以结束房间');
                return;
            }
            closeRoom(room, 'master-ended');
            return;
        }

        if (message.type === 'leave') {
            try {
                ws.close(1000, 'leave');
            } catch {
                // 忽略。
            }
            return;
        }

        sendError(ws, 'UNKNOWN_MESSAGE', '未知的消息类型');
    }

    wss.on('connection', (ws, req) => {
        ws.meta = null;
        ws.isAlive = true;
        sockets.add(ws);

        ws.on('pong', () => {
            ws.isAlive = true;
        });
        ws.on('message', (data) => {
            if (data.length > MAX_WS_MESSAGE_BYTES) {
                sendError(ws, 'MESSAGE_TOO_LARGE', '消息过大');
                return;
            }
            handleWsMessage(ws, data, req).catch((error) => {
                console.error('[ws] 处理消息失败:', error);
                sendError(ws, 'INTERNAL_ERROR', '服务器处理消息失败');
            });
        });
        ws.on('close', () => {
            sockets.delete(ws);
            handleSocketClose(ws);
        });
        ws.on('error', () => {
            // 错误之后 ws 会触发 close，统一在 close 中清理。
        });
    });

    const heartbeatTimer = setInterval(() => {
        for (const ws of wss.clients) {
            if (ws.isAlive === false) {
                try {
                    ws.terminate();
                } catch {
                    // 忽略。
                }
                continue;
            }
            ws.isAlive = false;
            try {
                ws.ping();
            } catch {
                // 忽略。
            }
        }
    }, HEARTBEAT_INTERVAL_MS);

    const sweepTimer = setInterval(() => {
        const now = Date.now();
        for (const room of [...rooms.values()]) {
            const hasConnections = Boolean(room.master) || room.slaves.size > 0;

            if (!room.master && room.slaves.size > 0 && room.masterOfflineAt && now - room.masterOfflineAt > MASTER_ABSENT_TTL_MS) {
                closeRoom(room, 'master-timeout');
                continue;
            }
            if (!hasConnections && now - room.lastActivity > ROOM_IDLE_TTL_MS) {
                rooms.delete(room.id);
            }
        }
    }, 30 * 1000);

    // ------------------------------------------------------------------
    // Express 应用
    // ------------------------------------------------------------------

    const app = express();
    app.disable('x-powered-by');

    app.use((req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'same-origin');
        next();
    });

    app.use('/api', (req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });

    // 原始二进制流上传，避免引入额外的 multipart 依赖，也方便显示上传进度。
    app.post('/api/videos', (req, res) => {
        let rawName = req.get('x-file-name') || '';
        try {
            rawName = decodeURIComponent(rawName);
        } catch {
            // 保留原始字符串，交给下面的校验处理。
        }

        const sanitized = sanitizeUploadName(rawName);
        if (sanitized.error) {
            req.resume();
            jsonError(res, 400, 'BAD_FILE_NAME', sanitized.error);
            return;
        }

        const temporaryName = `.uploading-${Date.now()}-${crypto.randomUUID()}`;
        const temporaryPath = path.join(mediaDir, temporaryName);
        const output = fs.createWriteStream(temporaryPath);

        let size = 0;
        let completed = false;
        let overflow = false;

        const removeTemporary = () => fsp.rm(temporaryPath, { force: true }).catch(() => {});

        const failUpload = (status, code, message) => {
            if (completed) return;
            completed = true;
            try {
                req.unpipe(output);
            } catch {
                // 忽略。
            }
            output.destroy();
            req.resume();
            removeTemporary().finally(() => {
                if (!res.headersSent) jsonError(res, status, code, message);
            });
        };

        req.on('data', (chunk) => {
            if (completed) return;
            size += chunk.length;
            if (size > maxUploadBytes) {
                overflow = true;
                failUpload(413, 'FILE_TOO_LARGE', '视频文件过大，超出了服务器允许的上限');
            }
        });

        req.on('aborted', () => {
            if (completed) return;
            completed = true;
            output.destroy();
            removeTemporary();
        });

        req.on('error', () => {
            if (completed) return;
            completed = true;
            output.destroy();
            removeTemporary();
        });

        output.on('error', () => {
            if (completed) return;
            completed = true;
            removeTemporary();
            if (!res.headersSent) jsonError(res, 500, 'UPLOAD_FAILED', '保存视频失败，请重试');
        });

        output.on('finish', async () => {
            if (completed) return;
            completed = true;

            if (overflow) {
                await removeTemporary();
                return;
            }
            if (size === 0) {
                await removeTemporary();
                if (!res.headersSent) jsonError(res, 400, 'EMPTY_FILE', '上传的文件为空');
                return;
            }

            try {
                const finalName = await pickUniqueVideoName(sanitized.base, sanitized.ext);
                await fsp.rename(temporaryPath, path.join(mediaDir, finalName));
                const stat = await fsp.stat(path.join(mediaDir, finalName));
                const video = makeVideoRecord(finalName, stat);
                res.status(201).json({ video });
                broadcastLibrary().catch(() => {});
            } catch (error) {
                console.error('[upload] 保存视频失败:', error);
                await removeTemporary();
                if (!res.headersSent) jsonError(res, 500, 'UPLOAD_FAILED', '保存视频失败，请重试');
            }
        });

        req.pipe(output);
    });

    app.use(express.json({ limit: '64kb' }));

    app.get('/api/health', (req, res) => {
        res.json({
            ok: true,
            name: 'synchro-play',
            port: actualPort,
            rooms: rooms.size,
            time: Date.now(),
        });
    });

    app.get('/api/videos', async (req, res, next) => {
        try {
            const videos = await listVideos();
            res.json({ videos });
        } catch (error) {
            next(error);
        }
    });

    app.delete('/api/videos/:id', async (req, res, next) => {
        const rawId = String(req.params.id || '');
        const fileName = path.basename(rawId);
        const extension = path.extname(fileName).toLowerCase();
        if (
            !fileName ||
            fileName !== rawId ||
            fileName.startsWith('.') ||
            !VIDEO_EXTENSIONS.has(extension)
        ) {
            jsonError(res, 404, 'VIDEO_NOT_FOUND', '视频不存在或已经被移除');
            return;
        }

        const filePath = path.join(mediaDir, fileName);
        try {
            const stat = await fsp.stat(filePath);
            if (!stat.isFile()) {
                jsonError(res, 404, 'VIDEO_NOT_FOUND', '视频不存在或已经被移除');
                return;
            }
        } catch {
            jsonError(res, 404, 'VIDEO_NOT_FOUND', '视频不存在或已经被移除');
            return;
        }

        try {
            await removeFileWithRetry(filePath);
        } catch (error) {
            if (error?.code === 'ENOENT') {
                jsonError(res, 404, 'VIDEO_NOT_FOUND', '视频不存在或已经被移除');
                return;
            }
            if (['EBUSY', 'EPERM', 'EACCES'].includes(error?.code)) {
                jsonError(res, 409, 'VIDEO_IN_USE', '影片正在被使用，请先暂停播放或切换到其他影片后再删除');
                return;
            }
            next(error);
            return;
        }

        // 正在使用该影片的房间会被清空当前影片，随后广播新的影片库。
        clearVideoFromRooms(fileName);
        res.json({ ok: true, id: fileName });
        broadcastLibrary().catch(() => {});
    });

    app.get('/api/network', (req, res) => {
        const addresses = listLanAddresses();
        res.json({
            port: actualPort,
            primary: addresses[0]?.address || null,
            addresses,
        });
    });

    app.post('/api/rooms', (req, res) => {
        const room = createRoom();
        res.status(201).json({ room: publicRoomInfo(room, req) });
    });

    app.get('/api/rooms/:code', (req, res) => {
        const room = getRoom(req.params.code);
        if (!room) {
            jsonError(res, 404, 'ROOM_NOT_FOUND', '房间不存在或已经结束');
            return;
        }
        const hostOverride = hostOverrideFromQuery(req);
        if (hostOverride.error) {
            jsonError(res, 400, 'INVALID_HOST', hostOverride.error);
            return;
        }
        res.json({ room: publicRoomInfo(room, req, hostOverride.host) });
    });

    app.get('/api/rooms/:code/qr', async (req, res, next) => {
        const room = getRoom(req.params.code);
        if (!room) {
            jsonError(res, 404, 'ROOM_NOT_FOUND', '房间不存在或已经结束');
            return;
        }
        const hostOverride = hostOverrideFromQuery(req);
        if (hostOverride.error) {
            jsonError(res, 400, 'INVALID_HOST', hostOverride.error);
            return;
        }
        try {
            const joinUrl = buildJoinUrl(req, room.id, hostOverride.host);
            const svg = await QRCode.toString(joinUrl, {
                type: 'svg',
                width: 420,
                margin: 2,
                errorCorrectionLevel: 'M',
                color: {
                    dark: '#0b1a4d',
                    light: '#ffffff',
                },
            });
            res.setHeader('Cache-Control', 'no-store');
            res.type('image/svg+xml').send(svg);
        } catch (error) {
            next(error);
        }
    });

    app.delete('/api/rooms/:code', (req, res) => {
        const room = getRoom(req.params.code);
        if (!room) {
            jsonError(res, 404, 'ROOM_NOT_FOUND', '房间不存在或已经结束');
            return;
        }
        closeRoom(room, 'master-ended');
        res.json({ ok: true });
    });

    // 视频文件（express.static 原生支持 Range 请求，拖动进度条时浏览器可以只取需要的片段）
    app.use(
        '/media',
        express.static(mediaDir, {
            index: false,
            fallthrough: true,
            acceptRanges: true,
            etag: true,
            lastModified: true,
            setHeaders(res) {
                res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
            },
        }),
    );
    app.use('/media', (req, res) => {
        res.status(404).type('text/plain; charset=utf-8').send('视频文件不存在');
    });

    app.use('/api', (req, res) => {
        jsonError(res, 404, 'API_NOT_FOUND', '接口不存在');
    });

    // 单页应用：所有前端路由都会拿到同一份 index.html，逻辑代码与页面资源在访问时一次加载。
    app.use(
        express.static(distDir, {
            index: false,
            setHeaders(res, filePath) {
                if (filePath.includes(`${path.sep}assets${path.sep}`)) {
                    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
                } else {
                    res.setHeader('Cache-Control', 'no-cache');
                }
            },
        }),
    );

    app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            next();
            return;
        }
        if (req.path.startsWith('/api/') || req.path.startsWith('/media/')) {
            next();
            return;
        }
        if (!fs.existsSync(indexHtmlPath)) {
            res.status(503)
                .type('text/plain; charset=utf-8')
                .send('前端尚未构建。请先在项目目录运行 npm run build，然后重新加载本页。');
            return;
        }
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexHtmlPath);
    });

    app.use((req, res) => {
        res.status(404).type('text/plain; charset=utf-8').send('Not Found');
    });

    // eslint-disable-next-line no-unused-vars
    app.use((error, req, res, next) => {
        console.error('[http] 请求处理失败:', error);
        if (res.headersSent) return;
        if (error?.type === 'entity.too.large') {
            jsonError(res, 413, 'PAYLOAD_TOO_LARGE', '请求体过大');
            return;
        }
        if (error?.type === 'entity.parse.failed') {
            jsonError(res, 400, 'BAD_JSON', '请求体不是合法的 JSON');
            return;
        }
        jsonError(res, 500, 'INTERNAL_ERROR', '服务器内部错误');
    });

    httpServer.on('request', app);

    // ------------------------------------------------------------------
    // 生命周期
    // ------------------------------------------------------------------

    function start() {
        return new Promise((resolve, reject) => {
            const onError = (error) => {
                httpServer.off('listening', onListening);
                reject(error);
            };
            const onListening = () => {
                httpServer.off('error', onError);
                const address = httpServer.address();
                if (address && typeof address === 'object') actualPort = address.port;
                resolve({
                    port: actualPort,
                    host,
                    lanIp: preferredLanIp(),
                });
            };
            httpServer.once('error', onError);
            httpServer.once('listening', onListening);
            httpServer.listen(configuredPort, host);
        });
    }

    async function stop() {
        clearInterval(heartbeatTimer);
        clearInterval(sweepTimer);

        for (const ws of wss.clients) {
            try {
                ws.terminate();
            } catch {
                // 忽略。
            }
        }

        await new Promise((resolve) => {
            wss.close(() => resolve());
        });

        if (httpServer.listening) {
            await new Promise((resolve) => {
                httpServer.close(() => resolve());
                if (typeof httpServer.closeAllConnections === 'function') {
                    httpServer.closeAllConnections();
                }
            });
        }
    }

    return {
        app,
        httpServer,
        wss,
        rooms,
        listVideos,
        start,
        stop,
        get actualPort() {
            return actualPort;
        },
    };
}
