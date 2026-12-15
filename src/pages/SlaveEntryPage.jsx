import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input } from 'antd';
import {
    ArrowRightOutlined,
    KeyOutlined,
    MobileOutlined,
    QrcodeOutlined,
    SyncOutlined,
    TeamOutlined,
} from '@ant-design/icons';
import { Card, Paragraph, Text } from '@cyrxdzj/cyrx-design';

import PageFrame from '../components/PageFrame.jsx';
import { isValidRoomCode, normalizeRoomCode } from '../lib/playback.js';

const ENTRY_BODY =
    '连接码显示在主控端的二维码下方，共 6 位字母或数字。输入后即可加入房间，从控端不会输出任何声音。';

export default function SlaveEntryPage() {
    const navigate = useNavigate();
    const [code, setCode] = useState('');
    const [error, setError] = useState('');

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

    return (
        <PageFrame navActive="slave" shellClassName="page-shell page-shell--narrow">
            <div className="entry-grid">
                <Card
                    simple_mode
                    custom_style={{
                        padding: 'clamp(22px, 3.2vw, 38px)',
                        borderRadius: '30px',
                    }}
                >
                    <div className="entry-icon">
                        <MobileOutlined />
                    </div>
                    <div className="eyebrow">从控加入</div>
                    <Text
                        type="h2"
                        bold
                        custom_style={{
                            display: 'block',
                            fontSize: 'clamp(26px, 3.4vw, 38px)',
                            lineHeight: 1.25,
                            marginTop: '6px',
                        }}
                    >
                        输入连接码，加入放映
                    </Text>
                    <Paragraph
                        custom_style={{
                            margin: '14px 0 0',
                            fontFamily: 'inherit',
                            fontSize: '15px',
                            lineHeight: 1.8,
                            whiteSpace: 'pre-wrap',
                            color: '#4a587c',
                        }}
                    >
                        {ENTRY_BODY}
                    </Paragraph>

                    <div className="code-field">
                        <label className="code-label" htmlFor="room-code-input">
                            6 位连接码
                        </label>
                        <Input
                            id="room-code-input"
                            className="code-input"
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
                            <div className="form-error">{error}</div>
                        ) : (
                            <div className="code-helper">不区分大小写，输入满 6 位后会自动转为大写。</div>
                        )}
                    </div>

                    <Button
                        type="primary"
                        size="large"
                        block
                        icon={<ArrowRightOutlined />}
                        disabled={!isValidRoomCode(code)}
                        onClick={handleJoin}
                        className="entry-submit"
                    >
                        加入房间
                    </Button>

                    <div className="entry-silent-note">
                        <span className="silent-dot" />
                        从控端全程静音，只同步播放画面；暂停、播放和进度调整对所有设备生效。
                    </div>
                </Card>

                <div className="entry-side">
                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(18px, 2.2vw, 26px)',
                            borderRadius: '28px',
                        }}
                    >
                        <div className="section-head">
                            <div>
                                <div className="eyebrow">有二维码？</div>
                                <Text type="h4" bold>
                                    直接扫码更省事
                                </Text>
                            </div>
                            <span className="section-head-icon">
                                <QrcodeOutlined />
                            </span>
                        </div>
                        <Paragraph
                            custom_style={{
                                margin: '12px 0 0',
                                fontFamily: 'inherit',
                                fontSize: '15px',
                                lineHeight: 1.8,
                                whiteSpace: 'pre-wrap',
                                color: '#4a587c',
                            }}
                        >
                            {'用手机相机扫描主控屏幕上的二维码，会自动打开从控页面并加入同一个房间，无需再输入连接码。'}
                        </Paragraph>
                        <div className="scan-hint">
                            <QrcodeOutlined />
                            <span>
                                主控端展示二维码
                                <ArrowRightOutlined />
                                扫码
                                <ArrowRightOutlined />
                                自动加入
                            </span>
                        </div>
                    </Card>

                    <Card
                        simple_mode
                        custom_style={{
                            padding: 'clamp(18px, 2.2vw, 26px)',
                            borderRadius: '28px',
                        }}
                    >
                        <div className="eyebrow">加入之后</div>
                        <ul className="entry-points">
                            <li>
                                <span className="entry-point-icon entry-point-icon--blue">
                                    <SyncOutlined />
                                </span>
                                <span>
                                    <strong>自动对齐画面</strong>
                                    <small>主控选片、暂停、播放或拖动进度，你的画面会同步跟上。</small>
                                </span>
                            </li>
                            <li>
                                <span className="entry-point-icon entry-point-icon--green">
                                    <TeamOutlined />
                                </span>
                                <span>
                                    <strong>你也能控制所有人</strong>
                                    <small>从控端的播放、暂停、进度条操作同样会同步到整个房间。</small>
                                </span>
                            </li>
                            <li>
                                <span className="entry-point-icon entry-point-icon--orange">
                                    <MobileOutlined />
                                </span>
                                <span>
                                    <strong>无需安装 App</strong>
                                    <small>手机、平板、电脑的现代浏览器直接打开页面即可。</small>
                                </span>
                            </li>
                        </ul>
                    </Card>
                </div>
            </div>
        </PageFrame>
    );
}
