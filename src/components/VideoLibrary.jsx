import { useState } from 'react';
import { App as AntdApp, Button, Progress, Spin, Tag, Tooltip, Upload } from 'antd';
import {
    CloudUploadOutlined,
    PlayCircleOutlined,
    ReloadOutlined,
    VideoCameraOutlined,
} from '@ant-design/icons';
import { Card, Text } from '@cyrxdzj/cyrx-design';

import { uploadVideo } from '../lib/api.js';
import { formatFileSize } from '../lib/playback.js';

const ALLOWED_VIDEO_EXTENSION = /\.(mp4|webm|ogg|ogv|mov|m4v)$/i;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024 * 1024;

export default function VideoLibrary({ videos, loading, error, currentVideoId, onSelect, onRefresh, onUploaded, connected }) {
    const { message } = AntdApp.useApp();
    const [uploading, setUploading] = useState(null);

    const handleBeforeUpload = (file) => {
        if (!ALLOWED_VIDEO_EXTENSION.test(file.name)) {
            message.error('仅支持 MP4、WebM、OGG、MOV、M4V 格式的视频');
            return Upload.LIST_IGNORE;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
            message.error('视频文件超过 8GB 上限');
            return Upload.LIST_IGNORE;
        }
        return true;
    };

    const handleUpload = async ({ file, onSuccess, onError }) => {
        setUploading({ name: file.name, percent: 0 });
        try {
            const video = await uploadVideo(file, (percent) => {
                setUploading((current) => (current ? { ...current, percent } : current));
            });
            message.success(`上传完成：${video.title}`);
            onSuccess?.(video);
            onUploaded?.(video);
        } catch (uploadError) {
            message.error(uploadError?.message || '上传失败，请重试');
            onError?.(uploadError);
        } finally {
            setUploading(null);
        }
    };

    return (
        <Card
            simple_mode
            custom_style={{
                padding: 'clamp(16px, 2vw, 24px)',
                borderRadius: '26px',
            }}
        >
            <div className="section-head">
                <div>
                    <div className="eyebrow">影片库</div>
                    <Text type="h4" bold>
                        选择要同步放映的视频
                    </Text>
                </div>
                <Tooltip title="刷新影片列表">
                    <Button
                        shape="circle"
                        icon={<ReloadOutlined />}
                        onClick={onRefresh}
                        loading={loading}
                        aria-label="刷新影片列表"
                    />
                </Tooltip>
            </div>

            <div className="library-upload">
                <Upload
                    accept=".mp4,.webm,.ogg,.ogv,.mov,.m4v,video/mp4,video/webm,video/ogg,video/quicktime"
                    showUploadList={false}
                    multiple={false}
                    beforeUpload={handleBeforeUpload}
                    customRequest={handleUpload}
                    disabled={Boolean(uploading)}
                >
                    <Button
                        icon={<CloudUploadOutlined />}
                        loading={Boolean(uploading)}
                        disabled={Boolean(uploading)}
                        block
                    >
                        {uploading ? '正在上传…' : '上传本地视频'}
                    </Button>
                </Upload>

                {uploading ? (
                    <div className="upload-progress">
                        <div className="upload-progress-head">
                            <span className="upload-progress-name">{uploading.name}</span>
                            <span>{Math.round(uploading.percent * 100)}%</span>
                        </div>
                        <Progress
                            percent={Math.round(uploading.percent * 100)}
                            showInfo={false}
                            strokeColor="#2f55e8"
                            trailColor="#e6edfb"
                            size="small"
                        />
                    </div>
                ) : (
                    <div className="library-hint">
                        支持 MP4（H.264 + AAC）、WebM 等浏览器可直接播放的格式，单个文件最大 8GB。
                    </div>
                )}
            </div>

            <div className="video-list">
                {loading && videos.length === 0 && (
                    <div className="list-state">
                        <Spin />
                        <span>正在读取影片库…</span>
                    </div>
                )}

                {!loading && error && videos.length === 0 && (
                    <div className="list-state list-state--error">
                        <span>{error}</span>
                        <Button size="small" icon={<ReloadOutlined />} onClick={onRefresh}>
                            重新加载
                        </Button>
                    </div>
                )}

                {!loading && !error && videos.length === 0 && (
                    <div className="list-state">
                        <VideoCameraOutlined className="list-state-icon" />
                        <span>影片库还是空的，先上传一个视频吧。</span>
                    </div>
                )}

                {videos.map((video) => {
                    const isCurrent = video.id === currentVideoId;
                    const fileName = video.id;
                    return (
                        <button
                            key={video.id}
                            type="button"
                            className={`video-item${isCurrent ? ' video-item--current' : ''}`}
                            onClick={() => onSelect(video)}
                            disabled={!connected}
                            title={connected ? `同步放映：${video.title}` : '正在连接中心服务器'}
                        >
                            <span className="video-item-icon">
                                <PlayCircleOutlined />
                            </span>
                            <span className="video-item-main">
                                <span className="video-item-title">{video.title}</span>
                                <span className="video-item-meta">
                                    {formatFileSize(video.size)}
                                    <span className="dot">·</span>
                                    {fileName === 'demo.mp4' ? '自带演示视频' : '本地影片'}
                                </span>
                            </span>
                            {isCurrent ? (
                                <Tag color="blue" bordered={false} className="video-item-tag">
                                    当前
                                </Tag>
                            ) : (
                                <span className="video-item-action">放映</span>
                            )}
                        </button>
                    );
                })}
            </div>
        </Card>
    );
}
