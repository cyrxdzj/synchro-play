import { useCallback, useEffect, useRef, useState } from 'react';
import { App as AntdApp, Button, Flex, Slider, Spin, Tooltip } from 'antd';
import {
    CaretRightOutlined,
    ExclamationCircleOutlined,
    FullscreenExitOutlined,
    FullscreenOutlined,
    LockOutlined,
    MutedOutlined,
    PauseOutlined,
    ReloadOutlined,
    SoundOutlined,
    SwapOutlined,
    UnlockOutlined,
    VideoCameraOutlined,
} from '@ant-design/icons';
import { Text } from '@cyrxdzj/cyrx-design';

import { expectedPosition, formatTime } from '../lib/playback.js';

const CONTROLS_HIDE_DELAY_MS = 2600;

function describeMediaError(error) {
    switch (error?.code) {
        case 1:
            return '播放被浏览器中止，请重试或刷新页面。';
        case 2:
            return '加载视频时网络中断，请确认与中心服务器的连接后重试。';
        case 3:
            return '视频解码失败，请主控更换视频文件。';
        case 4:
            return '视频格式不受支持或文件不存在。建议使用 MP4（H.264 + AAC）或 WebM 格式。';
        default:
            return '请检查视频文件是否存在、格式是否受浏览器支持。';
    }
}

/**
 * 同步播放器。
 *
 * 所有端看到的画面都以服务器广播的房间状态为准：
 * - 状态里只有“锚点位置 + 锚点服务器时间 + 是否播放”，客户端用与服务器对齐后的时钟外推；
 * - 每隔一小段时间检查画面与目标位置的偏差：小偏差微调播放速度，大偏差直接 seek；
 * - 从控端的 video 永远保持 muted 且音量为 0，从控端也不渲染任何音量控件；
 * - 全屏、状态栏锁定和画面镜像只是本机状态，不参与房间同步。
 */
