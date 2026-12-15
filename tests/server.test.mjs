import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { WebSocket } from 'ws';

import { createSynchroServer } from '../server/server.js';
import { extractRoomCodeFromQrData } from '../src/lib/qr.js';

class WsClient {
    constructor(url) {
        this.ws = new WebSocket(url);
        this.inbox = [];
        this.waiters = [];
        this.closed = null;
        this.opened = new Promise((resolve, reject) => {
            this.ws.once('open', resolve);
            this.ws.once('error', reject);
        });
        this.ws.on('message', (raw) => {
            this.inbox.push(JSON.parse(raw.toString()));
            this.flush();
        });
        this.ws.on('close', (code, reason) => {
            this.closed = { code, reason: reason.toString() };
        });
        this.ws.on('error', () => {});
    }

    flush() {
        for (let index = this.waiters.length - 1; index >= 0; index -= 1) {
            const waiter = this.waiters[index];
            const found = this.inbox.findIndex(waiter.predicate);
            if (found === -1) continue;
            const [message] = this.inbox.splice(found, 1);
            this.waiters.splice(index, 1);
            clearTimeout(waiter.timer);
            waiter.resolve(message);
        }
    }

    next(predicate, label = 'message', timeoutMs = 3000) {
        const test = typeof predicate === 'string' ? (message) => message.type === predicate : predicate;
        return new Promise((resolve, reject) => {
            const waiter = {
                predicate: test,
                resolve,
                reject,
                timer: setTimeout(() => {
                    this.waiters = this.waiters.filter((item) => item !== waiter);
                    reject(new Error(`等待 ${label} 超时。尚未消费的消息：${JSON.stringify(this.inbox)}`));
                }, timeoutMs),
            };
            this.waiters.push(waiter);
            this.flush();
        });
    }

    send(message) {
        this.ws.send(JSON.stringify(message));
    }

    async hello(role, roomId) {
        this.send({ type: 'hello', role, roomId });
        return this.next((message) => message.type === 'hello-ok' || message.type === 'error', `hello-ok(${role})`);
    }

    async waitForClose(timeoutMs = 3000) {
        const started = Date.now();
        while (!this.closed) {
            if (Date.now() - started > timeoutMs) throw new Error('等待连接关闭超时');
            await new Promise((resolve) => setTimeout(resolve, 15));
        }
        return this.closed;
    }

    close() {
        try {
            this.ws.close();
        } catch {
            // 忽略。
        }
    }
}

async function setup(t, options = {}) {
    const mediaDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'synchro-play-test-'));
    await fsp.writeFile(path.join(mediaDir, 'clip.mp4'), Buffer.from('fake-mp4-content'));

    const server = createSynchroServer({
        port: 0,
        host: '127.0.0.1',
        mediaDir,
        maxUploadBytes: 64 * 1024,
        ...options,
    });
    const info = await server.start();
    const base = `http://127.0.0.1:${info.port}`;
    const clients = [];

    t.after(async () => {
        for (const client of clients) client.close();
        await server.stop();
        await fsp.rm(mediaDir, { recursive: true, force: true });
    });

    const context = {
        base,
        mediaDir,
        server,
        clients,
        wsUrl: `ws://127.0.0.1:${info.port}/ws`,
        async createRoom() {
            const response = await fetch(`${base}/api/rooms`, { method: 'POST' });
            assert.equal(response.status, 201);
            const data = await response.json();
            return data.room;
        },
        async connect() {
            const client = new WsClient(context.wsUrl);
            clients.push(client);
            await client.opened;
            return client;
        },
        async join(role, roomId) {
            const client = await context.connect();
            const response = await client.hello(role, roomId);
            assert.equal(response.type, 'hello-ok', `加入房间失败：${JSON.stringify(response)}`);
            return client;
        },
    };
    return context;
}

function nextRoomState(client, predicate = () => true, label = 'state') {
    return client.next((message) => message.type === 'state' && predicate(message.state), label);
}

