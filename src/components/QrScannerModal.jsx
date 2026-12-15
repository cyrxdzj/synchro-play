import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Flex, Modal, Select, Spin, Typography } from 'antd';
import { CameraOutlined, ReloadOutlined } from '@ant-design/icons';
import jsQR from 'jsqr';

import { extractRoomCodeFromQrData } from '../lib/qr.js';

const SCAN_INTERVAL_MS = 220;
const MAX_SCAN_EDGE = 720;
const MAX_IMAGE_EDGE = 1280;

function describeCameraError(error) {
    switch (error?.name) {
        case 'NotAllowedError':
        case 'SecurityError':
            return '没有获得摄像头权限。请在浏览器地址栏的权限设置中允许使用摄像头后重试。';
        case 'NotFoundError':
        case 'OverconstrainedError':
            return '没有找到可用的摄像头。';
        case 'NotReadableError':
        case 'AbortError':
            return '摄像头无法启动，可能正被其他程序占用。';
        default:
            return error?.message ? `摄像头启动失败：${error.message}` : '摄像头启动失败，请重试。';
    }
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('图片加载失败'));
        image.src = src;
    });
}

function toOptions(cameras) {
    return cameras.map((camera, index) => ({
        value: camera.deviceId,
        label: camera.label?.trim() || `摄像头 ${index + 1}`,
    }));
}

/**
 * 从控扫码弹窗：
 * - 在安全上下文（HTTPS / localhost / 127.0.0.1）中调用 getUserMedia 打开摄像头实时识别；
 * - 枚举全部 videoinput 设备，多摄像头时可以在下拉框中切换；
 * - 局域网 HTTP 页面通常会被浏览器禁止调用摄像头，此时提供「拍照 / 选择二维码图片」识别作为兜底。
 */
