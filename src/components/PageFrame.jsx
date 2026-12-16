import { useNavigate } from 'react-router-dom';
import { Flex } from 'antd';
import { Background, HeadNavigator } from '@cyrxdzj/cyrx-design';

import pageBackground from '../assets/page-background.webp';
import { TITLE_NAV_ITEMS, navigateFromTitle } from '../lib/titleNav.js';

/**
 * 所有页面统一使用 CyrxDesign 的 Background：
 * - 与参考主页一致的背景图（《明日方舟：终末地》摄影作品 提弗洛斯01）+ 吸顶标题栏；
 * - 标题栏左侧 Logo、中间标题、右侧 HeadNavigator；
 * - 页面内容统一使用默认样式的 Card（不启用 SimpleMode、不添加蓝色边框）。
 *
 * 若页面处于需要确认才能离开的状态（例如主控房间），可以传入 onNavigate 拦截导航。
 */
export default function PageFrame({ navActive = 'home', onNavigate, children }) {
    const navigate = useNavigate();

    const handleNavigate = (key) => {
        if (key === navActive) return;
        if (onNavigate) {
            onNavigate(key);
            return;
        }
        navigateFromTitle(navigate, key);
    };

    return (
        <Background
            background_img={pageBackground}
            background_img_size={{ width: 3840, height: 2160 }}
            title_logo="/brand-wordmark.svg"
            title="同步放映厅"
            title_end_component={
                <HeadNavigator>
                    {TITLE_NAV_ITEMS.map((item) => (
                        <HeadNavigator.Item
                            key={item.key}
                            label={item.label}
                            active={navActive === item.key}
                            onClick={() => handleNavigate(item.key)}
                        />
                    ))}
                </HeadNavigator>
            }
        >
            <Flex vertical gap={16}>
                {children}
            </Flex>
        </Background>
    );
}
