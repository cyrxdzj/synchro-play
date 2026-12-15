import { useNavigate } from 'react-router-dom';
import { Background, HeadNavigator } from '@cyrxdzj/cyrx-design';

import pageBackground from '../assets/page-background.webp';
import { TITLE_NAV_ITEMS, navigateFromTitle } from '../lib/titleNav.js';

/**
 * 所有页面统一使用 CyrxDesign 的 Background：
 * - 与参考主页一致的背景图 + 吸顶标题栏；
 * - 标题栏左侧 Logo、中间标题、右侧 HeadNavigator；
 * - Card 固定 simple_mode，不提供任何设置入口来改变它。
 *
 * 若页面处于需要确认才能离开的状态（例如主控房间），可以传入 onNavigate 拦截导航。
 */
export default function PageFrame({
    navActive = 'home',
    onNavigate,
    children,
    shellClassName = 'page-shell page-shell--wide',
}) {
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
            background_img_size={{ width: 2520, height: 1440 }}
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
            <div className={shellClassName}>{children}</div>
        </Background>
    );
}