async function waitFor(predicate, timeoutMs = 2000, message = '条件') {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const result = await predicate();
        if (result) return result;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`等待 ${message} 超时`);
}

test('房间、二维码、影片列表与 Range 请求', async (t) => {
    const ctx = await setup(t);

    const health = await fetch(`${ctx.base}/api/health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);

    const videoResponse = await fetch(`${ctx.base}/api/videos`);
    const { videos } = await videoResponse.json();
    assert.equal(videos.length, 1);
    assert.equal(videos[0].id, 'clip.mp4');
    assert.equal(videos[0].url, '/media/clip.mp4');

    const room = await ctx.createRoom();
    assert.match(room.id, /^[A-Z0-9]{6}$/);
    assert.equal(room.masterOnline, false);
    assert.equal(room.slaveCount, 0);
    assert.match(room.joinUrl, /\/join\/[A-Z0-9]{6}$/);
    assert.equal(room.qrUrl, `/api/rooms/${room.id}/qr`);

    const roomResponse = await fetch(`${ctx.base}/api/rooms/${room.id}`);
    assert.equal(roomResponse.status, 200);
    assert.equal((await roomResponse.json()).room.id, room.id);

    const missingRoom = await fetch(`${ctx.base}/api/rooms/ZZZZZZ`);
    assert.equal(missingRoom.status, 404);
    assert.equal((await missingRoom.json()).error, 'ROOM_NOT_FOUND');

    const qrResponse = await fetch(`${ctx.base}${room.qrUrl}`);
    assert.equal(qrResponse.status, 200);
    assert.match(qrResponse.headers.get('content-type'), /image\/svg\+xml/);
    const qrSvg = await qrResponse.text();
    assert.match(qrSvg, /<svg[\s>]/);
    assert.match(qrSvg, /<\/svg>/);
    assert.equal((await fetch(`${ctx.base}/api/rooms/ZZZZZZ/qr`)).status, 404);

    const partial = await fetch(`${ctx.base}/media/clip.mp4`, { headers: { Range: 'bytes=0-3' } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('accept-ranges'), 'bytes');
    assert.match(partial.headers.get('content-range'), /^bytes 0-3\//);
    assert.equal(await partial.text(), 'fake');

    assert.equal((await fetch(`${ctx.base}/media/missing.mp4`)).status, 404);
});

test('主控与从控：选片、加入、播放、暂停、拖动、结束与后加入同步', async (t) => {
    const ctx = await setup(t);
    const room = await ctx.createRoom();

    const master = await ctx.join('master', room.id);
    assert.equal(master.inbox.some((message) => message.type === 'state'), false);

    const slave = await ctx.join('slave', room.id);
    await master.next(
        (message) => message.type === 'presence' && message.presence.masterOnline && message.presence.slaveCount === 1,
        'presence(slave joined)',
    );

    // 从控不能选片，且收到非致命错误后连接保持可用。
    slave.send({ type: 'control', action: 'select-video', videoId: 'clip.mp4' });
    const denied = await slave.next((message) => message.type === 'error' && message.code === 'NOT_MASTER', 'NOT_MASTER');
    assert.equal(denied.fatal, false);

    // 主控选片，所有端立即收到同一份状态。
    master.send({ type: 'control', action: 'select-video', videoId: 'clip.mp4' });
    const [masterSelected, slaveSelected] = await Promise.all([
        nextRoomState(master, (state) => state.video?.id === 'clip.mp4', 'master select state'),
        nextRoomState(slave, (state) => state.video?.id === 'clip.mp4', 'slave select state'),
    ]);
    assert.equal(masterSelected.state.isPlaying, false);
    assert.equal(masterSelected.state.position, 0);
    assert.equal(masterSelected.state.revision, slaveSelected.state.revision);
    assert.equal(slaveSelected.state.video.title, 'clip');

    // 不存在的影片会被拒绝。
    master.send({ type: 'control', action: 'select-video', videoId: 'missing.mp4' });
    const missingVideo = await master.next(
        (message) => message.type === 'error' && message.code === 'VIDEO_NOT_FOUND',
        'VIDEO_NOT_FOUND',
    );
    assert.equal(missingVideo.fatal, false);

    // 主控开始播放。
    master.send({ type: 'control', action: 'play' });
    const [masterPlaying, slavePlaying] = await Promise.all([
        nextRoomState(master, (state) => state.isPlaying, 'master play state'),
        nextRoomState(slave, (state) => state.isPlaying, 'slave play state'),
    ]);
    assert.equal(masterPlaying.state.video.id, 'clip.mp4');
    assert.equal(slavePlaying.state.isPlaying, true);

    // 稍后加入的从控在 hello-ok 中直接拿到当前影片与播放状态。
    await new Promise((resolve) => setTimeout(resolve, 120));
    const lateSlave = await ctx.connect();
    const lateHello = await lateSlave.hello('slave', room.id);
    assert.equal(lateHello.type, 'hello-ok');
    assert.equal(lateHello.state.video.id, 'clip.mp4');
    assert.equal(lateHello.state.isPlaying, true);

    // 从控暂停：服务端按服务器时钟计算暂停位置，并广播给所有端。
    slave.send({ type: 'control', action: 'pause' });
    const [masterPaused, latePaused] = await Promise.all([
        nextRoomState(master, (state) => !state.isPlaying, 'master pause state'),
        nextRoomState(lateSlave, (state) => !state.isPlaying, 'late slave pause state'),
    ]);
    assert.ok(masterPaused.state.position > 0.05, '暂停位置应当已经向前推进');
    assert.ok(masterPaused.state.position < 5, '暂停位置不应异常偏大');
    assert.equal(latePaused.state.revision, masterPaused.state.revision);

    // 任意一端都能调整所有人的进度。
    slave.send({ type: 'control', action: 'seek', position: 12.5 });
    const [masterSeeked, lateSeeked] = await Promise.all([
        nextRoomState(master, (state) => Math.abs(state.position - 12.5) < 0.001, 'master seek state'),
        nextRoomState(lateSlave, (state) => Math.abs(state.position - 12.5) < 0.001, 'late slave seek state'),
    ]);
    assert.equal(masterSeeked.state.isPlaying, false);
    assert.equal(lateSeeked.state.position, 12.5);

    // 客户端上报时长后，服务器会把 seek 钳制在时长范围内；播放位置在片尾时会从头重播。
    slave.send({ type: 'control', action: 'report-duration', videoId: 'clip.mp4', duration: 30 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    master.send({ type: 'control', action: 'seek', position: 100 });
    const clamped = await nextRoomState(master, (state) => state.position === 30, 'clamped seek state');
    assert.equal(clamped.state.duration, 30);

    master.send({ type: 'control', action: 'play' });
    const [replay, replaySlave] = await Promise.all([
        nextRoomState(master, (state) => state.isPlaying, 'replay state'),
        nextRoomState(slave, (state) => state.isPlaying && state.position === 0, 'replay slave state'),
    ]);
    assert.equal(replay.state.position, 0);
    assert.equal(replaySlave.state.position, 0);

    // 播放结束后房间应停在片尾。
    master.send({ type: 'control', action: 'seek', position: 20 });
    await nextRoomState(slave, (state) => state.isPlaying && Math.abs(state.position - 20) < 0.001, 'seek while playing');
    slave.send({ type: 'control', action: 'ended', videoId: 'clip.mp4' });
    const ended = await nextRoomState(master, (state) => !state.isPlaying, 'ended state');
    assert.equal(ended.state.position, 30);
});

test('主控断线与重连：从控继续留在房间并自动恢复同步', async (t) => {
    const ctx = await setup(t);
    const room = await ctx.createRoom();

    let master = await ctx.join('master', room.id);
    const slave = await ctx.join('slave', room.id);
    await master.next((message) => message.type === 'presence' && message.presence.slaveCount === 1, 'presence');

    master.send({ type: 'control', action: 'select-video', videoId: 'clip.mp4' });
    await nextRoomState(slave, (state) => state.video?.id === 'clip.mp4', 'selected');
    master.send({ type: 'control', action: 'play' });
    await nextRoomState(slave, (state) => state.isPlaying, 'playing');

    // 主控断开，从控收到 presence，房间和影片状态仍然保留。
    master.close();
    const offline = await slave.next(
        (message) => message.type === 'presence' && message.presence.masterOnline === false,
        'master offline presence',
    );
    assert.equal(offline.presence.slaveCount, 1);

    // 没有主控时从控仍然可以暂停。
    slave.send({ type: 'control', action: 'pause' });
    const paused = await nextRoomState(slave, (state) => !state.isPlaying, 'slave pause without master');
    assert.ok(paused.state.position >= 0);

    // 主控用同一个房间号重连，拿回原有影片与播放位置。
    master = await ctx.connect();
    const hello = await master.hello('master', room.id);
    assert.equal(hello.type, 'hello-ok');
    assert.equal(hello.state.video.id, 'clip.mp4');
    await slave.next(
        (message) => message.type === 'presence' && message.presence.masterOnline === true,
        'master online presence',
    );

    // 新的主控连接可以继续广播状态。
    master.send({ type: 'control', action: 'seek', position: 7 });
    const seeked = await nextRoomState(slave, (state) => state.position === 7, 'seek after reconnect');
    assert.equal(seeked.state.isPlaying, false);
});

test('同一房间的新主控会接管旧主控连接', async (t) => {
    const ctx = await setup(t);
    const room = await ctx.createRoom();

    const firstMaster = await ctx.join('master', room.id);
    const secondMaster = await ctx.join('master', room.id);

    const replaced = await firstMaster.next(
        (message) => message.type === 'error' && message.code === 'MASTER_REPLACED',
        'MASTER_REPLACED',
    );
    assert.equal(replaced.fatal, true);
    const closed = await firstMaster.waitForClose();
    assert.equal(closed.code, 4001);

    secondMaster.send({ type: 'control', action: 'select-video', videoId: 'clip.mp4' });
    const selected = await nextRoomState(secondMaster, (state) => state.video?.id === 'clip.mp4', 'selected');
    assert.equal(selected.state.video.id, 'clip.mp4');
});

test('加入不存在的房间会返回致命错误并断开连接', async (t) => {
    const ctx = await setup(t);
    const client = await ctx.connect();
    client.send({ type: 'hello', role: 'slave', roomId: 'ZZZZZZ' });
    const error = await client.next((message) => message.type === 'error', 'ROOM_NOT_FOUND');
    assert.equal(error.code, 'ROOM_NOT_FOUND');
    assert.equal(error.fatal, true);
    const closed = await client.waitForClose();
    assert.equal(closed.code, 4404);
});

test('上传影片：中文文件名、重名处理、格式校验与影片库广播', async (t) => {
    const ctx = await setup(t);
    const room = await ctx.createRoom();
    const master = await ctx.join('master', room.id);
    const slave = await ctx.join('slave', room.id);

    const upload = async (fileName, body, type = 'video/mp4') => {
        return fetch(`${ctx.base}/api/videos`, {
            method: 'POST',
            headers: {
                'Content-Type': type,
                'x-file-name': encodeURIComponent(fileName),
            },
            body,
        });
    };

    const firstUpload = await upload('我的 视频.mp4', Buffer.from('video-one'));
    assert.equal(firstUpload.status, 201);
    const firstVideo = (await firstUpload.json()).video;
    assert.equal(firstVideo.id, '我的 视频.mp4');
    assert.equal(firstVideo.title, '我的 视频');
    assert.equal(firstVideo.url, `/media/${encodeURIComponent('我的 视频.mp4')}`);

    const masterLibrary = await master.next((message) => message.type === 'library', 'master library');
    const slaveLibrary = await slave.next((message) => message.type === 'library', 'slave library');
    assert.equal(masterLibrary.videos.length, 2);
    assert.equal(slaveLibrary.videos.length, 2);
    assert.ok(masterLibrary.videos.some((video) => video.id === '我的 视频.mp4'));

    const secondUpload = await upload('我的 视频.mp4', Buffer.from('video-two'));
    assert.equal(secondUpload.status, 201);
    const secondVideo = (await secondUpload.json()).video;
    assert.equal(secondVideo.id, '我的 视频 (2).mp4');
    assert.equal(secondVideo.title, '我的 视频 (2)');

    // 上传后的视频可以通过 HTTP 下载，并且可以被主控选中。
    const downloaded = await fetch(`${ctx.base}${firstVideo.url}`);
    assert.equal(downloaded.status, 200);
    assert.equal(await downloaded.text(), 'video-one');

    master.send({ type: 'control', action: 'select-video', videoId: secondVideo.id });
    const selected = await nextRoomState(slave, (state) => state.video?.id === secondVideo.id, 'uploaded selected');
    assert.equal(selected.state.video.title, '我的 视频 (2)');

    const badExtension = await upload('note.txt', Buffer.from('hello'), 'text/plain');
    assert.equal(badExtension.status, 400);
    assert.equal((await badExtension.json()).error, 'BAD_FILE_NAME');

    const emptyUpload = await upload('empty.mp4', Buffer.alloc(0));
    assert.equal(emptyUpload.status, 400);
    assert.equal((await emptyUpload.json()).error, 'EMPTY_FILE');

    const tooLarge = await upload('big.mp4', Buffer.alloc(70 * 1024));
    assert.equal(tooLarge.status, 413);
    assert.equal((await tooLarge.json()).error, 'FILE_TOO_LARGE');

    // 临时上传文件必须被清理干净。
    await waitFor(async () => {
        const entries = await fsp.readdir(ctx.mediaDir);
        return entries.every((entry) => !entry.startsWith('.uploading-'));
    }, 2000, '临时上传文件清理');

    const listing = await (await fetch(`${ctx.base}/api/videos`)).json();
    assert.equal(listing.videos.length, 3);
    assert.ok(listing.videos.every((video) => !video.id.startsWith('.')));
});

test('结束房间会通知所有连接并立即失效', async (t) => {
    const ctx = await setup(t);
    const room = await ctx.createRoom();
    const master = await ctx.join('master', room.id);
    const slave = await ctx.join('slave', room.id);
    master.send({ type: 'control', action: 'select-video', videoId: 'clip.mp4' });
    await nextRoomState(slave, (state) => state.video?.id === 'clip.mp4', 'selected');

    const closeResponse = await fetch(`${ctx.base}/api/rooms/${room.id}`, { method: 'DELETE' });
    assert.equal(closeResponse.status, 200);
    assert.equal((await closeResponse.json()).ok, true);

    const [masterClosedNotice, slaveClosedNotice] = await Promise.all([
        master.next((message) => message.type === 'room-closed', 'master room-closed'),
        slave.next((message) => message.type === 'room-closed', 'slave room-closed'),
    ]);
    assert.equal(masterClosedNotice.reason, 'master-ended');
    assert.equal(slaveClosedNotice.reason, 'master-ended');

    const [masterClosed, slaveClosed] = await Promise.all([master.waitForClose(), slave.waitForClose()]);
    assert.equal(masterClosed.code, 4003);
    assert.equal(slaveClosed.code, 4003);

    assert.equal((await fetch(`${ctx.base}/api/rooms/${room.id}`)).status, 404);
    assert.equal((await fetch(`${ctx.base}/api/rooms/${room.id}`, { method: 'DELETE' })).status, 404);
});

test('二维码内容解析：支持完整加入链接、相对路径和 6 位连接码', () => {
    assert.equal(extractRoomCodeFromQrData('http://192.168.137.1:3011/join/ab12cd'), 'AB12CD');
    assert.equal(extractRoomCodeFromQrData('https://media.example.com/join/ABC234?x=1'), 'ABC234');
    assert.equal(extractRoomCodeFromQrData('http://example.com/x/join/XYZ789#hash'), 'XYZ789');
    assert.equal(extractRoomCodeFromQrData('room: /join/JKLM23'), 'JKLM23');
    assert.equal(extractRoomCodeFromQrData('ABCDEF'), 'ABCDEF');
    assert.equal(extractRoomCodeFromQrData('abcdef'), 'ABCDEF');
    assert.equal(extractRoomCodeFromQrData('this is not a qr code'), null);
    assert.equal(extractRoomCodeFromQrData('http://example.com/join/TOO-LONG'), null);
    assert.equal(extractRoomCodeFromQrData('http://example.com/about/ABCDEF'), null);
    assert.equal(extractRoomCodeFromQrData(''), null);
});

test('本机 IP 列表与二维码 IP 覆盖（自动 / 指定 IPv4 / 非法输入）', async (t) => {
    const ctx = await setup(t);
    const port = new URL(ctx.base).port;
    const room = await ctx.createRoom();

    const networkResponse = await fetch(`${ctx.base}/api/network`);
    assert.equal(networkResponse.status, 200);
    const network = await networkResponse.json();
    assert.equal(network.port, Number(port));
    assert.ok(Array.isArray(network.addresses));
    for (const item of network.addresses) {
        assert.match(item.address, /^\d{1,3}(\.\d{1,3}){3}$/);
        assert.equal(typeof item.name, 'string');
    }
    if (network.addresses.length > 0) {
        assert.equal(network.primary, network.addresses[0].address);
        assert.equal(network.addresses[0].recommended, true);
    }

    // 不指定 host 时仍然自动选择地址。
    const autoRoom = await (await fetch(`${ctx.base}/api/rooms/${room.id}`)).json();
    assert.equal(autoRoom.room.qrHost, null);
    assert.equal(autoRoom.room.qrUrl, `/api/rooms/${room.id}/qr`);
    assert.match(autoRoom.room.joinUrl, new RegExp(`/join/${room.id}$`));

    // 强制指定 IPv4：加入链接、二维码地址都使用服务器返回的覆盖结果。
    const customIp = '192.168.137.1';
    const customResponse = await fetch(`${ctx.base}/api/rooms/${room.id}?host=${customIp}`);
    assert.equal(customResponse.status, 200);
    const customRoom = (await customResponse.json()).room;
    assert.equal(customRoom.qrHost, customIp);
    assert.equal(customRoom.joinUrl, `http://${customIp}:${port}/join/${room.id}`);
    assert.equal(customRoom.qrUrl, `/api/rooms/${room.id}/qr?host=${customIp}`);

    const customQr = await fetch(`${ctx.base}${customRoom.qrUrl}`);
    assert.equal(customQr.status, 200);
    assert.match(customQr.headers.get('content-type'), /image\/svg\+xml/);
    assert.match(await customQr.text(), /<svg[\s>]/);

    // 非法 host 会被拒绝，不会生成奇怪的二维码内容。
    for (const badHost of ['not-an-ip', '999.1.1.1', '192.168.1.20:3011', 'example.com']) {
        const roomResponse = await fetch(`${ctx.base}/api/rooms/${room.id}?host=${encodeURIComponent(badHost)}`);
        assert.equal(roomResponse.status, 400, `房间接口应拒绝 ${badHost}`);
        assert.equal((await roomResponse.json()).error, 'INVALID_HOST');
        const qrResponse = await fetch(`${ctx.base}/api/rooms/${room.id}/qr?host=${encodeURIComponent(badHost)}`);
        assert.equal(qrResponse.status, 400, `二维码接口应拒绝 ${badHost}`);
    }

    assert.equal((await fetch(`${ctx.base}/api/rooms/ZZZZZZ?host=${customIp}`)).status, 404);
    assert.equal((await fetch(`${ctx.base}/api/rooms/${room.id}/qr?host=`)).status, 200);
});

test('删除影片：删除接口、影片库广播、正在使用该影片的房间清空画面', async (t) => {
    const ctx = await setup(t);
    const room = await ctx.createRoom();
    const master = await ctx.join('master', room.id);
    const slave = await ctx.join('slave', room.id);

    // 上传第二部影片，并在房间中选中它。
    const upload = await fetch(`${ctx.base}/api/videos`, {
        method: 'POST',
        headers: {
            'Content-Type': 'video/mp4',
            'x-file-name': encodeURIComponent('待删除影片.mp4'),
        },
        body: Buffer.from('to-be-deleted-video'),
    });
    assert.equal(upload.status, 201);
    const extraVideo = (await upload.json()).video;
    await Promise.all([
        master.next((message) => message.type === 'library' && message.videos.length === 2, 'master upload library'),
        slave.next((message) => message.type === 'library' && message.videos.length === 2, 'slave upload library'),
    ]);
    master.send({ type: 'control', action: 'select-video', videoId: extraVideo.id });
    await nextRoomState(slave, (state) => state.video?.id === extraVideo.id, 'selected extra video');
    master.send({ type: 'control', action: 'play' });
    await nextRoomState(slave, (state) => state.isPlaying, 'extra video playing');

    const deleteResponse = await fetch(`${ctx.base}/api/videos/${encodeURIComponent(extraVideo.id)}`, {
        method: 'DELETE',
    });
    assert.equal(deleteResponse.status, 200);
    assert.deepEqual(await deleteResponse.json(), { ok: true, id: extraVideo.id });

    // 正在使用该影片的房间会被清空当前影片。
    const [masterCleared, slaveCleared] = await Promise.all([
        nextRoomState(master, (state) => state.video === null, 'master video cleared'),
        nextRoomState(slave, (state) => state.video === null, 'slave video cleared'),
    ]);
    assert.equal(masterCleared.state.isPlaying, false);
    assert.equal(slaveCleared.state.position, 0);

    const [masterLibrary, slaveLibrary] = await Promise.all([
        master.next((message) => message.type === 'library', 'master library after delete'),
        slave.next((message) => message.type === 'library', 'slave library after delete'),
    ]);
    assert.equal(masterLibrary.videos.length, 1);
    assert.equal(slaveLibrary.videos.length, 1);
    assert.ok(masterLibrary.videos.every((video) => video.id !== extraVideo.id));

    const listing = await (await fetch(`${ctx.base}/api/videos`)).json();
    assert.deepEqual(listing.videos.map((video) => video.id), ['clip.mp4']);
    assert.equal((await fetch(`${ctx.base}/media/${encodeURIComponent(extraVideo.id)}`)).status, 404);

    // 不存在或文件名非法的删除请求。
    assert.equal((await fetch(`${ctx.base}/api/videos/missing.mp4`, { method: 'DELETE' })).status, 404);
    assert.equal((await fetch(`${ctx.base}/api/videos/note.txt`, { method: 'DELETE' })).status, 404);
    assert.equal(
        (await fetch(`${ctx.base}/api/videos/..%2F..%2Fpackage.json`, { method: 'DELETE' })).status,
        404,
    );

    // 删除没有房间使用的影片同样正常。
    const deleteClip = await fetch(`${ctx.base}/api/videos/clip.mp4`, { method: 'DELETE' });
    assert.equal(deleteClip.status, 200);
    assert.deepEqual((await (await fetch(`${ctx.base}/api/videos`)).json()).videos, []);

    // 删除事件不会影响 WebSocket 连接，后续仍然可以创建/加入其他房间。
    master.send({ type: 'control', action: 'select-video', videoId: 'clip.mp4' });
    const missing = await master.next(
        (message) => message.type === 'error' && message.code === 'VIDEO_NOT_FOUND',
        'VIDEO_NOT_FOUND after delete',
    );
    assert.equal(missing.fatal, false);
});
