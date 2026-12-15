import { useState } from 'react';
import { Alert, App as AntdApp, Button, Flex, List, Popconfirm, Progress, Spin, Tag, Typography, Upload } from 'antd';
import {
    CloudUploadOutlined,
    DeleteOutlined,
    PlayCircleOutlined,
    ReloadOutlined,
} from '@ant-design/icons';
import { Card, Text } from '@cyrxdzj/cyrx-design';

import { deleteVideo, uploadVideo } from '../lib/api.js';
import { formatFileSize } from '../lib/playback.js';

const ALLOWED_VIDEO_EXTENSION = /\.(mp4|webm|ogg|ogv|mov|m4v)$/i;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024 * 1024;

export default function VideoLibrary({
    videos,
    loading,
    error,
    currentVideoId,
    onSelect,
    onRefresh,
    onUploaded,
    connected,
}) {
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

    const handleDelete = async (video) => {
        try {
            await deleteVideo(video.id);
            message.success(`已删除：${video.title}`);
            onRefresh?.();
        } catch (deleteError) {
            message.error(deleteError?.message || '删除影片失败，请重试');
        }
    };

    return (
        <Card>
            <Flex vertical gap={12}>
                <Flex justify="space-between" align="center">
                    <Text type="h3">影片库</Text>
                    <Button
                        icon={<ReloadOutlined />}
                        onClick={onRefresh}
                        loading={loading}
                        aria-label="刷新影片库"
                    />
                </Flex>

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
                    >
                        {uploading ? '正在上传…' : '上传本地视频'}
                    </Button>
                </Upload>

                {uploading && (
                    <Flex vertical gap={4}>
                        <Typography.Text ellipsis>{uploading.name}</Typography.Text>
                        <Progress percent={Math.round(uploading.percent * 100)} size="small" />
                    </Flex>
                )}

                <Text>支持 MP4（H.264 + AAC）、WebM 等浏览器可直接播放的格式，单个文件最大 8GB。</Text>

                {loading && videos.length === 0 && (
                    <Flex justify="center">
                        <Spin />
                    </Flex>
                )}

                {!loading && error && videos.length === 0 && (
                    <Alert
                        type="error"
                        showIcon
                        message={error}
                        action={
                            <Button size="small" onClick={onRefresh}>
                                重试
                            </Button>
                        }
                    />
                )}

                {loading && videos.length > 0 && !error && (
                    <Typography.Text type="secondary">正在刷新影片列表…</Typography.Text>
                )}

                {!loading && !error && videos.length === 0 && <Text>影片库还是空的，先上传一个视频吧。</Text>}

                {videos.length > 0 && (
                    <List
                        size="small"
                        dataSource={videos}
                        renderItem={(video) => {
                            const isCurrent = video.id === currentVideoId;
                            return (
                                <List.Item
                                    actions={[
                                        isCurrent ? (
                                            <Tag key="current" color="#000088">
                                                当前
                                            </Tag>
                                        ) : (
                                            <Button
                                                key="play"
                                                size="small"
                                                type="primary"
                                                icon={<PlayCircleOutlined />}
                                                disabled={!connected}
                                                onClick={() => onSelect(video)}
                                            >
                                                放映
                                            </Button>
                                        ),
                                        <Popconfirm
                                            key="delete"
                                            title={`删除「${video.title}」？`}
                                            description="删除后无法恢复，正在放映这部影片的房间也会停止播放。"
                                            okText="删除"
                                            cancelText="取消"
                                            okButtonProps={{ danger: true }}
                                            onConfirm={() => handleDelete(video)}
                                        >
                                            <Button
                                                danger
                                                type="text"
                                                icon={<DeleteOutlined />}
                                                aria-label={`删除 ${video.title}`}
                                            />
                                        </Popconfirm>,
                                    ].filter(Boolean)}
                                >
                                    <Flex align="center" gap={8}>
                                        <PlayCircleOutlined />
                                        <Flex vertical gap={0}>
                                            <Text>{video.title}</Text>
                                            <Text>{formatFileSize(video.size)}</Text>
                                        </Flex>
                                    </Flex>
                                </List.Item>
                            );
                        }}
                    />
                )}
            </Flex>
        </Card>
    );
}
