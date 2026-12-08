/**
 * 微应用配置文件 —— 飞牛音乐播放器（Sun-Panel 客户端）
 */

export default {
  appJsonVersion: '1.1',
  author: 'peopleou',
  microAppId: 'peopleou-fnplayer',
  version: '1.5.1',
  entry: 'main.js',
  icon: 'icon.png',
  debug: false,

  appInfo: {
    appName: '$t:APP_NAME',
    description: '$t:APP_DESCRIPTION',
    networkDescription: '$t:NETWORK_DESCRIPTION',
  },

  locales: {
    'zh-CN': 'zh-CN.json',
    'en-US': 'en-US.json',
  },

  defaultLocale: 'zh-CN',

  permissions: ['network', 'dataNode'],

  // 允许访问的域名白名单。用通配符 * 才能让用户在设置里填任意内网/外网地址
  // （白名单按「主机:端口」匹配，只写主机名时端口不同会被判为无权限）
  networkDomains: ['*'],

  dataNodes: {
    config: {
      scope: 'user',
      isPublic: false,
    },
  },
};
