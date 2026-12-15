import { useNavigate } from 'react-router-dom';
import { Button, Col, Flex, Row, Tag } from 'antd';
import {
    CrownOutlined,
    MobileOutlined,
    QrcodeOutlined,
    SoundOutlined,
    SyncOutlined,
    TeamOutlined,
} from '@ant-design/icons';
import { Card, NextLine, Text } from '@cyrxdzj/cyrx-design';

import PageFrame from '../components/PageFrame.jsx';
import { clearStoredRoomId } from '../lib/roomStore.js';

const INTRO =
    '把视频放在中心服务器，主控选择影片、输出声音；所有从控通过二维码或连接码加入，自动接收同一画面并保持同步。播放、暂停、拖动进度，房间里的任意设备都能操作。';

const MASTER_DESC = '创建放映房间并展示二维码，选择或上传影片。只有主控本机会播放声音，同时也能控制播放进度。';
const SLAVE_DESC = '输入连接码或扫描二维码加入主控的房间，自动接收正在放映的影片。全程静音，只同步画面。';

const MASTER_POINTS = [
    '展示连接二维码与 6 位连接码，可切换二维码使用的本机 IP 地址',
    '选择、上传或删除影片，选择后立即同步推送给所有从控',
    '本机输出声音，也可以随时暂停或拖动所有人的进度',
];

const SLAVE_POINTS = [
    '加入后自动接收主控当前选中的影片，并完整下载全部影片',
    '强制静音，只同步画面，不输出任何声音',
    '也可以暂停、播放和调整所有人的进度',
];

const STEPS = [
    {
        number: '01',
        icon: <QrcodeOutlined />,
        title: '主控创建房间',
        text: '选择“我是主控”，屏幕会立刻显示连接二维码、6 位连接码和加入链接。',
    },
    {
        number: '02',
        icon: <MobileOutlined />,
        title: '从控扫码加入',
        text: '其他设备扫码或输入连接码加入，自动接收主控选中的影片，全程静音。',
    },
    {
        number: '03',
        icon: <SyncOutlined />,
        title: '所有屏幕同步',
        text: '主控和从控都可以播放、暂停、拖动进度，画面始终对齐到同一时刻。',
    },
];

export default function HomePage() {
    const navigate = useNavigate();

    const enterMaster = () => {
        // 从首页重新进入主控时总是创建新房间；刷新主控页则沿用 sessionStorage 中的房间。
        clearStoredRoomId();
        navigate('/master');
    };

    const enterSlave = () => {
        navigate('/slave');
    };

    return (
        <PageFrame navActive="home">
            <Row gutter={[16, 16]}>
                <Col xs={24} lg={8}>
                    <Flex vertical gap={16}>
                        <Card>
                            <Flex justify="center">
                                <Text type="h3">Welcome to 同步放映厅.</Text>
                            </Flex>
                            <NextLine />
                            <Text>{INTRO}</Text>
                            <NextLine />
                            <Flex vertical gap={4}>
                                <Text>
                                    <SoundOutlined /> 主控独占声音：主控本机输出音频，从控端强制静音。
                                </Text>
                                <Text>
                                    <QrcodeOutlined /> 扫码即可加入：二维码由中心服务器生成，手机扫码自动进入房间。
                                </Text>
                                <Text>
                                    <SyncOutlined /> 所有人可控制：房间里的任意设备都能播放、暂停、调整进度。
                                </Text>
                            </Flex>
                        </Card>

                        <Card>
                            <Text type="h3">选择你的身份</Text>
                            <NextLine />
                            <Text>首页先选定身份：主控创建房间，从控输入连接码或扫码加入。</Text>
                            <NextLine />
                            <Flex vertical gap={8}>
                                <Button
                                    type="primary"
                                    size="large"
                                    block
                                    icon={<CrownOutlined />}
                                    onClick={enterMaster}
                                >
                                    我是主控，创建房间
                                </Button>
                                <Button size="large" block icon={<MobileOutlined />} onClick={enterSlave}>
                                    我是从控，加入房间
                                </Button>
                            </Flex>
                        </Card>
                    </Flex>
                </Col>

                <Col xs={24} lg={16}>
                    <Flex vertical gap={16}>
                        <Card>
                            <Flex justify="space-between" align="center" wrap gap={8}>
                                <Flex align="center" gap={8}>
                                    <CrownOutlined />
                                    <Text type="h3">我是主控</Text>
                                </Flex>
                                <Tag color="#000088" icon={<CrownOutlined />}>
                                    主控端
                                </Tag>
                            </Flex>
                            <NextLine />
                            <Text>{MASTER_DESC}</Text>
                            <NextLine />
                            <Flex vertical gap={4}>
                                {MASTER_POINTS.map((point) => (
                                    <Text key={point}>· {point}</Text>
                                ))}
                            </Flex>
                            <NextLine />
                            <Button type="primary" icon={<CrownOutlined />} onClick={enterMaster}>
                                创建放映房间
                            </Button>
                        </Card>

                        <Card>
                            <Flex justify="space-between" align="center" wrap gap={8}>
                                <Flex align="center" gap={8}>
                                    <MobileOutlined />
                                    <Text type="h3">我是从控</Text>
                                </Flex>
                                <Tag color="green" icon={<MobileOutlined />}>
                                    从控端
                                </Tag>
                            </Flex>
                            <NextLine />
                            <Text>{SLAVE_DESC}</Text>
                            <NextLine />
                            <Flex vertical gap={4}>
                                {SLAVE_POINTS.map((point) => (
                                    <Text key={point}>· {point}</Text>
                                ))}
                            </Flex>
                            <NextLine />
                            <Button icon={<QrcodeOutlined />} onClick={enterSlave}>
                                输入连接码 / 扫码加入
                            </Button>
                        </Card>

                        <Card>
                            <Flex align="center" gap={8}>
                                <SyncOutlined />
                                <Text type="h3">使用流程</Text>
                            </Flex>
                            <NextLine />
                            <Row gutter={[16, 16]}>
                                {STEPS.map((step) => (
                                    <Col xs={24} md={8} key={step.number}>
                                        <Flex vertical gap={4}>
                                            <Flex align="center" gap={8}>
                                                <Text type="h5">{step.number}</Text>
                                                {step.icon}
                                                <Text type="h5">{step.title}</Text>
                                            </Flex>
                                            <Text>{step.text}</Text>
                                        </Flex>
                                    </Col>
                                ))}
                            </Row>
                        </Card>
                    </Flex>
                </Col>
            </Row>

            <Flex justify="center" align="center" wrap gap={8}>
                <Text>
                    <TeamOutlined /> 同一局域网内的手机、平板、电脑都可以作为从控
                </Text>
            </Flex>
        </PageFrame>
    );
}
