import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';

import HomePage from './pages/HomePage.jsx';
import MasterPage from './pages/MasterPage.jsx';
import SlaveEntryPage from './pages/SlaveEntryPage.jsx';
import SlaveRoomPage from './pages/SlaveRoomPage.jsx';

const DEFAULT_FONT_FAMILY =
    " -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif, 'Apple Color Emoji', 'Segoe UI Emoji', 'Segoe UI Symbol', 'Noto Color Emoji'";

const theme = {
    token: {
        colorPrimary: '#000088',
        colorInfo: '#000088',
        colorSuccess: '#00aa00',
        colorWarning: '#ff8800',
        colorError: '#cc0000',
        borderRadius: 10,
        colorBgContainer: 'rgba(255, 255, 255, 0.4)',
        colorBgBase: 'rgba(255, 255, 255, 0.6)',
        // 下拉菜单、气泡确认和弹窗需要不透明背景，避免半透明容器叠加后文字难以辨认。
        colorBgElevated: '#ffffff',
        dark: false,
        fontFamily: `"LXGW Wenkai",${DEFAULT_FONT_FAMILY}`,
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
