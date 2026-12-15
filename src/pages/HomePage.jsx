import { useNavigate } from 'react-router-dom';
import { Button, Flex, Tag } from 'antd';
import {
    ArrowRightOutlined,
    CrownOutlined,
    KeyOutlined,
    MobileOutlined,
    MutedOutlined,
    QrcodeOutlined,
    SoundOutlined,
    SyncOutlined,
    TeamOutlined,
    WifiOutlined,
} from '@ant-design/icons';
import { Card, NextLine, Paragraph, Text } from '@cyrxdzj/cyrx-design';

import PageFrame from '../components/PageFrame.jsx';
import { clearStoredRoomId } from '../lib/roomStore.js';

const INTRO =
    '把视频放在中心服务器，主控选择影片、输出声音；所有从控通过二维码或连接码加入，自动接收同一画面并保持同步。播放、暂停、拖动进度，房间里的任意设备都能操作。';

const MASTER_DESC = '创建放映房间并展示二维码，选择或上传影片。只有主控本机会播放声音，同时也能控制播放进度。';
const SLAVE_DESC = '输入连接码或扫描二维码加入主控的房间，自动接收正在放映的影片。全程静音，只同步画面。';

const FACTS = [
    {
        icon: <SoundOutlined />,
        title: '主控独占声音',
        text: '主控本机输出音频，从控端强制静音。',
    },
    {
        icon: <QrcodeOutlined />,
        title: '扫码即可加入',
        text: '二维码由中心服务器生成，手机扫码自动进入房间。',
    },
    {
        icon: <SyncOutlined />,
        title: '所有人可控制',
        text: '房间里的任意设备都能播放、暂停、调整进度。',
    },
];

const MASTER_POINTS = [
    '展示连接二维码与 6 位连接码，随时查看已连接的从控数量',
    '选择、上传影片后立即同步推送给所有从控',
    '本机输出声音，也可以随时暂停或拖动所有人的进度',
];

const SLAVE_POINTS = [
    '加入即自动接收主控当前选中的影片',
    '强制静音，只同步画面，不输出任何声音',
    '也可以暂停、播放和调整所有人的进度',
];

const STEPS = [
    {
        number: '01',
        icon: <QrcodeOutlined />,
        title: '主控创建房间',
        text: '选择“我是主控”，屏幕会立刻显示连接二维码和 6 位连接码。',
    },
    {
        number: '02',
        icon: <MobileOutlined />,
        title: '从控扫码加入',
        text: '其他设备扫码或输入连接码，自动接收主控选中的影片，全程静音。',
    },
    {
        number: '03',
        icon: <SyncOutlined />,
        title: '所有屏幕同步',
        text: '主控和从控都可以播放、暂停、拖动进度，画面始终对齐到同一时刻。',
    },
];

