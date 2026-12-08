/**
 * 组件配置文件 —— 飞牛音乐播放器
 * 组件名全局不可重复
 */

import { Widget as FnWidget } from '../src/components/widget.js';
import { WidgetConfig as FnConfig } from '../src/components/widgetConfig.js';
import { MainPage as FnMain } from '../src/components/mainPage.js';

export default {
  // =======================
  // 页面注册
  // =======================
  pages: {
    'fnplayer-config': {
      component: FnConfig,
      background: '#14121b',
      backgroundDark: '#14121b',
      headerTextColor: '#ffffff',
      headerTextColorDark: '#ffffff',
      width: 620,
      height: 760,
      move: true,
      resize: true,
    },

    'fnplayer-main': {
      component: FnMain,
      type: 'main',
      background: '#14121b',
      backgroundDark: '#14121b',
      headerTextColor: '#ffffff',
      headerTextColorDark: '#ffffff',
      width: 1180,
      height: 780,
      showFullscreenBtn: true,
      resize: true,
      move: true,
    },
  },

  // =======================
  // 小部件（卡片）注册
  // =======================
  widgets: {
    'fnplayer-widget': {
      component: FnWidget,
      configComponentName: 'fnplayer-config',
      size: ['4x4', '2x4', '2x2', '1x2', '2x1', '1x1', '1xfull'],
      background: '',
      widgetName: '$t:WIDGET_NAME',
      widgetDescription: '$t:WIDGET_DESC',
      sort: 10,
    },
  },
};
