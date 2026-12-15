import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { App as AntdApp, Button, Popconfirm, Result, Spin, Tag } from 'antd';
import {
    CheckCircleFilled,
    CloudDownloadOutlined,
    DisconnectOutlined,
    ExclamationCircleOutlined,
    LoadingOutlined,
    LogoutOutlined,
    MutedOutlined,
    ReloadOutlined,
    SyncOutlined,
    WifiOutlined,
} from '@ant-design/icons';
import { Card, Text } from '@cyrxdzj/cyrx-design';

import PageFrame from '../components/PageFrame.jsx';
import SyncPlayer from '../components/SyncPlayer.jsx';
import { ConnectionTag, RoleTag } from '../components/StatusTags.jsx';
import { isValidRoomCode, normalizeRoomCode } from '../lib/playback.js';
import { clearStoredRoomId } from '../lib/roomStore.js';
import { navigateFromTitle } from '../lib/titleNav.js';
import { useRoomSocket } from '../lib/useRoomSocket.js';
import { useVideoCache } from '../lib/useVideoCache.js';

export default function SlaveRoomPage() {
    const { code: rawCode } = useParams();
    const navigate = useNavigate();
    const { message, modal } = AntdApp.useApp();

    const roomCode = normalizeRoomCode(rawCode);
    const codeIsValid = isValidRoomCode(roomCode);

    const { state, presence, status, fatalError, notice, libraryVersion, sendControl, getServerNow } =
        useRoomSocket({
            roomId: codeIsValid ? roomCode : null,
            role: 'slave',
        });

    const {
        getVideoSource,
        retryVideo,
        retryFailed,
        stats: cacheStats,
    } = useVideoCache({
        enabled: codeIsValid && Boolean(state) && !fatalError,
        libraryVersion,
        priorityVideo: state?.video || null,
    });

    useEffect(() => {
        if (notice) message.error(notice.message);
    }, [notice, message]);

    const handleTitleNavigate = (key) => {
        if (!state || fatalError) {
            navigateFromTitle(navigate, key);
            return;
        }
        modal.confirm({
            title: key === 'master' ? '离开房间并前往主控端？' : '离开这个房间？',
            content: '离开后需要重新输入连接码或扫码加入，本机将停止同步播放。',
            okText: '离开房间',
            okButtonProps: { danger: true },
            cancelText: '留在房间',
            onOk: () => {
                if (key === 'master') {
                    clearStoredRoomId();
                    navigate('/master');
                    return;
                }
                if (key === 'slave') {
                    navigate('/slave');
                    return;
                }
                navigate('/');
            },
        });
    };

    const renderResult = ({ title, subTitle }) => (
        <PageFrame
            navActive="slave"
            onNavigate={handleTitleNavigate}
            shellClassName="page-shell page-shell--narrow"
        >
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
                    title={title}
                    subTitle={subTitle}
                    extra={[
                        <Button key="entry" type="primary" onClick={() => navigate('/slave')}>
                            重新输入连接码
                        </Button>,
                        <Button key="home" onClick={() => navigate('/')}>
                            返回首页
                        </Button>,
                    ]}
                />
            </Card>
        </PageFrame>
    );

    if (!codeIsValid) {
        return renderResult({
            title: '连接码格式不正确',
            subTitle: '连接码由 6 位字母或数字组成，请重新输入或扫描主控端屏幕上的二维码。',
        });
    }

    if (fatalError) {
        if (fatalError.code === 'ROOM_NOT_FOUND') {
            return renderResult({
                title: '没有找到这个房间',
                subTitle: '连接码可能输入有误，或者主控已经结束了放映。请核对主控屏幕上的连接码后重试。',
            });
        }
        return renderResult({
            title: '房间已关闭',
            subTitle: fatalError.message || '主控已经结束房间，请让主控重新创建房间后再加入。',
        });
    }

    if (!state) {
        return (
            <PageFrame
                navActive="slave"
                onNavigate={handleTitleNavigate}
                shellClassName="page-shell page-shell--narrow"
            >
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
                            {status === 'reconnecting' ? '正在重新连接中心服务器…' : `正在加入房间 ${roomCode}…`}
                        </Text>
                        <div className="center-state-text">
                            {status === 'reconnecting'
                                ? '连接恢复后会自动读取房间里的影片和播放状态。'
                                : '正在连接中心服务器并读取房间状态'}
                        </div>
                    </div>
                </Card>
            </PageFrame>
        );
    }

    const video = state.video || null;
    const isPlaying = Boolean(state.isPlaying);
    const masterOnline = Boolean(presence?.masterOnline);
    const connected = status === 'open';

    return (
        <PageFrame navActive="slave" onNavigate={handleTitleNavigate} shellClassName="page-shell page-shell--room">
            <div className="slave-room">
                {status === 'reconnecting' && (
                    <div className="room-banner" role="status">
                        <LoadingOutlined spin />
                        与中心服务器的连接中断，正在自动重连…画面会按最后一次同步状态继续播放。
                    </div>
                )}
                {status !== 'reconnecting' && !masterOnline && (
                    <div className="room-banner" role="status">
                        <DisconnectOutlined />
                        主控暂时离线，正在等待主控重新连接。你仍然可以暂停、播放或调整进度。
                    </div>
                )}

                {cacheStats.total > 0 && (
                    <div
                        className={`cache-status ${
                            cacheStats.failed > 0
                                ? 'cache-status--error'
                                : cacheStats.ready === cacheStats.total
                                  ? 'cache-status--ready'
                                  : 'cache-status--loading'
                        }`}
                        role="status"
                    >
                        <span className="cache-status-icon">
                            {cacheStats.failed > 0 ? (
                                <ExclamationCircleOutlined />
                            ) : cacheStats.ready === cacheStats.total ? (
                                <CheckCircleFilled />
                            ) : (
                                <CloudDownloadOutlined />
                            )}
                        </span>
                        <span className="cache-status-copy">
                            <strong>
                                {cacheStats.failed > 0
                                    ? `有 ${cacheStats.failed} 部影片下载失败`
                                    : cacheStats.ready === cacheStats.total
                                      ? `全部 ${cacheStats.total} 部影片已下载到本机`
                                      : `正在下载全部影片 ${cacheStats.ready}/${cacheStats.total}`}
                            </strong>
                            <small>
                                {cacheStats.failed > 0
                                    ? '当前影片也可以在播放器里单独重新下载；其余影片请点击右侧按钮重试。'
                                    : cacheStats.ready === cacheStats.total
                                      ? '完整缓存已就绪，播放、暂停和拖动进度都只读本机数据，不再需要网络缓冲。'
                                      : '完整下载后播放更稳定；主控当前选中的影片会优先下载。'}
                            </small>
                            {cacheStats.failed === 0 &&
                                cacheStats.ready !== cacheStats.total &&
                                cacheStats.progress !== null && (
                                    <span className="cache-status-progress" aria-hidden="true">
                                        <span style={{ width: `${Math.round(cacheStats.progress * 100)}%` }} />
                                    </span>
                                )}
                        </span>
                        {cacheStats.failed > 0 && (
                            <Button size="small" icon={<ReloadOutlined />} onClick={retryFailed}>
                                重试下载
                            </Button>
                        )}
                    </div>
                )}

                <Card
                    simple_mode
                    custom_style={{
                        padding: 'clamp(14px, 2vw, 24px)',
                        borderRadius: '28px',
                    }}
                >
                    <div className="player-head">
                        <div className="player-head-copy">
                            <div className="eyebrow">房间 {roomCode} · 从控端</div>
                            <Text
                                type="h3"
                                bold
                                custom_style={{
                                    display: 'block',
                                    fontSize: 'clamp(20px, 2.2vw, 30px)',
                                    lineHeight: 1.3,
                                }}
                            >
                                {video?.title || '等待主控选择影片'}
                            </Text>
                        </div>
                        <div className="player-head-tags">
                            <RoleTag role="slave" />
                            <ConnectionTag status={status} />
                            <Tag
                                color={masterOnline ? 'success' : 'warning'}
                                icon={masterOnline ? <WifiOutlined /> : <DisconnectOutlined />}
                                className="status-tag"
                            >
                                {masterOnline ? '主控在线' : '主控离线'}
                            </Tag>
                            {video && (
                                <Tag color={isPlaying ? 'green' : 'default'} className="status-tag">
                                    {isPlaying ? '播放中' : '已暂停'}
                                </Tag>
                            )}
                            <Popconfirm
                                title="离开这个房间？"
                                description="离开后需要重新输入连接码或扫码加入。"
                                okText="离开"
                                cancelText="取消"
                                onConfirm={() => navigate('/')}
                            >
                                <Button icon={<LogoutOutlined />} className="head-action-button">
                                    离开房间
                                </Button>
                            </Popconfirm>
                        </div>
                    </div>

                    <SyncPlayer
                        state={state}
                        getServerNow={getServerNow}
                        sendControl={sendControl}
                        isMaster={false}
                        connected={connected}
                        resolveVideoSource={getVideoSource}
                        onRetrySource={retryVideo}
                    />
                </Card>

                <div className="slave-notes">
                    <div className="slave-note">
                        <span className="slave-note-icon slave-note-icon--muted">
                            <MutedOutlined />
                        </span>
                        <span>
                            <strong>本机保持静音</strong>
                            <small>从控端只同步画面、不输出声音，也没有音量控件。需要声音请使用主控设备。</small>
                        </span>
                    </div>
                    <div className="slave-note">
                        <span className="slave-note-icon slave-note-icon--sync">
                            <SyncOutlined />
                        </span>
                        <span>
                            <strong>操作面向全体设备</strong>
                            <small>你在这里播放、暂停或拖动进度，房间内所有屏幕都会一起变化。</small>
                        </span>
                    </div>
                </div>
            </div>
        </PageFrame>
    );
}
