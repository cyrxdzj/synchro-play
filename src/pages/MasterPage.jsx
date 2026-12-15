import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Alert,
    App as AntdApp,
    Button,
    Col,
    Flex,
    Image,
    Input,
    Result,
    Row,
    Select,
    Spin,
    Tag,
    Typography,
} from 'antd';
import {
    DisconnectOutlined,
    LoadingOutlined,
    QrcodeOutlined,
    StopOutlined,
    TeamOutlined,
} from '@ant-design/icons';
import { Card, Text } from '@cyrxdzj/cyrx-design';

import PageFrame from '../components/PageFrame.jsx';
import SyncPlayer from '../components/SyncPlayer.jsx';
import VideoLibrary from '../components/VideoLibrary.jsx';
import { ConnectionTag, RoleTag } from '../components/StatusTags.jsx';
import { closeRoom, createRoom, fetchNetworkInfo, fetchVideos, getRoom } from '../lib/api.js';
import { isValidIPv4 } from '../lib/network.js';
import { clearStoredRoomId, loadStoredRoomId, storeRoomId } from '../lib/roomStore.js';
import { navigateFromTitle } from '../lib/titleNav.js';
import { useRoomSocket } from '../lib/useRoomSocket.js';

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
    const [networkInfo, setNetworkInfo] = useState(null);
    const [qrHostSelection, setQrHostSelection] = useState('auto');
    const [manualHost, setManualHost] = useState('');
    const [manualHostError, setManualHostError] = useState('');
    const [qrHostLoading, setQrHostLoading] = useState(false);

    const {
        state,
        presence,
        status,
        fatalError,
        notice,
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
            setQrHostSelection('auto');
            setManualHost('');
            setManualHostError('');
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

    // 获取本机网卡 IPv4 列表，供修改二维码 IP 时选择。
    useEffect(() => {
        let cancelled = false;
        fetchNetworkInfo()
            .then((info) => {
                if (!cancelled) setNetworkInfo(info);
            })
            .catch(() => {
                // 获取失败时仍可手动指定 IP。
            });
        return () => {
            cancelled = true;
        };
    }, []);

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

    const qrHostOptions = useMemo(() => {
        const addresses = networkInfo?.addresses || [];
        return [
            { value: 'auto', label: '自动选择（推荐）' },
            ...addresses.map((item) => ({
                value: item.address,
                label: `${item.address}${item.name ? ` · ${item.name}` : ''}${item.recommended ? '（推荐）' : ''}`,
            })),
            { value: 'manual', label: '手动指定 IP 地址' },
        ];
    }, [networkInfo]);

    // 修改二维码使用的 IP：服务器统一生成加入链接和二维码，主控只保存并展示结果。
    const applyQrHost = async (host, selection) => {
        if (!roomInfo) return false;
        setQrHostLoading(true);
        try {
            const updated = await getRoom(roomInfo.id, host);
            setRoomInfo(updated);
            setQrHostSelection(selection);
            if (host) setManualHost(host);
            return true;
        } catch (error) {
            message.error(error?.message || '修改二维码 IP 地址失败');
            return false;
        } finally {
            setQrHostLoading(false);
        }
    };

    const handleQrHostSelect = async (value) => {
        if (value === 'manual') {
            setQrHostSelection('manual');
            setManualHostError('');
            if (!manualHost) {
                try {
                    const currentHost = new URL(roomInfo.joinUrl).hostname;
                    if (isValidIPv4(currentHost)) setManualHost(currentHost);
                } catch {
                    // 忽略。
                }
            }
            return;
        }

        const previousSelection = qrHostSelection;
        setQrHostSelection(value);
        setManualHostError('');
        const host = value === 'auto' ? null : value;
        const done = await applyQrHost(host, value);
        if (!done) setQrHostSelection(previousSelection);
    };

    const handleManualHostApply = async () => {
        const candidate = manualHost.trim();
        if (!isValidIPv4(candidate)) {
            setManualHostError('请输入有效的 IPv4 地址，例如 192.168.1.20');
            return;
        }
        setManualHost(candidate);
        setManualHostError('');
        await applyQrHost(candidate, 'manual');
    };

    const loadingScreen = (
        <PageFrame navActive="master" onNavigate={handleTitleNavigate}>
            <Card>
                <Flex vertical align="center" gap={12}>
                    <Spin size="large" />
                    <Text type="h4">正在创建放映房间…</Text>
                    <Text>正在连接 Express 中心服务器</Text>
                </Flex>
            </Card>
        </PageFrame>
    );

    if (roomLoading || (fatalError?.code === 'ROOM_NOT_FOUND' && roomInfo)) {
        return loadingScreen;
    }

    if (!roomInfo) {
        return (
            <PageFrame navActive="master" onNavigate={handleTitleNavigate}>
                <Card>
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
                <Card>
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

    return (
        <PageFrame navActive="master" onNavigate={handleTitleNavigate}>
            <Row gutter={[16, 16]}>
                <Col xs={24} xl={16}>
                    <Card>
                        <Flex vertical gap={12}>
                            <Flex justify="space-between" align="flex-start" wrap gap={8}>
                                <Flex vertical gap={0}>
                                    <Text type="h4">{currentVideo ? '正在放映' : '等待选片'}</Text>
                                    <Text type="h3">{currentVideo?.title || '尚未选择影片'}</Text>
                                </Flex>
                                <Flex align="center" wrap gap={4}>
                                    <RoleTag role="master" />
                                    <ConnectionTag status={status} />
                                    {currentVideo && (
                                        <Tag color={isPlaying ? 'green' : 'default'}>
                                            {isPlaying ? '播放中' : '已暂停'}
                                        </Tag>
                                    )}
                                    <Button
                                        danger
                                        icon={<StopOutlined />}
                                        onClick={requestEndRoom}
                                        loading={ending}
                                    >
                                        结束房间
                                    </Button>
                                </Flex>
                            </Flex>

                            <SyncPlayer
                                state={state}
                                getServerNow={getServerNow}
                                sendControl={sendControl}
                                isMaster
                                connected={connected}
                            />

                            <Text>
                                房间里的所有设备都可以暂停、播放和调整进度；只有主控本机会输出声音。
                            </Text>
                        </Flex>
                    </Card>
                </Col>

                <Col xs={24} xl={8}>
                    <Flex vertical gap={16}>
                        <Card>
                            <Flex vertical gap={12}>
                                <Flex justify="center" align="center" gap={8}>
                                    <QrcodeOutlined />
                                    <Text type="h3">邀请从控加入</Text>
                                </Flex>

                                <Flex gap={16} align="flex-start" wrap>
                                    <Image
                                        src={roomInfo.qrUrl}
                                        width={140}
                                        alt={`加入房间 ${roomInfo.id} 的二维码`}
                                    />
                                    <Flex vertical gap={4} flex={1}>
                                        <Text>连接码</Text>
                                        <Text type="h2">{roomInfo.id}</Text>
                                        <Typography.Paragraph copyable={{ text: roomInfo.joinUrl }}>
                                            {roomInfo.joinUrl}
                                        </Typography.Paragraph>
                                        <Flex>
                                            <Tag color={slaveCount > 0 ? '#000088' : 'default'} icon={<TeamOutlined />}>
                                                {slaveCount > 0 ? `已连接从控 ${slaveCount} 台` : '等待从控加入'}
                                            </Tag>
                                        </Flex>
                                    </Flex>
                                </Flex>

                                <Flex vertical gap={4}>
                                    <Text>二维码 IP 地址</Text>
                                    <Select
                                        value={qrHostSelection}
                                        options={qrHostOptions}
                                        onChange={handleQrHostSelect}
                                        loading={qrHostLoading}
                                        disabled={qrHostLoading}
                                    />
                                    {qrHostSelection === 'manual' && (
                                        <Flex vertical gap={4}>
                                            <Flex gap={8} wrap>
                                                <Input
                                                    value={manualHost}
                                                    onChange={(event) => {
                                                        setManualHost(event.target.value);
                                                        if (manualHostError) setManualHostError('');
                                                    }}
                                                    onPressEnter={handleManualHostApply}
                                                    placeholder="例如 192.168.1.20"
                                                    disabled={qrHostLoading}
                                                    status={manualHostError ? 'error' : ''}
                                                />
                                                <Button
                                                    type="primary"
                                                    onClick={handleManualHostApply}
                                                    loading={qrHostLoading}
                                                >
                                                    应用 IP
                                                </Button>
                                            </Flex>
                                            {manualHostError && (
                                                <Alert type="error" showIcon message={manualHostError} />
                                            )}
                                        </Flex>
                                    )}
                                </Flex>

                                <Text>
                                    二维码和加入链接由中心服务器生成。修改 IP 只会改变二维码和链接里的地址，不会改变当前服务器连接；请确保从控设备能访问所选 IP。
                                </Text>
                            </Flex>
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
                    </Flex>
                </Col>
            </Row>
        </PageFrame>
    );
}