export default function QrScannerModal({ onClose, onScanned }) {
    const [cameras, setCameras] = useState([]);
    const [selectedDeviceId, setSelectedDeviceId] = useState(undefined);
    const [status, setStatus] = useState('starting');
    const [error, setError] = useState('');

    const videoRef = useRef(null);
    const canvasRef = useRef(null);
    const fileInputRef = useRef(null);
    const streamRef = useRef(null);
    const scanTimerRef = useRef(null);
    const generationRef = useRef(0);
    const mountedRef = useRef(true);
    const finishedRef = useRef(false);
    const lastRejectedRef = useRef('');
    const onScannedRef = useRef(onScanned);
    onScannedRef.current = onScanned;

    const stopCamera = useCallback(() => {
        if (scanTimerRef.current) {
            window.clearInterval(scanTimerRef.current);
            scanTimerRef.current = null;
        }
        const stream = streamRef.current;
        streamRef.current = null;
        if (stream) {
            for (const track of stream.getTracks()) {
                try {
                    track.stop();
                } catch {
                    // 忽略。
                }
            }
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
    }, []);

    const finishScan = useCallback(
        (code) => {
            if (finishedRef.current) return;
            finishedRef.current = true;
            generationRef.current += 1;
            stopCamera();
            onScannedRef.current?.(code);
        },
        [stopCamera],
    );

    const scanFrame = useCallback(() => {
        if (finishedRef.current) return;
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

        const scale = Math.min(1, MAX_SCAN_EDGE / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }

        let imageData;
        try {
            const context = canvas.getContext('2d', { willReadFrequently: true });
            if (!context) return;
            context.drawImage(video, 0, 0, width, height);
            imageData = context.getImageData(0, 0, width, height);
        } catch {
            return;
        }

        let result;
        try {
            result = jsQR(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });
        } catch {
            return;
        }
        if (!result?.data) {
            lastRejectedRef.current = '';
            return;
        }

        const code = extractRoomCodeFromQrData(result.data);
        if (code) {
            finishScan(code);
            return;
        }
        if (lastRejectedRef.current !== result.data) {
            lastRejectedRef.current = result.data;
            setError('识别到了二维码，但它不是本系统的房间二维码，请扫描主控端屏幕上的二维码。');
        }
    }, [finishScan]);

    const startCamera = useCallback(
        async (deviceId) => {
            finishedRef.current = false;
            lastRejectedRef.current = '';
            stopCamera();
            const generation = generationRef.current + 1;
            generationRef.current = generation;

            setStatus('starting');
            setError('');

            if (!navigator.mediaDevices?.getUserMedia) {
                setStatus('unsupported');
                setError(
                    window.isSecureContext
                        ? '当前浏览器不支持调用摄像头，请使用下方按钮拍照或选择二维码图片。'
                        : '当前页面不是 HTTPS 或 localhost 环境，浏览器禁止网页直接调用摄像头。请使用下方按钮拍照或选择二维码图片，或者通过 HTTPS/localhost 打开本页面。',
                );
                return;
            }

            const constraints = {
                audio: false,
                video: deviceId
                    ? { deviceId: { exact: deviceId } }
                    : { facingMode: { ideal: 'environment' } },
            };

            let stream;
            try {
                stream = await navigator.mediaDevices.getUserMedia(constraints);
            } catch (cameraError) {
                if (!mountedRef.current || generation !== generationRef.current) return;
                setStatus('error');
                setError(describeCameraError(cameraError));
                return;
            }

            if (!mountedRef.current || generation !== generationRef.current) {
                for (const track of stream.getTracks()) track.stop();
                return;
            }

            streamRef.current = stream;
            const video = videoRef.current;
            if (video) {
                video.srcObject = stream;
                try {
                    await video.play();
                } catch {
                    // 某些浏览器需要用户手势才能播放预览；扫描仍会继续尝试。
                }
            }

            let videoInputs = [];
            try {
                const devices = await navigator.mediaDevices.enumerateDevices();
                const seen = new Set();
                videoInputs = devices.filter((device) => {
                    if (device.kind !== 'videoinput' || !device.deviceId || seen.has(device.deviceId)) return false;
                    seen.add(device.deviceId);
                    return true;
                });
            } catch {
                // 枚举设备失败时只使用当前摄像头。
            }

            if (!mountedRef.current || generation !== generationRef.current) return;
            setCameras(videoInputs);
            const reportedDeviceId = stream.getVideoTracks()[0]?.getSettings?.().deviceId;
            const activeDeviceId =
                videoInputs.find((device) => device.deviceId === reportedDeviceId)?.deviceId ||
                videoInputs.find((device) => device.deviceId === deviceId)?.deviceId ||
                videoInputs[0]?.deviceId ||
                reportedDeviceId ||
                undefined;
            setSelectedDeviceId(activeDeviceId);
            setStatus('scanning');
            scanTimerRef.current = window.setInterval(scanFrame, SCAN_INTERVAL_MS);
        },
        [scanFrame, stopCamera],
    );

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            generationRef.current += 1;
            stopCamera();
        };
    }, [stopCamera]);

    useEffect(() => {
        const canUseCamera = Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
        if (!canUseCamera) {
            setStatus('unsupported');
            setError(
                window.isSecureContext
                    ? '当前浏览器不支持调用摄像头，请使用下方按钮拍照或选择二维码图片。'
                    : '当前页面不是 HTTPS 或 localhost 环境，浏览器禁止网页直接调用摄像头。请使用下方按钮拍照或选择二维码图片，或者通过 HTTPS/localhost 打开本页面。',
            );
            return;
        }
        startCamera();
    }, [startCamera]);

    const handleCameraChange = (deviceId) => {
        if (!deviceId || deviceId === selectedDeviceId) return;
        setSelectedDeviceId(deviceId);
        startCamera(deviceId);
    };

    const handleFileSelected = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;

        setError('');
        let previewUrl = '';
        try {
            previewUrl = URL.createObjectURL(file);
            const image = await loadImage(previewUrl);
            const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
            const width = Math.max(1, Math.round(image.naturalWidth * scale));
            const height = Math.max(1, Math.round(image.naturalHeight * scale));
            const canvas = canvasRef.current;
            if (!canvas) return;
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            if (!context) return;
            context.drawImage(image, 0, 0, width, height);
            const imageData = context.getImageData(0, 0, width, height);
            const result = jsQR(imageData.data, width, height, { inversionAttempts: 'attemptBoth' });
            if (!result?.data) {
                setError('图片里没有识别到二维码，请重新拍摄或选择更清晰的二维码图片。');
                return;
            }
            const code = extractRoomCodeFromQrData(result.data);
            if (!code) {
                setError('识别到了二维码，但它不是本系统的房间二维码，请选择主控端屏幕上的二维码图片。');
                return;
            }
            finishScan(code);
        } catch {
            setError('读取二维码图片失败，请重试。');
        } finally {
            if (previewUrl) URL.revokeObjectURL(previewUrl);
        }
    };

    const showCamera = status !== 'unsupported';
    const cameraOptions = toOptions(cameras);

    return (
        <Modal open title="扫描主控端二维码" footer={null} onCancel={onClose} width={520}>
            <Flex vertical gap={12}>
                {showCamera && (
                    <>
                        <div className="qr-scanner-preview">
                            <video ref={videoRef} className="qr-scanner-video" muted playsInline />
                            {status === 'starting' && (
                                <Flex align="center" justify="center" className="qr-scanner-starting">
                                    <Spin />
                                </Flex>
                            )}
                        </div>

                        <Flex vertical gap={4}>
                            <Typography.Text>摄像头</Typography.Text>
                            <Select
                                value={selectedDeviceId}
                                options={cameraOptions}
                                onChange={handleCameraChange}
                                loading={status === 'starting'}
                                disabled={status === 'starting' || cameras.length <= 1}
                                placeholder="选择摄像头"
                                notFoundContent="没有检测到摄像头"
                            />
                        </Flex>

                        {status === 'error' && (
                            <Alert
                                type="error"
                                showIcon
                                message={error || '摄像头启动失败'}
                                action={
                                    <Button size="small" icon={<ReloadOutlined />} onClick={() => startCamera(selectedDeviceId)}>
                                        重试
                                    </Button>
                                }
                            />
                        )}

                        {status === 'scanning' && error && <Alert type="warning" showIcon message={error} />}
                    </>
                )}

                {status === 'unsupported' && <Alert type="warning" showIcon message={error} />}
                <canvas ref={canvasRef} hidden />

                <Alert
                    type="info"
                    showIcon
                    message="扫码提示"
                    description="把主控端屏幕上的二维码放入取景框，识别成功后会自动加入房间。若浏览器不允许直接调用摄像头，请点击下方按钮用系统相机拍照或选择相册中的二维码图片。"
                />

                <Flex align="center" justify="space-between" gap={8} wrap>
                    <Button icon={<CameraOutlined />} onClick={() => fileInputRef.current?.click()}>
                        拍照 / 选择二维码图片
                    </Button>
                    <Button onClick={onClose}>关闭</Button>
                </Flex>

                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    hidden
                    onChange={handleFileSelected}
                />
            </Flex>
        </Modal>
    );
}
