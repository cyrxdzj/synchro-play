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
            <Tag color="success" icon={<WifiOutlined />} className="status-tag">
                已连接
            </Tag>
        );
    }
    if (status === 'connecting') {
        return (
            <Tag color="processing" icon={<LoadingOutlined />} className="status-tag">
                连接中…
            </Tag>
        );
    }
    if (status === 'reconnecting') {
        return (
            <Tag color="warning" icon={<LoadingOutlined />} className="status-tag">
                重新连接中…
            </Tag>
        );
    }
    if (status === 'error') {
        return (
            <Tag color="error" icon={<DisconnectOutlined />} className="status-tag">
                连接已断开
            </Tag>
        );
    }
    return (
        <Tag color="default" className="status-tag">
            未连接
        </Tag>
    );
}

export function RoleTag({ role }) {
    if (role === 'master') {
        return (
            <Tag color="blue" icon={<CrownOutlined />} className="status-tag status-tag--role">
                主控端
            </Tag>
        );
    }
    return (
        <Tag color="geekblue" icon={<MobileOutlined />} className="status-tag status-tag--role">
            从控端
        </Tag>
    );
}
