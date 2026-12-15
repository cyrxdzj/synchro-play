import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';

import HomePage from './pages/HomePage.jsx';
import MasterPage from './pages/MasterPage.jsx';
import SlaveEntryPage from './pages/SlaveEntryPage.jsx';
import SlaveRoomPage from './pages/SlaveRoomPage.jsx';

const FONT_FAMILY =
    "'LXGW Wenkai', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans SC', 'Segoe UI', system-ui, sans-serif";

const theme = {
    token: {
        colorPrimary: '#000088',
        colorInfo: '#000088',
        colorLink: '#000088',
        colorSuccess: '#00aa00',
        colorWarning: '#ff8800',
        colorError: '#cc0000',
        colorText: '#101a43',
        colorTextSecondary: '#445174',
        colorBorder: 'rgba(0, 0, 136, 0.22)',
        colorBorderSecondary: 'rgba(0, 0, 136, 0.12)',
        colorBgBase: 'rgba(255, 255, 255, 0.68)',
        colorBgContainer: 'rgba(255, 255, 255, 0.52)',
        colorBgElevated: 'rgba(255, 255, 255, 0.96)',
        borderRadius: 10,
        borderRadiusLG: 14,
        fontFamily: FONT_FAMILY,
        fontSize: 15,
        controlHeight: 40,
    },
    components: {
        Button: {
            fontWeight: 600,
            borderRadius: 11,
            borderRadiusLG: 14,
            primaryShadow: '0 8px 20px rgba(0, 0, 136, 0.22)',
            dangerShadow: '0 8px 20px rgba(204, 0, 0, 0.16)',
            defaultShadow: '0 2px 6px rgba(16, 26, 67, 0.04)',
            defaultBorderColor: 'rgba(0, 0, 136, 0.24)',
            defaultColor: '#101a43',
            textHoverBg: 'rgba(0, 0, 136, 0.08)',
        },
        Input: {
            activeShadow: '0 0 0 3px rgba(0, 0, 136, 0.14)',
        },
        Slider: {
            railSize: 7,
            handleSize: 16,
            handleSizeHover: 18,
            trackBg: '#000088',
            trackHoverBg: '#000066',
            railBg: '#dbe4f6',
            railHoverBg: '#cfdbf3',
            handleColor: '#000088',
            handleActiveColor: '#000066',
        },
        Tag: {
            borderRadiusSM: 999,
            defaultBg: '#ececff',
            defaultColor: '#1b2770',
        },
        Tooltip: {
            colorBgSpotlight: '#000066',
        },
        Progress: {
            defaultColor: '#000088',
        },
    },
};

export default function App() {
    return (
        <ConfigProvider locale={zhCN} theme={theme}>
            <AntdApp className="ant-app-shell">
                <BrowserRouter>
                    <Routes>
                        <Route path="/" element={<HomePage />} />
                        <Route path="/master" element={<MasterPage />} />
                        <Route path="/slave" element={<SlaveEntryPage />} />
                        <Route path="/join/:code" element={<SlaveRoomPage />} />
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                </BrowserRouter>
            </AntdApp>
        </ConfigProvider>
    );
}