function renderBody(text) {
    return (
        <Paragraph
            custom_style={{
                margin: 0,
                fontFamily: 'inherit',
                fontSize: '15px',
                lineHeight: 1.85,
                whiteSpace: 'pre-wrap',
                color: '#2a3560',
            }}
        >
            {text}
        </Paragraph>
    );
}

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
        <PageFrame navActive="home" shellClassName="page-shell page-shell--home">
            <div className="home-layout">
                <aside className="home-aside">
                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(20px, 2.4vw, 30px)',
                        }}
                    >
                        <Flex justify="center">
                            <Text type="h3" bold>
                                Welcome to 同步放映厅.
                            </Text>
                        </Flex>
                        <NextLine />
                        {renderBody(INTRO)}
                        <NextLine />
                        <div className="home-facts">
                            {FACTS.map((fact) => (
                                <div className="home-fact" key={fact.title}>
                                    <span className="home-fact-icon">{fact.icon}</span>
                                    <span>
                                        <strong>{fact.title}</strong>
                                        <small>{fact.text}</small>
                                    </span>
                                </div>
                            ))}
                        </div>
                    </Card>

                    <NextLine />

                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(20px, 2.4vw, 30px)',
                        }}
                    >
                        <Text type="h3" bold>
                            选择你的身份
                        </Text>
                        <NextLine />
                        <div className="home-identity-hint">
                            首页先选定身份：主控创建房间，从控输入连接码或扫码加入。
                        </div>
                        <NextLine />
                        <Button
                            type="primary"
                            size="large"
                            block
                            icon={<CrownOutlined />}
                            onClick={enterMaster}
                            className="home-cta"
                        >
                            我是主控，创建房间
                        </Button>
                        <NextLine size="10px" />
                        <Button
                            size="large"
                            block
                            icon={<MobileOutlined />}
                            onClick={enterSlave}
                            className="home-cta"
                        >
                            我是从控，加入房间
                        </Button>
                        <div className="home-server-note">
                            <span className="home-server-dot" />
                            中心服务器运行于 3011 端口 · 同一局域网即可加入
                        </div>
                    </Card>
                </aside>

                <main className="home-main">
                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(22px, 2.6vw, 32px)',
                        }}
                    >
                        <div className="identity-head">
                            <div className="identity-title">
                                <span className="identity-icon identity-icon--master">
                                    <CrownOutlined />
                                </span>
                                <div>
                                    <Text type="h3" bold>
                                        我是主控
                                    </Text>
                                    <div className="identity-subtitle">创建放映房间 · 选片 · 输出声音</div>
                                </div>
                            </div>
                            <Tag color="#000088" className="identity-tag">
                                <CrownOutlined /> 主控端
                            </Tag>
                        </div>
                        <NextLine />
                        {renderBody(MASTER_DESC)}
                        <ul className="identity-list">
                            {MASTER_POINTS.map((point) => (
                                <li key={point}>
                                    <span className="list-check">✓</span>
                                    {point}
                                </li>
                            ))}
                        </ul>
                        <Button
                            type="primary"
                            size="large"
                            block
                            icon={<CrownOutlined />}
                            onClick={enterMaster}
                            className="identity-button"
                        >
                            创建放映房间
                            <ArrowRightOutlined />
                        </Button>
                    </Card>

                    <NextLine />

                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(22px, 2.6vw, 32px)',
                        }}
                    >
                        <div className="identity-head">
                            <div className="identity-title">
                                <span className="identity-icon identity-icon--slave">
                                    <MobileOutlined />
                                </span>
                                <div>
                                    <Text type="h3" bold>
                                        我是从控
                                    </Text>
                                    <div className="identity-subtitle">扫码加入 · 静音同步 · 也能控制</div>
                                </div>
                            </div>
                            <Tag color="#008a55" className="identity-tag">
                                <MobileOutlined /> 从控端
                            </Tag>
                        </div>
                        <NextLine />
                        {renderBody(SLAVE_DESC)}
                        <ul className="identity-list">
                            {SLAVE_POINTS.map((point) => (
                                <li key={point}>
                                    <span className="list-check">✓</span>
                                    {point}
                                </li>
                            ))}
                        </ul>
                        <Button
                            size="large"
                            block
                            icon={<KeyOutlined />}
                            onClick={enterSlave}
                            className="identity-button identity-button--soft"
                        >
                            输入连接码加入
                            <ArrowRightOutlined />
                        </Button>
                    </Card>

                    <NextLine />

                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(20px, 2.4vw, 30px)',
                        }}
                    >
                        <Flex align="center" gap={8}>
                            <Text type="h3" bold>
                                使用流程
                            </Text>
                        </Flex>
                        <NextLine />
                        <div className="steps-grid">
                            {STEPS.map((step) => (
                                <div className="step-item" key={step.number}>
                                    <div className="step-head">
                                        <span className="step-number">{step.number}</span>
                                        <span className="step-icon">{step.icon}</span>
                                    </div>
                                    <Text type="h5" bold custom_style={{ display: 'block', marginTop: '12px' }}>
                                        {step.title}
                                    </Text>
                                    <div className="step-text">{step.text}</div>
                                </div>
                            ))}
                        </div>
                    </Card>
                </main>
            </div>

            <NextLine />
            <footer className="home-footer">
                <span>
                    <TeamOutlined /> 同一局域网内的手机、平板、电脑都可以作为从控
                </span>
                <span className="footer-dot">·</span>
                <span>
                    <MutedOutlined /> 从控端始终静音
                </span>
                <span className="footer-dot">·</span>
                <span>
                    <WifiOutlined /> 页面与逻辑均由本地 Express 服务通过 HTTP 提供
                </span>
            </footer>
        </PageFrame>
    );
}
