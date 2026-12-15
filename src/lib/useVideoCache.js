import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchVideos } from './api.js';

const MAX_CONCURRENT_DOWNLOADS = 2;

/**
 * 从控端的本机影片缓存。
 *
 * 加入房间后立即从中心服务器读取完整影片库，并把每一部影片整文件下载为 Blob。
 * 下载完成后播放器使用 Blob URL，播放、拖动进度都只读本机数据，不再依赖网络缓冲。
 * 之后主控新上传的影片会通过 WebSocket 的 library 消息触发重新扫描并自动补下载。
 */
export function useVideoCache({ enabled, libraryVersion = 0, priorityVideo = null }) {
    const [, setRevision] = useState(0);
    const mountedRef = useRef(false);
    const entriesRef = useRef(new Map());
    const catalogRef = useRef(new Map());
    const queueRef = useRef([]);
    const queuedIdsRef = useRef(new Set());
    const controllersRef = useRef(new Set());
    const objectUrlsRef = useRef(new Set());
    const activeRef = useRef(0);
    const pumpRef = useRef(() => {});

    const bump = useCallback(() => {
        if (mountedRef.current) setRevision((value) => value + 1);
    }, []);

    const startDownload = useCallback(
        async (video) => {
            entriesRef.current.set(video.id, {
                status: 'downloading',
                url: null,
                loaded: 0,
                total: Number(video.size) || 0,
                title: video.title,
                error: null,
            });
            bump();

            const controller = new AbortController();
            controllersRef.current.add(controller);

            try {
                const response = await fetch(video.url, {
                    signal: controller.signal,
                    cache: 'no-store',
                });
                if (!response.ok) {
                    throw new Error(`服务器返回 ${response.status}`);
                }

                const headerLength = Number(response.headers.get('content-length'));
                const total = Number.isFinite(headerLength) && headerLength > 0
                    ? headerLength
                    : Number(video.size) || 0;

                let blob;
                if (response.body && typeof response.body.getReader === 'function') {
                    const reader = response.body.getReader();
                    const chunks = [];
                    let loaded = 0;
                    let lastBump = 0;

                    for (;;) {
                        const { done, value } = await reader.read();
                        if (done) break;
                        chunks.push(value);
                        loaded += value.byteLength;

                        const current = entriesRef.current.get(video.id);
                        if (current) {
                            current.loaded = loaded;
                            current.total = total || loaded;
                        }
                        const now = Date.now();
                        if (now - lastBump > 120) {
                            lastBump = now;
                            bump();
                        }
                    }
                    blob = new Blob(chunks, {
                        type: response.headers.get('content-type') || 'video/mp4',
                    });
                } else {
                    blob = await response.blob();
                }

                if (!mountedRef.current) return;
                if (!blob || blob.size === 0) {
                    throw new Error('下载到的影片内容为空');
                }

                const objectUrl = URL.createObjectURL(blob);
                objectUrlsRef.current.add(objectUrl);
                entriesRef.current.set(video.id, {
                    status: 'ready',
                    url: objectUrl,
                    loaded: blob.size,
                    total: blob.size,
                    title: video.title,
                    error: null,
                });
                bump();
            } catch (error) {
                if (controller.signal.aborted || !mountedRef.current) return;
                entriesRef.current.set(video.id, {
                    status: 'error',
                    url: null,
                    loaded: 0,
                    total: Number(video.size) || 0,
                    title: video.title,
                    error: error?.message || '下载失败',
                });
                bump();
            } finally {
                controllersRef.current.delete(controller);
                activeRef.current = Math.max(0, activeRef.current - 1);
                pumpRef.current();
            }
        },
        [bump],
    );

    const pump = useCallback(() => {
        if (!mountedRef.current) return;
        while (activeRef.current < MAX_CONCURRENT_DOWNLOADS && queueRef.current.length > 0) {
            const next = queueRef.current.shift();
            queuedIdsRef.current.delete(next.id);
            const current = entriesRef.current.get(next.id);
            if (current && (current.status === 'ready' || current.status === 'downloading')) {
                continue;
            }
            activeRef.current += 1;
            startDownload(next);
        }
    }, [startDownload]);
    pumpRef.current = pump;

    const enqueue = useCallback(
        (video, { priority = false, force = false } = {}) => {
            if (!video?.id || !video?.url) return;

            const descriptor = {
                id: video.id,
                title: video.title || video.id,
                url: video.url,
                size: video.size,
            };
            catalogRef.current.set(descriptor.id, descriptor);

            const current = entriesRef.current.get(descriptor.id);
            if (current && (current.status === 'ready' || current.status === 'downloading')) {
                return;
            }
            if (!force && current?.status === 'queued') {
                if (priority) {
                    const index = queueRef.current.findIndex((item) => item.id === descriptor.id);
                    if (index > 0) {
                        const [item] = queueRef.current.splice(index, 1);
                        queueRef.current.unshift(item);
                    }
                }
                return;
            }

            const oldIndex = queueRef.current.findIndex((item) => item.id === descriptor.id);
            if (oldIndex >= 0) queueRef.current.splice(oldIndex, 1);
            queuedIdsRef.current.delete(descriptor.id);

            entriesRef.current.set(descriptor.id, {
                status: 'queued',
                url: null,
                loaded: 0,
                total: Number(descriptor.size) || 0,
                title: descriptor.title,
                error: null,
            });
            if (priority) queueRef.current.unshift(descriptor);
            else queueRef.current.push(descriptor);
            queuedIdsRef.current.add(descriptor.id);
            bump();
            pumpRef.current();
        },
        [bump],
    );

    // 生命周期：卸载时中止未完成的下载并释放 Blob URL。
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            for (const controller of controllersRef.current) {
                try {
                    controller.abort();
                } catch {
                    // 忽略。
                }
            }
            controllersRef.current.clear();
            for (const url of objectUrlsRef.current) {
                try {
                    URL.revokeObjectURL(url);
                } catch {
                    // 忽略。
                }
            }
            objectUrlsRef.current.clear();
            entriesRef.current.clear();
            catalogRef.current.clear();
            queueRef.current = [];
            queuedIdsRef.current.clear();
            activeRef.current = 0;
        };
    }, []);

    // 加入房间时、以及主控上传新影片后，重新读取影片库并下载还没有的影片。
    useEffect(() => {
        if (!enabled) return undefined;
        let cancelled = false;

        (async () => {
            try {
                const videos = await fetchVideos();
                if (cancelled) return;
                for (const video of videos) enqueue(video);
            } catch {
                // 即使影片库列表请求失败，当前播放中的影片仍会由下面的 priorityVideo 加入下载队列。
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [enabled, libraryVersion, enqueue]);

    // 主控当前选中的影片永远优先：排队时插到队首，确保从控尽快开始同步画面。
    useEffect(() => {
        if (!enabled || !priorityVideo) return;
        enqueue(priorityVideo, { priority: true });
    }, [enabled, priorityVideo?.id, priorityVideo?.url, priorityVideo?.size, enqueue]);

    const getVideoSource = useCallback((video) => {
        if (!video) return null;
        const entry = entriesRef.current.get(video.id);
        if (entry?.status === 'ready') {
            return { url: entry.url, status: 'ready', progress: 1 };
        }
        if (entry?.status === 'error') {
            return {
                url: null,
                status: 'error',
                progress: 0,
                message: entry.error,
            };
        }
        const progress =
            entry && entry.total > 0 ? Math.min(1, Math.max(0, entry.loaded / entry.total)) : null;
        return { url: null, status: 'downloading', progress };
    }, []);

    const retryVideo = useCallback(
        (video) => {
            if (!video) return;
            enqueue(video, { priority: true, force: true });
        },
        [enqueue],
    );

    const retryFailed = useCallback(() => {
        for (const [id, entry] of entriesRef.current) {
            if (entry.status !== 'error') continue;
            const descriptor = catalogRef.current.get(id);
            if (descriptor) enqueue(descriptor, { priority: true, force: true });
        }
    }, [enqueue]);

    // 下载进度变化会通过 setRevision 触发重渲染，这里每次渲染都基于最新 ref 计算统计值。
    const stats = { total: 0, ready: 0, pending: 0, failed: 0, progress: null };
    let totalBytes = 0;
    let loadedBytes = 0;
    let hasCompleteSizeInfo = true;
    for (const entry of entriesRef.current.values()) {
        stats.total += 1;
        if (entry.status === 'ready') stats.ready += 1;
        else if (entry.status === 'error') stats.failed += 1;
        else stats.pending += 1;

        if (entry.total > 0) {
            totalBytes += entry.total;
            loadedBytes += Math.min(entry.total, entry.loaded || 0);
        } else {
            hasCompleteSizeInfo = false;
        }
    }
    stats.progress =
        hasCompleteSizeInfo && totalBytes > 0 ? Math.min(1, Math.max(0, loadedBytes / totalBytes)) : null;

    return {
        getVideoSource,
        retryVideo,
        retryFailed,
        stats,
    };
}
