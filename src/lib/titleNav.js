import { clearStoredRoomId } from './roomStore.js';

export const TITLE_NAV_ITEMS = [
    { key: 'home', label: '首页' },
    { key: 'master', label: '主控端' },
    { key: 'slave', label: '从控端' },
];

/**
 * 标题栏导航的默认跳转：
 * 进入主控端时清掉当前标签页记住的旧房间，确保从导航进入会创建新房间。
 */
export function navigateFromTitle(navigate, key) {
    if (key === 'master') {
        clearStoredRoomId();
        navigate('/master');
        return;
    }
    if (key === 'slave') {
        navigate('/slave');
        return;
    }
    navigate('/');
}
