import { Tag } from 'antd';
import {
    CrownOutlined,
    DisconnectOutlined,
    LoadingOutlined,
    MobileOutlined,
    WifiOutlined,
} from '@ant-design/icons';

export function ConnectionTag({ status }) {
    if (status === 'open') {
        return (
            <Tag color="success" icon={<WifiOutlined />}>
                已连接
            </Tag>
        );
    }
    if (status === 'connecting') {
        return (
            <Tag color="processing" icon={<LoadingOutlined />}>
                连接中…
            </Tag>
        );
    }
    if (status === 'reconnecting') {
        return (
            <Tag color="warning" icon={<LoadingOutlined />}>
                重新连接中…
            </Tag>
        );
    }
    if (status === 'error') {
        return (
            <Tag color="error" icon={<DisconnectOutlined />}>
                连接已断开
            </Tag>
        );
    }
    return <Tag color="default">未连接</Tag>;
}

export function RoleTag({ role }) {
    if (role === 'master') {
        return (
            <Tag color="blue" icon={<CrownOutlined />}>
                主控端
            </Tag>
        );
    }
    return (
        <Tag color="geekblue" icon={<MobileOutlined />}>
            从控端
        </Tag>
    );
}
