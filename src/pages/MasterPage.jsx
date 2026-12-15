import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntdApp, Button, Result, Spin, Tag, Tooltip } from 'antd';
import {
    CopyOutlined,
    DisconnectOutlined,
    LoadingOutlined,
    QrcodeOutlined,
    StopOutlined,
    TeamOutlined,
} from '@ant-design/icons';
import { Card, Image, Text } from '@cyrxdzj/cyrx-design';

import PageFrame from '../components/PageFrame.jsx';
import SyncPlayer from '../components/SyncPlayer.jsx';
import VideoLibrary from '../components/VideoLibrary.jsx';
import { ConnectionTag, RoleTag } from '../components/StatusTags.jsx';
import { closeRoom, createRoom, fetchVideos, getRoom } from '../lib/api.js';
import { clearStoredRoomId, loadStoredRoomId, storeRoomId } from '../lib/roomStore.js';
import { navigateFromTitle } from '../lib/titleNav.js';
import { useRoomSocket } from '../lib/useRoomSocket.js';

async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-1000px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const succeeded = document.execCommand('copy');
    textarea.remove();
    if (!succeeded) throw new Error('copy failed');
}

export default function MasterPage() {
    const navigate = useNavigate();
    const { message, modal } = AntdApp.useApp();

    const [roomInfo, setRoomInfo] = useState(null);
    const [roomLoading, setRoomLoading] = useState(true);
    const [roomError, setRoomError] = useState(null);
    const [bootNonce, setBootNonce] = useState(0);
    const [videos, setVideos] = useState([]);
    const [videosLoading, setVideosLoading] = useState(false);
    const [videosError, setVideosError] = useState(null);
    const [ending, setEnding] = useState(false);

    const {
        state,
        presence,
        status,
        fatalError,
        notice,
        joinUrl,
        libraryVersion,
        sendControl,
        getServerNow,
    } = useRoomSocket({ roomId: roomInfo?.id, role: 'master' });

    // 创建或恢复房间。刷新页面时会通过 sessionStorage 找回原来的房间，保证从控不掉线。
    useEffect(() => {
        let cancelled = false;

        async function boot() {
            setRoomLoading(true);
            setRoomError(null);
            setRoomInfo(null);
            try {
                const storedRoomId = loadStoredRoomId();
                let info = null;
                if (storedRoomId) {
                    try {
                        info = await getRoom(storedRoomId);
                    } catch (error) {
                        if (error?.status !== 404) throw error;
                    }
                }
                if (!info) info = await createRoom();
                if (cancelled) return;
                storeRoomId(info.id);
                setRoomInfo(info);
            } catch (error) {
                if (cancelled) return;
                setRoomError(error?.message || '无法创建放映房间，请检查中心服务器是否正在运行');
            } finally {
                if (!cancelled) setRoomLoading(false);
            }
        }

        boot();
        return () => {
            cancelled = true;
        };
    }, [bootNonce]);

    // 中心服务器重启或房间失效时，主控端自动创建一个新房间并刷新二维码。
    useEffect(() => {
        if (fatalError?.code === 'ROOM_NOT_FOUND' && roomInfo) {
            clearStoredRoomId();
            setBootNonce((value) => value + 1);
        }
    }, [fatalError, roomInfo]);

    // 操作被服务器拒绝等非致命错误，用轻提示告知主控。
    useEffect(() => {
        if (notice) message.error(notice.message);
    }, [notice, message]);

    const refreshVideos = useCallback(async () => {
        setVideosLoading(true);
        setVideosError(null);
        try {
            const list = await fetchVideos();
            setVideos(list);
        } catch (error) {
            setVideosError(error?.message || '读取影片库失败');
        } finally {
            setVideosLoading(false);
        }
    }, []);

    useEffect(() => {
        refreshVideos();
    }, [refreshVideos, libraryVersion]);

    const handleSelectVideo = (video) => {
        const sent = sendControl({ action: 'select-video', videoId: video.id });
        if (!sent) message.warning('尚未连接中心服务器，请稍候再试');
    };

    const handleCopyJoinUrl = async () => {
        const target = joinUrl || roomInfo?.joinUrl;
        if (!target) return;
        try {
            await copyText(target);
            message.success('加入链接已复制');
        } catch {
            message.info(`请手动复制加入链接：${target}`);
        }
    };

    const leaveRoomTo = async (targetPath) => {
        if (!roomInfo) {
            navigate(targetPath);
            return true;
        }
        try {
            await closeRoom(roomInfo.id);
        } catch (error) {
            if (error?.status !== 404) {
                message.error(error?.message || '结束房间失败，请重试');
                return false;
            }
        }
        clearStoredRoomId();
        navigate(targetPath);
        return true;
    };

    // 活跃的主控房间不允许通过标题栏直接离开；先确认结束房间，避免从控莫名其妙掉线。
    const handleTitleNavigate = (key) => {
        const hasActiveRoom = Boolean(roomInfo) && !roomLoading && !roomError && !fatalError;
        if (!hasActiveRoom) {
            navigateFromTitle(navigate, key);
            return;
        }
        const targetPath = key === 'slave' ? '/slave' : '/';
        modal.confirm({
            title: key === 'slave' ? '结束房间并前往从控端？' : '结束房间并返回首页？',
            content: '离开主控端会结束当前放映房间，所有从控都会被断开连接，房间码和二维码立即失效。',
            okText: '结束房间并离开',
            okButtonProps: { danger: true },
            cancelText: '留在房间',
            onOk: async () => {
                setEnding(true);
                const done = await leaveRoomTo(targetPath);
                if (!done) setEnding(false);
            },
        });
    };

    const requestEndRoom = () => {
        if (!roomInfo) return;
        modal.confirm({
            title: '结束这个放映房间？',
            content: '所有从控设备会被断开连接，房间码和二维码将立即失效。',
            okText: '结束房间',
            okButtonProps: { danger: true },
            cancelText: '取消',
            onOk: async () => {
                setEnding(true);
                const done = await leaveRoomTo('/');
                if (!done) setEnding(false);
            },
        });
    };

    if (roomLoading || (fatalError?.code === 'ROOM_NOT_FOUND' && roomInfo)) {
        return (
            <PageFrame navActive="master" onNavigate={handleTitleNavigate}>
                <Card
                    simple_mode
                    custom_style={{
                        padding: 'clamp(24px, 4vw, 48px)',
                        borderRadius: '30px',
                    }}
                >
                    <div className="center-state">
                        <Spin size="large" />
                        <Text type="h4" bold>
                            正在创建放映房间…
                        </Text>
                        <div className="center-state-text">正在连接 Express 中心服务器</div>
                    </div>
                </Card>
            </PageFrame>
        );
    }

    if (!roomInfo) {
        return (
            <PageFrame navActive="master" onNavigate={handleTitleNavigate}>
                <Card
                    simple_mode
                    custom_style={{
                        padding: 'clamp(22px, 3vw, 40px)',
                        borderRadius: '30px',
                    }}
                >
                    <Result
                        status="error"
                        title="无法连接中心服务器"
                        subTitle={roomError || '创建放映房间失败，请确认服务器正在运行后重试。'}
                        extra={[
                            <Button
                                key="retry"
                                type="primary"
                                icon={<LoadingOutlined />}
                                onClick={() => setBootNonce((value) => value + 1)}
                            >
                                重新尝试
                            </Button>,
                            <Button key="home" onClick={() => navigate('/')}>
                                返回首页
                            </Button>,
                        ]}
                    />
                </Card>
            </PageFrame>
        );
    }

    if (fatalError && fatalError.code !== 'ROOM_NOT_FOUND') {
        const replaced = fatalError.code === 'MASTER_REPLACED';
        return (
            <PageFrame navActive="master" onNavigate={handleTitleNavigate}>
                <Card
                    simple_mode
                    custom_style={{
                        padding: 'clamp(22px, 3vw, 40px)',
                        borderRadius: '30px',
                    }}
                >
                    <Result
                        status="warning"
                        icon={<DisconnectOutlined />}
                        title={replaced ? '这个房间已在另一个主控页面打开' : '放映房间已结束'}
                        subTitle={
                            replaced
                                ? '同一个房间同时只能由一个主控页面控制。可以重新创建一个新房间，让从控重新加入。'
                                : fatalError.message || '房间已经关闭，请创建一个新房间。'
                        }
                        extra={[
                            <Button
                                key="new"
                                type="primary"
                                onClick={() => {
                                    clearStoredRoomId();
                                    setBootNonce((value) => value + 1);
                                }}
                            >
                                创建新房间
                            </Button>,
                            <Button key="home" onClick={() => navigate('/')}>
                                返回首页
                            </Button>,
                        ]}
                    />
                </Card>
            </PageFrame>
        );
    }

    const currentVideo = state?.video || null;
    const isPlaying = Boolean(state?.isPlaying);
    const connected = status === 'open';
    const slaveCount = presence?.slaveCount ?? 0;
    const displayJoinUrl = joinUrl || roomInfo.joinUrl;

    return (
        <PageFrame navActive="master" onNavigate={handleTitleNavigate}>
            <div className="master-grid">
                <main className="master-main">
                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(14px, 2vw, 22px)',
                            borderRadius: '28px',
                        }}
                    >
                        <div className="player-head">
                            <div className="player-head-copy">
                                <div className="eyebrow">{currentVideo ? '正在放映' : '等待选片'}</div>
                                <Text
                                    type="h3"
                                    bold
                                    custom_style={{
                                        display: 'block',
                                        fontSize: 'clamp(20px, 2.2vw, 30px)',
                                        lineHeight: 1.3,
                                    }}
                                >
                                    {currentVideo?.title || '尚未选择影片'}
                                </Text>
                            </div>
                            <div className="player-head-tags">
                                <RoleTag role="master" />
                                <ConnectionTag status={status} />
                                {currentVideo && (
                                    <Tag color={isPlaying ? 'green' : 'default'} className="status-tag">
                                        {isPlaying ? '播放中' : '已暂停'}
                                    </Tag>
                                )}
                                <Button
                                    danger
                                    icon={<StopOutlined />}
                                    onClick={requestEndRoom}
                                    loading={ending}
                                    className="head-action-button"
                                >
                                    结束房间
                                </Button>
                            </div>
                        </div>

                        <SyncPlayer
                            state={state}
                            getServerNow={getServerNow}
                            sendControl={sendControl}
                            isMaster
                            connected={connected}
                        />

                        <div className="player-footnote">
                            房间里的所有设备都可以暂停、播放和调整进度；只有主控本机会输出声音。
                        </div>
                    </Card>
                </main>

                <aside className="master-side">
                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(16px, 2vw, 24px)',
                            borderRadius: '26px',
                        }}
                    >
                        <div className="section-head">
                            <div>
                                <div className="eyebrow">邀请从控</div>
                                <Text type="h4" bold>
                                    扫码或输入连接码
                                </Text>
                            </div>
                            <span className="section-head-icon">
                                <QrcodeOutlined />
                            </span>
                        </div>

                        <div className="join-body">
                            <div className="qr-wrap qr-wrap--compact">
                                <Image
                                    src={roomInfo.qrUrl}
                                    fill_width
                                    alt={`加入房间 ${roomInfo.id} 的二维码`}
                                />
                            </div>

                            <div className="join-info">
                                <div className="room-code-block room-code-block--compact">
                                    <span className="room-code-label">连接码</span>
                                    <span className="room-code-value">{roomInfo.id}</span>
                                </div>

                                <div className="join-url-row">
                                    <span className="join-url" title={displayJoinUrl}>
                                        {displayJoinUrl}
                                    </span>
                                    <Tooltip title="复制加入链接">
                                        <Button
                                            type="text"
                                            shape="circle"
                                            icon={<CopyOutlined />}
                                            onClick={handleCopyJoinUrl}
                                            aria-label="复制加入链接"
                                        />
                                    </Tooltip>
                                </div>

                                <div className="presence-row presence-row--start">
                                    <Tag
                                        color={slaveCount > 0 ? 'blue' : 'default'}
                                        icon={<TeamOutlined />}
                                        className="presence-tag"
                                    >
                                        {slaveCount > 0 ? `已连接从控 ${slaveCount} 台` : '等待从控加入'}
                                    </Tag>
                                </div>
                            </div>
                        </div>

                        <div className="join-hint join-hint--compact">
                            二维码和链接由中心服务器生成 · 用手机相机或浏览器扫码加入 · 其他设备需与本机处于同一局域网
                        </div>
                    </Card>

                    <VideoLibrary
                        videos={videos}
                        loading={videosLoading}
                        error={videosError}
                        currentVideoId={currentVideo?.id || null}
                        onSelect={handleSelectVideo}
                        onRefresh={refreshVideos}
                        onUploaded={refreshVideos}
                        connected={connected}
                    />
                </aside>
            </div>
        </PageFrame>
    );
}