export default function SyncPlayer({
    state,
    getServerNow,
    sendControl,
    isMaster,
    connected,
    resolveVideoSource,
    onRetrySource,
}) {
    const { message } = AntdApp.useApp();
    const playerRootRef = useRef(null);
    const videoRef = useRef(null);
    const stateRef = useRef(state);
    stateRef.current = state;
    const getServerNowRef = useRef(getServerNow);
    getServerNowRef.current = getServerNow;
    const sendControlRef = useRef(sendControl);
    sendControlRef.current = sendControl;
    const isMasterRef = useRef(isMaster);
    isMasterRef.current = isMaster;
    const connectedRef = useRef(connected);
    connectedRef.current = connected;
    const hideTimerRef = useRef(null);
    const isFullscreenRef = useRef(false);
    const controlsLockedRef = useRef(false);

    const video = state?.video || null;
    const videoId = video?.id || null;
    const isPlaying = Boolean(state?.isPlaying);
    const sourceInfo = video
        ? resolveVideoSource
            ? resolveVideoSource(video)
            : { url: video.url, status: 'ready', progress: 1 }
        : null;
    const sourceUrl = sourceInfo?.url || null;
    const sourceStatus = sourceInfo?.status || (video ? 'downloading' : null);
    const sourceProgress = typeof sourceInfo?.progress === 'number' ? sourceInfo.progress : null;
    const sourceKey = videoId && sourceUrl ? `${videoId}|${sourceUrl}` : null;

    const [readySourceKey, setReadySourceKey] = useState(null);
    const [localDuration, setLocalDuration] = useState(0);
    const [mediaError, setMediaError] = useState(null);
    const [autoplayBlocked, setAutoplayBlocked] = useState(false);
    const [buffering, setBuffering] = useState(false);
    const [displayTime, setDisplayTime] = useState(0);
    const [scrubValue, setScrubValue] = useState(null);
    const [masterVolume, setMasterVolume] = useState(1);
    const [masterMuted, setMasterMuted] = useState(false);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [controlsLocked, setControlsLocked] = useState(false);
    const [mirrorHorizontal, setMirrorHorizontal] = useState(false);
    const [mirrorVertical, setMirrorVertical] = useState(false);

    const scrubbingRef = useRef(false);
    const blockedRef = useRef(false);
    const endedSentRef = useRef(null);
    const displayTimeRef = useRef(0);
    const lastHardSeekAtRef = useRef(0);

    const activeError = mediaError && mediaError.videoId === videoId ? mediaError : null;
    const activeErrorRef = useRef(null);
    activeErrorRef.current = activeError;
    isFullscreenRef.current = isFullscreen;
    controlsLockedRef.current = controlsLocked;

    const isReady = sourceKey !== null && readySourceKey === sourceKey;
    const isDownloadingSource = Boolean(video) && !sourceUrl && sourceStatus !== 'error';
    const isSourceError = Boolean(video) && !sourceUrl && sourceStatus === 'error';
    const fullscreenSupported =
        typeof document !== 'undefined' && Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

    const commitDisplayTime = useCallback((next) => {
        const safe = Number.isFinite(next) ? Math.max(0, next) : 0;
        if (Math.abs(safe - displayTimeRef.current) > 0.015 || safe === 0) {
            displayTimeRef.current = safe;
            setDisplayTime(safe);
        }
    }, []);

    const updateBlocked = useCallback((value) => {
        blockedRef.current = value;
        setAutoplayBlocked(value);
    }, []);

    const enforceSilence = useCallback(() => {
        if (isMasterRef.current) return;
        const videoElement = videoRef.current;
        if (!videoElement) return;
        if (!videoElement.muted) videoElement.muted = true;
        if (videoElement.volume !== 0) {
            try {
                videoElement.volume = 0;
            } catch {
                // 个别浏览器在媒体尚未就绪时可能拒绝设置音量，下一次检查会再次尝试。
            }
        }
    }, []);

    const tryPlay = useCallback(async () => {
        const videoElement = videoRef.current;
        if (!videoElement) return false;
        if (!isMasterRef.current) enforceSilence();
        try {
            await videoElement.play();
            updateBlocked(false);
            return true;
        } catch (error) {
            if (error?.name === 'NotAllowedError') {
                updateBlocked(true);
            }
            return false;
        }
    }, [enforceSilence, updateBlocked]);

    const reconcile = useCallback(
        (force = false) => {
            const videoElement = videoRef.current;
            const currentState = stateRef.current;
            if (!videoElement || !currentState?.video) return;
            if (videoElement.readyState < 1) return;

            if (!isMasterRef.current) enforceSilence();

            const now = getServerNowRef.current?.() ?? Date.now();
            const target = expectedPosition(currentState, now);

            if (currentState.isPlaying) {
                const drift = videoElement.currentTime - target;
                if ((force && Math.abs(drift) > 0.04) || Math.abs(drift) > 0.45) {
                    if (!videoElement.seeking) {
                        try {
                            videoElement.currentTime = target;
                            lastHardSeekAtRef.current = Date.now();
                        } catch {
                            // 某些加载阶段不允许设置 currentTime，稍后定时器会再试。
                        }
                    }
                    try {
                        videoElement.playbackRate = 1;
                    } catch {
                        // 忽略。
                    }
                }
                if (videoElement.paused && !videoElement.ended) {
                    void tryPlay();
                }
            } else {
                if (!videoElement.paused) videoElement.pause();
                const drift = videoElement.currentTime - target;
                if ((force && Math.abs(drift) > 0.025) || Math.abs(drift) > 0.08) {
                    if (!videoElement.seeking) {
                        try {
                            videoElement.currentTime = target;
                            lastHardSeekAtRef.current = Date.now();
                        } catch {
                            // 忽略。
                        }
                    }
                }
                try {
                    videoElement.playbackRate = 1;
                } catch {
                    // 忽略。
                }
            }
        },
        [enforceSilence, tryPlay],
    );

    // 切换影片或本机缓存来源时，重置与旧来源相关的本地状态。
    useEffect(() => {
        setLocalDuration(0);
        setMediaError(null);
        setBuffering(false);
        setScrubValue(null);
        scrubbingRef.current = false;
        endedSentRef.current = null;
        updateBlocked(false);
        displayTimeRef.current = 0;
        setDisplayTime(0);
    }, [sourceKey, updateBlocked]);

    // 新一轮播放开始时，允许再次上报“播放结束”。
    useEffect(() => {
        if (isPlaying) endedSentRef.current = null;
    }, [isPlaying]);

    // 每当服务器状态发生变化（换片、播放、暂停、跳转），立即对齐一次。
    useEffect(() => {
        reconcile(true);
    }, [state?.revision, sourceKey, reconcile]);

    // 定时检查：小偏差用播放速率纠正，大偏差在冷却后 seek。
    useEffect(() => {
        const tick = () => {
            const currentState = stateRef.current;
            const videoElement = videoRef.current;

            if (!currentState?.video) {
                commitDisplayTime(0);
                return;
            }

            const now = getServerNowRef.current?.() ?? Date.now();
            const target = expectedPosition(currentState, now);
            if (!scrubbingRef.current) commitDisplayTime(target);

            if (!videoElement) return;
            if (!isMasterRef.current) enforceSilence();
            if (videoElement.readyState < 1) return;

            if (currentState.isPlaying) {
                if (videoElement.ended) return;
                if (videoElement.paused) {
                    if (!blockedRef.current) void tryPlay();
                    return;
                }
                if (videoElement.seeking) return;

                const drift = videoElement.currentTime - target;
                // 当浏览器初始缓冲或解码较慢时，seek 本身也要花时间；
                // 连续 hard seek 反而会让画面一直停在 seeking。因此大偏差 seek 需要冷却，
                // 其余偏差交给播放速率微调，画面能更快进入持续播放状态。
                if (Math.abs(drift) > 1.0 && Date.now() - lastHardSeekAtRef.current > 1500) {
                    try {
                        videoElement.currentTime = target;
                        lastHardSeekAtRef.current = Date.now();
                    } catch {
                        // 忽略。
                    }
                    try {
                        videoElement.playbackRate = 1;
                    } catch {
                        // 忽略。
                    }
                } else {
                    let rate = 1;
                    if (Math.abs(drift) > 0.05) {
                        rate = Math.min(1.3, Math.max(0.8, 1 - drift * 0.4));
                    }
                    if (Math.abs(videoElement.playbackRate - rate) > 0.001) {
                        try {
                            videoElement.playbackRate = rate;
                        } catch {
                            // 忽略。
                        }
                    }
                }
            } else {
                if (Math.abs(videoElement.playbackRate - 1) > 0.001) {
                    try {
                        videoElement.playbackRate = 1;
                    } catch {
                        // 忽略。
                    }
                }
                if (!videoElement.paused) videoElement.pause();
                if (!videoElement.seeking && Math.abs(videoElement.currentTime - target) > 0.06) {
                    try {
                        videoElement.currentTime = target;
                    } catch {
                        // 忽略。
                    }
                }
            }
        };

        tick();
        const timer = window.setInterval(tick, 250);
        return () => window.clearInterval(timer);
    }, [commitDisplayTime, enforceSilence, tryPlay]);

    // 页面从后台回到前台时，立即重新对齐。
    useEffect(() => {
        const handleWake = () => {
            if (!document.hidden) reconcile(true);
        };
        document.addEventListener('visibilitychange', handleWake);
        window.addEventListener('focus', handleWake);
        return () => {
            document.removeEventListener('visibilitychange', handleWake);
            window.removeEventListener('focus', handleWake);
        };
    }, [reconcile]);

    // 主控端：应用本机音量；从控端：强制静音。
    useEffect(() => {
        const videoElement = videoRef.current;
        if (!videoElement) return;
        if (isMaster) {
            const muted = masterMuted || masterVolume === 0;
            videoElement.muted = muted;
            try {
                videoElement.volume = masterVolume;
            } catch {
                // 忽略。
            }
        } else {
            enforceSilence();
        }
    }, [isMaster, masterVolume, masterMuted, sourceKey, enforceSilence]);

    // 全屏只属于当前设备：只改变本地布局，不发送任何 WebSocket 消息，也不会同步给其他设备。
    useEffect(() => {
        const handleFullscreenChange = () => {
            const element = document.fullscreenElement || document.webkitFullscreenElement || null;
            setIsFullscreen(Boolean(element && element === playerRootRef.current));
        };
        document.addEventListener('fullscreenchange', handleFullscreenChange);
        document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
        return () => {
            document.removeEventListener('fullscreenchange', handleFullscreenChange);
            document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
        };
    }, []);

    const clearHideTimer = useCallback(() => {
        if (hideTimerRef.current) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
        }
    }, []);

    const showControls = useCallback(() => {
        setControlsVisible(true);
        clearHideTimer();
        if (!isFullscreenRef.current || controlsLockedRef.current) return;
        if (!stateRef.current?.isPlaying || blockedRef.current || activeErrorRef.current) return;
        hideTimerRef.current = window.setTimeout(() => {
            hideTimerRef.current = null;
            if (
                isFullscreenRef.current &&
                !controlsLockedRef.current &&
                stateRef.current?.isPlaying &&
                !blockedRef.current &&
                !activeErrorRef.current &&
                !scrubbingRef.current
            ) {
                setControlsVisible(false);
            }
        }, CONTROLS_HIDE_DELAY_MS);
    }, [clearHideTimer]);

    // 进入全屏后开始计时；退出全屏时恢复并清理计时器。
    useEffect(() => {
        if (!isFullscreen) {
            clearHideTimer();
            setControlsVisible(true);
            return undefined;
        }
        showControls();
        return clearHideTimer;
    }, [isFullscreen, clearHideTimer, showControls]);

    // 暂停、出错或锁定时状态栏保持显示；播放中且未锁定时自动淡出。
    useEffect(() => {
        if (!isFullscreen) return;
        if (controlsLocked || !isPlaying || activeError || autoplayBlocked) {
            clearHideTimer();
            setControlsVisible(true);
            return;
        }
        showControls();
    }, [isFullscreen, controlsLocked, isPlaying, activeError, autoplayBlocked, clearHideTimer, showControls]);

    // 全屏下鼠标移动、触摸或按键时显示状态栏并重新开始自动隐藏计时。
    useEffect(() => {
        if (!isFullscreen) return undefined;
        const handleActivity = () => showControls();
        document.addEventListener('pointermove', handleActivity, { passive: true });
        document.addEventListener('pointerdown', handleActivity, { passive: true });
        document.addEventListener('touchstart', handleActivity, { passive: true });
        document.addEventListener('keydown', handleActivity);
        return () => {
            document.removeEventListener('pointermove', handleActivity);
            document.removeEventListener('pointerdown', handleActivity);
            document.removeEventListener('touchstart', handleActivity);
            document.removeEventListener('keydown', handleActivity);
        };
    }, [isFullscreen, showControls]);

    useEffect(() => clearHideTimer, [clearHideTimer]);

    const handleLoadedMetadata = () => {
        const videoElement = videoRef.current;
        const currentId = stateRef.current?.video?.id || null;
        if (!videoElement || !currentId || !sourceKey || videoId !== currentId) return;

        setReadySourceKey(sourceKey);
        const duration = Number(videoElement.duration);
        if (Number.isFinite(duration) && duration > 0) {
            setLocalDuration(duration);
            sendControlRef.current?.({ action: 'report-duration', videoId: currentId, duration });
        }
        setBuffering(false);
        reconcile(true);
    };

    const handleCanPlay = () => {
        setBuffering(false);
    };

    const handlePlaying = () => {
        setBuffering(false);
        updateBlocked(false);
        enforceSilence();
    };

    const handleWaiting = () => {
        if (stateRef.current?.isPlaying) setBuffering(true);
        enforceSilence();
    };

    const handleEnded = () => {
        const currentState = stateRef.current;
        if (!currentState?.isPlaying || !currentState.video) return;
        if (endedSentRef.current === currentState.video.id) return;
        endedSentRef.current = currentState.video.id;
        sendControlRef.current?.({ action: 'ended', videoId: currentState.video.id });
    };

    const handleMediaError = () => {
        const videoElement = videoRef.current;
        const currentId = stateRef.current?.video?.id || null;
        if (!currentId) return;
        setMediaError({
            videoId: currentId,
            code: videoElement?.error?.code ?? 0,
            message: videoElement?.error?.message || '',
        });
        setBuffering(false);
        updateBlocked(false);
    };

    const handleRetryLoad = () => {
        const videoElement = videoRef.current;
        if (!videoElement) return;
        setMediaError(null);
        setReadySourceKey(null);
        setLocalDuration(0);
        setBuffering(false);
        updateBlocked(false);
        try {
            videoElement.load();
        } catch {
            // 忽略。
        }
    };

    const handleUnlockClick = () => {
        const videoElement = videoRef.current;
        const currentState = stateRef.current;
        if (!videoElement || !currentState?.video) return;
        if (videoElement.readyState >= 1) {
            const target = expectedPosition(currentState, getServerNowRef.current?.() ?? Date.now());
            try {
                videoElement.currentTime = target;
            } catch {
                // 忽略。
            }
        }
        void tryPlay();
    };

    const togglePlayback = () => {
        if (!stateRef.current?.video) return;
        if (!connectedRef.current) return;
        sendControlRef.current?.({ action: stateRef.current.isPlaying ? 'pause' : 'play' });
    };

    const handleScrubChange = (value) => {
        if (!state?.video) return;
        scrubbingRef.current = true;
        setScrubValue(value);
    };

    const handleScrubComplete = (value) => {
        if (!state?.video) return;
        scrubbingRef.current = false;
        setScrubValue(null);
        displayTimeRef.current = value;
        setDisplayTime(value);
        sendControlRef.current?.({ action: 'seek', position: value });
        showControls();
    };

    const handleVolumeChange = (value) => {
        setMasterVolume(value);
        setMasterMuted(value === 0);
    };

    const toggleMute = () => {
        if (masterMuted || masterVolume === 0) {
            setMasterMuted(false);
            if (masterVolume < 0.05) setMasterVolume(0.6);
        } else {
            setMasterMuted(true);
        }
    };

    const toggleFullscreen = async () => {
        const playerRoot = playerRootRef.current;
        if (!playerRoot) return;
        const activeFullscreenElement = document.fullscreenElement || document.webkitFullscreenElement || null;
        try {
            if (activeFullscreenElement) {
                if (typeof document.exitFullscreen === 'function') {
                    await document.exitFullscreen();
                } else if (typeof document.webkitExitFullscreen === 'function') {
                    document.webkitExitFullscreen();
                }
                setIsFullscreen(false);
                return;
            }
            if (typeof playerRoot.requestFullscreen === 'function') {
                await playerRoot.requestFullscreen();
                setIsFullscreen(true);
            } else if (typeof playerRoot.webkitRequestFullscreen === 'function') {
                playerRoot.webkitRequestFullscreen();
                setIsFullscreen(true);
            }
        } catch {
            message.warning('浏览器没有允许进入全屏，请检查全屏权限后重试');
        }
    };

    const toggleControlsLock = () => {
        setControlsLocked((locked) => !locked);
    };

    const knownDuration = Math.max(
        Number.isFinite(localDuration) ? localDuration : 0,
        Number.isFinite(state?.duration) ? state.duration : 0,
    );
    const canControl = Boolean(state?.video) && connected;
    const canSeek = canControl && knownDuration > 0;
    const sliderMax = knownDuration > 0 ? knownDuration : 1;
    const currentSliderValue =
        knownDuration > 0 ? Math.min(Math.max(scrubValue !== null ? scrubValue : displayTime, 0), knownDuration) : 0;
    const currentTimeLabel = formatTime(scrubValue !== null ? scrubValue : displayTime);
    const totalTimeLabel = knownDuration > 0 ? formatTime(knownDuration) : '--:--';
    const audioIsMuted = masterMuted || masterVolume === 0;
    const playerClassName = `sync-player${isFullscreen && !controlsVisible ? ' sync-player--controls-hidden' : ''}`;
    const videoClassName = `stage-video${mirrorHorizontal ? ' stage-video--mirror-horizontal' : ''}${
        mirrorVertical ? ' stage-video--mirror-vertical' : ''
    }`;

    return (
        <Flex ref={playerRootRef} vertical gap={12} className={playerClassName}>
            <Flex align="center" justify="center" className="stage">
                {video && sourceUrl ? (
                    <video
                        key={`${videoId}:${sourceUrl}`}
                        ref={videoRef}
                        className={videoClassName}
                        src={sourceUrl}
                        playsInline
                        preload="auto"
                        muted={isMaster ? audioIsMuted : true}
                        onLoadedMetadata={handleLoadedMetadata}
                        onCanPlay={handleCanPlay}
                        onPlaying={handlePlaying}
                        onWaiting={handleWaiting}
                        onEnded={handleEnded}
                        onError={handleMediaError}
                        onPlay={enforceSilence}
                    />
                ) : !video ? (
                    <Flex vertical align="center" gap={8} className="stage-empty">
                        <VideoCameraOutlined className="stage-empty-icon" />
                        <span className="stage-empty-title">
                            {isMaster ? '还没有选择影片' : '等待主控选择影片'}
                        </span>
                        <span className="stage-empty-text">
                            {isMaster
                                ? '在“影片库”中选择或上传一个视频，它会立即出现在所有从控的屏幕上。'
                                : '你已成功加入房间，主控选片后，画面会自动出现在这里并保持同步。'}
                        </span>
                    </Flex>
                ) : null}

                {isDownloadingSource && (
                    <Flex
                        vertical
                        align="center"
                        justify="center"
                        gap={8}
                        className="stage-overlay stage-overlay--soft"
                    >
                        <Spin size="large" />
                        <div className="stage-overlay-title">正在下载影片到本机…</div>
                        <div className="stage-overlay-text">
                            {sourceProgress !== null
                                ? `已完成 ${Math.round(sourceProgress * 100)}%，下载完成后自动对齐进度并播放。`
                                : '从控端会先完整下载影片，播放时不再需要网络缓冲。'}
                        </div>
                    </Flex>
                )}

                {isSourceError && (
                    <Flex
                        vertical
                        align="center"
                        justify="center"
                        gap={8}
                        className="stage-overlay stage-overlay--error"
                    >
                        <ExclamationCircleOutlined className="stage-overlay-icon" />
                        <div className="stage-overlay-title">影片下载失败</div>
                        <div className="stage-overlay-text">
                            {sourceInfo?.message
                                ? `下载影片时出错：${sourceInfo.message}。请检查与中心服务器的连接后重试。`
                                : '无法把影片完整下载到本机，请检查与中心服务器的连接。'}
                        </div>
                        {onRetrySource && (
                            <Button icon={<ReloadOutlined />} onClick={() => onRetrySource(video)}>
                                重新下载
                            </Button>
                        )}
                    </Flex>
                )}

                {video && sourceUrl && !isReady && !activeError && (
                    <Flex
                        vertical
                        align="center"
                        justify="center"
                        gap={8}
                        className="stage-overlay stage-overlay--soft"
                    >
                        <Spin size="large" />
                        <div className="stage-overlay-title">正在加载视频…</div>
                    </Flex>
                )}

                {video && isReady && buffering && isPlaying && !activeError && !autoplayBlocked && (
                    <Flex
                        vertical
                        align="center"
                        justify="center"
                        gap={8}
                        className="stage-overlay stage-overlay--soft"
                    >
                        <Spin />
                        <div className="stage-overlay-title">
                            {resolveVideoSource ? '正在对齐播放进度…' : '缓冲中，正在追赶同步进度…'}
                        </div>
                    </Flex>
                )}

                {video && activeError && (
                    <Flex
                        vertical
                        align="center"
                        justify="center"
                        gap={8}
                        className="stage-overlay stage-overlay--error"
                    >
                        <ExclamationCircleOutlined className="stage-overlay-icon" />
                        <div className="stage-overlay-title">无法播放这个视频</div>
                        <div className="stage-overlay-text">{describeMediaError(activeError)}</div>
                        <Button icon={<ReloadOutlined />} onClick={handleRetryLoad}>
                            重新加载
                        </Button>
                    </Flex>
                )}

                {video && isReady && isPlaying && autoplayBlocked && !activeError && (
                    <Flex
                        vertical
                        align="center"
                        justify="center"
                        gap={8}
                        className="stage-overlay stage-overlay--unlock"
                    >
                        <div className="stage-overlay-title">需要点击一下才能开始播放</div>
                        <div className="stage-overlay-text">
                            {isMaster
                                ? '浏览器要求先与页面交互，才允许播放声音。'
                                : '点击后继续同步播放。'}
                        </div>
                        <Button type="primary" size="large" icon={<CaretRightOutlined />} onClick={handleUnlockClick}>
                            点击继续播放
                        </Button>
                    </Flex>
                )}
            </Flex>

            <Flex vertical gap={8} className="player-controls">
                <Flex justify="space-between" align="center" wrap gap={8}>
                    <Flex align="center" wrap gap={8}>
                        <Button
                            type="primary"
                            size="large"
                            icon={isPlaying ? <PauseOutlined /> : <CaretRightOutlined />}
                            disabled={!canControl}
                            onClick={togglePlayback}
                        >
                            {isPlaying ? '暂停' : '播放'}
                        </Button>
                        <Text>
                            {currentTimeLabel} / {totalTimeLabel}
                        </Text>
                        {fullscreenSupported && (
                            <Tooltip title={isFullscreen ? '退出全屏' : '全屏'}>
                                <Button
                                    shape="circle"
                                    icon={isFullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                                    onClick={toggleFullscreen}
                                    disabled={!video}
                                    aria-label={isFullscreen ? '退出全屏' : '全屏'}
                                />
                            </Tooltip>
                        )}
                        <Tooltip title={controlsLocked ? '解锁状态栏' : '锁定状态栏（全屏下保持显示）'}>
                            <Button
                                type={controlsLocked ? 'primary' : 'default'}
                                shape="circle"
                                icon={controlsLocked ? <LockOutlined /> : <UnlockOutlined />}
                                onClick={toggleControlsLock}
                                aria-label={controlsLocked ? '解锁状态栏' : '锁定状态栏'}
                            />
                        </Tooltip>
                        <Tooltip title={mirrorHorizontal ? '关闭左右镜像' : '开启左右镜像'}>
                            <Button
                                type={mirrorHorizontal ? 'primary' : 'default'}
                                shape="circle"
                                icon={<SwapOutlined />}
                                onClick={() => setMirrorHorizontal((value) => !value)}
                                disabled={!video}
                                aria-label="左右镜像"
                                aria-pressed={mirrorHorizontal}
                            />
                        </Tooltip>
                        <Tooltip title={mirrorVertical ? '关闭上下镜像' : '开启上下镜像'}>
                            <Button
                                type={mirrorVertical ? 'primary' : 'default'}
                                shape="circle"
                                icon={<SwapOutlined rotate={90} />}
                                onClick={() => setMirrorVertical((value) => !value)}
                                disabled={!video}
                                aria-label="上下镜像"
                                aria-pressed={mirrorVertical}
                            />
                        </Tooltip>
                    </Flex>

                    <Flex align="center" wrap gap={8}>
                        {isMaster ? (
                            <>
                                <Text>主控声音</Text>
                                <Tooltip title={audioIsMuted ? '打开主控声音' : '静音主控声音'}>
                                    <Button
                                        shape="circle"
                                        icon={audioIsMuted ? <MutedOutlined /> : <SoundOutlined />}
                                        onClick={toggleMute}
                                        aria-label={audioIsMuted ? '打开主控声音' : '静音主控声音'}
                                    />
                                </Tooltip>
                                <Slider
                                    className="volume-slider"
                                    min={0}
                                    max={1}
                                    step={0.05}
                                    value={audioIsMuted ? 0 : masterVolume}
                                    onChange={handleVolumeChange}
                                    tooltip={{ formatter: (value) => `${Math.round(Number(value) * 100)}%` }}
                                    aria-label="主控音量"
                                />
                            </>
                        ) : (
                            <Text>
                                <MutedOutlined /> 从控已静音，仅同步画面
                            </Text>
                        )}
                    </Flex>
                </Flex>

                <Slider
                    min={0}
                    max={sliderMax}
                    step={0.1}
                    value={currentSliderValue}
                    disabled={!canSeek}
                    onChange={handleScrubChange}
                    onChangeComplete={handleScrubComplete}
                    tooltip={{ formatter: (value) => formatTime(Number(value)) }}
                    aria-label="播放进度"
                />
            </Flex>
        </Flex>
    );
}
