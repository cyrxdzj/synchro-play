import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, App as AntdApp, Button, Flex, Popconfirm, Progress, Result, Spin, Tag } from 'antd';
import {
    DisconnectOutlined,
    LogoutOutlined,
    MutedOutlined,
    ReloadOutlined,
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
        <PageFrame navActive="slave" onNavigate={handleTitleNavigate}>
            <Card>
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
            <PageFrame navActive="slave" onNavigate={handleTitleNavigate}>
                <Card>
                    <Flex vertical align="center" gap={12}>
                        <Spin size="large" />
                        <Text type="h4">
                            {status === 'reconnecting' ? '正在重新连接中心服务器…' : `正在加入房间 ${roomCode}…`}
                        </Text>
                        <Text>
                            {status === 'reconnecting'
                                ? '连接恢复后会自动读取房间里的影片和播放状态。'
                                : '正在连接中心服务器并读取房间状态'}
                        </Text>
                    </Flex>
                </Card>
            </PageFrame>
        );
    }

    const video = state.video || null;
    const isPlaying = Boolean(state.isPlaying);
    const masterOnline = Boolean(presence?.masterOnline);
    const connected = status === 'open';
    const cacheType = cacheStats.failed > 0 ? 'error' : cacheStats.ready === cacheStats.total ? 'success' : 'info';
    const cacheMessage =
        cacheStats.total === 0
            ? ''
            : cacheStats.failed > 0
              ? `有 ${cacheStats.failed} 部影片下载失败`
              : cacheStats.ready === cacheStats.total
                ? `全部 ${cacheStats.total} 部影片已下载到本机`
                : `正在下载全部影片 ${cacheStats.ready}/${cacheStats.total}`;

    return (
        <PageFrame navActive="slave" onNavigate={handleTitleNavigate}>
            {status === 'reconnecting' && (
                <Alert
                    type="warning"
                    showIcon
                    message="与中心服务器的连接中断，正在自动重连…画面会按最后一次同步状态继续播放。"
                />
            )}
            {status !== 'reconnecting' && !masterOnline && (
                <Alert
                    type="warning"
                    showIcon
                    message="主控暂时离线，正在等待主控重新连接。你仍然可以暂停、播放或调整进度。"
                />
            )}

            {cacheStats.total > 0 && (
                <Alert
                    type={cacheType}
                    showIcon
                    message={cacheMessage}
                    description={
                        <Flex vertical gap={4}>
                            <Text>
                                {cacheStats.failed > 0
                                    ? '当前影片也可以在播放器里单独重新下载，其余影片可点击右侧按钮重试。'
                                    : cacheStats.ready === cacheStats.total
                                      ? '完整缓存已就绪，播放、暂停和拖动进度都只读本机数据，不再需要网络缓冲。'
                                      : '完整下载后播放更稳定；主控当前选中的影片会优先下载。'}
                            </Text>
                            {cacheStats.failed === 0 &&
                                cacheStats.ready !== cacheStats.total &&
                                cacheStats.progress !== null && (
                                    <Progress
                                        percent={Math.round(cacheStats.progress * 100)}
                                        size="small"
                                        showInfo={false}
                                    />
                                )}
                        </Flex>
                    }
                    action={
                        cacheStats.failed > 0 ? (
                            <Button size="small" icon={<ReloadOutlined />} onClick={retryFailed}>
                                重试下载
                            </Button>
                        ) : undefined
                    }
                />
            )}

            <Card>
                <Flex vertical gap={12}>
                    <Flex justify="space-between" align="flex-start" wrap gap={8}>
                        <Flex vertical gap={0}>
                            <Text type="h4">房间 {roomCode} · 从控端</Text>
                            <Text type="h3">{video?.title || '等待主控选择影片'}</Text>
                        </Flex>
                        <Flex align="center" wrap gap={4}>
                            <RoleTag role="slave" />
                            <ConnectionTag status={status} />
                            <Tag
                                color={masterOnline ? 'green' : 'orange'}
                                icon={masterOnline ? <WifiOutlined /> : <DisconnectOutlined />}
                            >
                                {masterOnline ? '主控在线' : '主控离线'}
                            </Tag>
                            {video && (
                                <Tag color={isPlaying ? 'green' : 'default'}>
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
                                <Button icon={<LogoutOutlined />}>离开房间</Button>
                            </Popconfirm>
                        </Flex>
                    </Flex>

                    <SyncPlayer
                        state={state}
                        getServerNow={getServerNow}
                        sendControl={sendControl}
                        isMaster={false}
                        connected={connected}
                        resolveVideoSource={getVideoSource}
                        onRetrySource={retryVideo}
                    />

                    <Flex align="center" gap={8}>
                        <MutedOutlined />
                        <Text>从控端只同步画面、不输出声音，也没有音量控件。需要声音请使用主控设备。</Text>
                    </Flex>
                </Flex>
            </Card>
        </PageFrame>
    );
}
