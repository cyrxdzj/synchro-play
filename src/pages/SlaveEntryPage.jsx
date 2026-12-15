import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Col, Flex, Input, Row } from 'antd';
import {
    ArrowRightOutlined,
    KeyOutlined,
    MobileOutlined,
    QrcodeOutlined,
    SyncOutlined,
    TeamOutlined,
} from '@ant-design/icons';
import { Card, Text } from '@cyrxdzj/cyrx-design';

import PageFrame from '../components/PageFrame.jsx';
import QrScannerModal from '../components/QrScannerModal.jsx';
import { isValidRoomCode, normalizeRoomCode } from '../lib/playback.js';

export default function SlaveEntryPage() {
    const navigate = useNavigate();
    const [code, setCode] = useState('');
    const [error, setError] = useState('');
    const [scannerOpen, setScannerOpen] = useState(false);

    const handleChange = (event) => {
        setCode(normalizeRoomCode(event.target.value));
        if (error) setError('');
    };

    const handleJoin = () => {
        const normalized = normalizeRoomCode(code);
        if (!isValidRoomCode(normalized)) {
            setError('请输入 6 位连接码（字母和数字）');
            return;
        }
        setError('');
        navigate(`/join/${normalized}`);
    };

    const handleScanned = (scannedCode) => {
        setScannerOpen(false);
        setCode(scannedCode);
        setError('');
        navigate(`/join/${scannedCode}`);
    };

    return (
        <PageFrame navActive="slave">
            <Row gutter={[16, 16]}>
                <Col xs={24} lg={12}>
                    <Card>
                        <Flex vertical gap={12}>
                            <Flex align="center" gap={8}>
                                <MobileOutlined />
                                <Text type="h3">输入连接码，加入放映</Text>
                            </Flex>
                            <Text>
                                连接码显示在主控端的二维码下方，共 6 位字母或数字。输入后即可加入房间，从控端不会输出任何声音。
                            </Text>
                            <Flex vertical gap={4}>
                                <Text>6 位连接码</Text>
                                <Input
                                    id="room-code-input"
                                    size="large"
                                    value={code}
                                    onChange={handleChange}
                                    onPressEnter={handleJoin}
                                    prefix={<KeyOutlined />}
                                    placeholder="例如 AB12CD"
                                    maxLength={6}
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="characters"
                                    spellCheck={false}
                                    status={error ? 'error' : ''}
                                />
                                {error ? (
                                    <Alert type="error" showIcon message={error} />
                                ) : (
                                    <Text>不区分大小写，输入满 6 位后会自动转为大写。</Text>
                                )}
                            </Flex>
                            <Flex gap={8} wrap>
                                <Button
                                    type="primary"
                                    size="large"
                                    icon={<ArrowRightOutlined />}
                                    disabled={!isValidRoomCode(code)}
                                    onClick={handleJoin}
                                >
                                    加入房间
                                </Button>
                                <Button size="large" icon={<QrcodeOutlined />} onClick={() => setScannerOpen(true)}>
                                    扫码加入
                                </Button>
                            </Flex>
                            <Text>从控端全程静音，只同步播放画面；暂停、播放和进度调整对所有设备生效。</Text>
                        </Flex>
                    </Card>
                </Col>

                <Col xs={24} lg={12}>
                    <Flex vertical gap={16}>
                        <Card>
                            <Flex vertical gap={12}>
                                <Flex align="center" gap={8}>
                                    <QrcodeOutlined />
                                    <Text type="h3">直接扫码更省事</Text>
                                </Flex>
                                <Text>
                                    用手机相机扫描主控屏幕上的二维码会自动打开从控页面；也可以直接在本页打开摄像头扫码，支持在有多个摄像头的设备上切换摄像头。
                                </Text>
                                <Button size="large" block icon={<QrcodeOutlined />} onClick={() => setScannerOpen(true)}>
                                    打开摄像头扫码
                                </Button>
                            </Flex>
                        </Card>

                        <Card>
                            <Flex vertical gap={8}>
                                <Flex align="center" gap={8}>
                                    <TeamOutlined />
                                    <Text type="h3">加入之后</Text>
                                </Flex>
                                <Text>
                                    <SyncOutlined /> 自动对齐画面：主控选片、暂停、播放或拖动进度，你的画面会同步跟上。
                                </Text>
                                <Text>
                                    <TeamOutlined /> 你也能控制所有人：从控端的播放、暂停、进度条操作同样会同步到整个房间。
                                </Text>
                                <Text>
                                    <MobileOutlined /> 全量下载影片：加入后会完整下载影片库，播放时无需网络缓冲。
                                </Text>
                            </Flex>
                        </Card>
                    </Flex>
                </Col>
            </Row>

            {scannerOpen && (
                <QrScannerModal onClose={() => setScannerOpen(false)} onScanned={handleScanned} />
            )}
        </PageFrame>
    );
}
