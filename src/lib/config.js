/**
 * 配置与会话
 *
 * dataNode.user 的 config 节点字段：
 *   serverName : 显示名称（选填，留空默认「飞牛音乐」），作为程序名称显示在卡片与播放页左上角
 *   connType   : 'fnid' | 'url'   用户选的连接方式（只影响界面回显）
 *   fnid       : 飞牛 ID，例如 yourname
 *   baseUrl    : 实际使用的服务器地址，例如 https://yourname.fnos.net 或 http://192.168.1.10:5666
 *   username   : 飞牛账号
 *   password   : 账号密码（登录时转 sha256，仅用于换取令牌）
 *   wanUrl     : 外网媒体地址（选填），外网访问时用它加载封面/音频
 *   token      : 登录后拿到的 userToken（缓存，避免每次登录）
 *   deviceId   : 32 位设备标识
 *
 * 卡片外观（全部可选，留空用默认值）：
 *   bgType      : 'blur' 毛玻璃 | 'solid' 纯色块 | 'transparent' 透明
 *   bgOpacity   : 0-100 背景不透明度
 *   bgBlur      : 0-40 毛玻璃模糊半径（px）
 *   bgColor     : 纯色块颜色 / 毛玻璃底色 #rrggbb
 *   textColor   : 歌名等主文字颜色
 *   textSize    : 歌名字号（px）
 *   lyricColor  : 歌词普通颜色
 *   lyricHiColor: 歌词高亮（当前行）颜色
 *   lyricSize   : 歌词字号（px）
 */
import { FnApi, baseCandidates, candidatesFor, fnidFrom, isBareIdBase, normalizeBase, pickMedia } from './api.js';

export const CFG_NODE = 'config';

/** 外观相关字段的默认值 */
export const STYLE_DEFAULTS = {
  serverName: '飞牛音乐',
  bgType: 'blur',
  bgOpacity: 55,
  bgBlur: 18,
  bgColor: '#14121b',
  textColor: '#ffffff',
  titleColor: '#ffffff',
  textSize: 15,
  lyricColor: '#c8c2d8',
  lyricHiColor: '#ffffff',
  lyricSize: 13.5,
};

export const CFG_KEYS = [
  'serverName',
  'connType',
  'fnid',
  'baseUrl',
  'username',
  'password',
  'wanUrl',
  'mediaRelay',
  'token',
  'deviceId',
  'bgType',
  'bgOpacity',
  'bgBlur',
  'bgColor',
  'textColor',
  'titleColor',
  'textSize',
  'lyricColor',
  'lyricHiColor',
  'lyricSize',
];

/** 只需要同步到卡片的字段（不含密码/令牌这类敏感项时也无妨，dataNode 本就是用户私有） */
export const STYLE_KEYS = [
  'serverName',
  'bgType',
  'bgOpacity',
  'bgBlur',
  'bgColor',
  'textColor',
  'titleColor',
  'textSize',
  'lyricColor',
  'lyricHiColor',
  'lyricSize',
];

export function emptyConfig() {
  const out = {
    connType: 'fnid',
    fnid: '',
    baseUrl: '',
    username: '',
    password: '',
    wanUrl: '',
    token: '',
    deviceId: '',
    mediaRelay: '',
  };
  for (const k of STYLE_KEYS) out[k] = STYLE_DEFAULTS[k];
  // 名称留空，由 styleOf 兜底为默认名；用户填了就用用户填的
  out.serverName = '';
  return out;
}

/**
 * 修复历史配置里两种坏掉的 baseUrl：
 *   1. 直接把飞牛 ID 当地址（http://yourname）
 *   2. 存了 FN Connect 中继域名（https://yourname.fnos.net），但 NAS 容器内 DNS
 *      解析不了它 —— 登录探测那一刻恰好可用，存下来之后就 no such host。
 * 两种都走官方解析，优先探测内网 IP（candidatesFor 已把内网 IP 排在中继域名前）。
 */
async function healBase(base, platformApi) {
  const b = normalizeBase(base, '');
  const isBare = isBareIdBase(b);
  // *.fnos.net（排除门户 fnos.net 本身）视为可能是不可达的中继域名
  const host = b.replace(/^https?:\/\//i, '').split('/')[0].replace(/:\d+$/, '').toLowerCase();
  const isRelay = /\.fnos\.net$/.test(host) && host !== 'fnos.net';
  if (!isBare && !isRelay) return b;
  const id = isBare ? host : fnidFrom(host);
  if (!id) return b;
  let firstRelay = '';
  if (platformApi?.network?.request) {
    try {
      const ctx = { api: platformApi };
      const cands = await candidatesFor(ctx, id);
      firstRelay = cands.find((c) => /\.fnos\.net$/i.test(c.replace(/^https?:\/\//, '').split('/')[0])) || '';
      for (const cand of cands) {
        const api = new FnApi(ctx);
        api.configure(cand);
        try {
          await api.sysConfig(2500);
          return cand;
        } catch {
          /* 换下一个候选 */
        }
      }
    } catch {
      /* 解析接口不可用，退回同步猜测 */
    }
  }
  // 都无法探测：裸 ID 用同步猜测；中继域名抛回原值让运行时自己处理，避免误改
  return isBare ? baseCandidates(id)[0] || '' : firstRelay || b;
}

/** 是否已经填过连接信息（有地址 + 账号） */
export function isConfigured(cfg) {
  return Boolean(cfg && cfg.baseUrl && cfg.username && cfg.password);
}

function num(v, dft) {
  const n = Number(v);
  return Number.isFinite(n) ? n : dft;
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

/** '#rgb' / '#rrggbb' / 'rgb(...)' 统一成 #rrggbb（失败返回 ''） */
export function normHex(v) {
  const s = String(v || '').trim();
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
  if (/^[0-9a-f]{6}$/i.test(s)) return `#${s}`.toLowerCase();
  const m = s.match(/^rgba?\(([^)]+)\)$/i);
  if (m) {
    const p = m[1].split(',').map((x) => Number(x.trim()));
    if (p.length >= 3 && p.every((x) => Number.isFinite(x))) {
      return `#${p
        .slice(0, 3)
        .map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0'))
        .join('')}`;
    }
  }
  return '';
}

/** hex 颜色 → rgba()；非 hex 原样返回 */
export function hexA(color, alpha) {
  const hex = normHex(color);
  if (!hex) return color || `rgba(255,255,255,${alpha})`;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${alpha})`;
}

/** 把散落的配置收敛成一份可直接用于渲染的外观参数 */
export function styleOf(cfg) {
  const c = cfg || {};
  const bgType = ['blur', 'solid', 'transparent'].includes(c.bgType) ? c.bgType : 'blur';
  return {
    serverName: String(c.serverName || '').trim() || STYLE_DEFAULTS.serverName,
    bgType,
    bgOpacity: clamp(num(c.bgOpacity, STYLE_DEFAULTS.bgOpacity), 0, 100),
    bgBlur: clamp(num(c.bgBlur, STYLE_DEFAULTS.bgBlur), 0, 40),
    bgColor: normHex(c.bgColor) || STYLE_DEFAULTS.bgColor,
    textColor: normHex(c.textColor) || STYLE_DEFAULTS.textColor,
    // 歌名颜色独立于左上角「飞牛音乐」文字；老配置未设置时沿用文字色，保持视觉不变
    titleColor: normHex(c.titleColor) || normHex(c.textColor) || STYLE_DEFAULTS.titleColor,
    textSize: clamp(num(c.textSize, STYLE_DEFAULTS.textSize), 10, 28),
    lyricColor: normHex(c.lyricColor) || STYLE_DEFAULTS.lyricColor,
    lyricHiColor: normHex(c.lyricHiColor) || STYLE_DEFAULTS.lyricHiColor,
    lyricSize: clamp(num(c.lyricSize, STYLE_DEFAULTS.lyricSize), 9, 26),
  };
}

/** 合并「卡片自身配置」与「用户级全局配置」，卡片优先 */
export async function loadConfig(platformApi, widgetConfig) {
  const out = emptyConfig();
  const apply = (src) => {
    for (const k of CFG_KEYS) {
      const v = src[k];
      if (v !== undefined && v !== null && v !== '') out[k] = v;
    }
  };
  // 用户级存储是权威数据源：令牌/密码/设备号允许用空串显式清空（退出登录）,
  // 否则卡片 widgetInfo 里可能残留旧令牌，导致「已退出」却仍能自动登录。
  const SENSITIVE = new Set(['token', 'password', 'deviceId']);
  const applySaved = (src) => {
    for (const k of CFG_KEYS) {
      const v = src[k];
      if (v === undefined || v === null) continue;
      if (v === '' && !SENSITIVE.has(k)) continue;
      out[k] = v;
    }
  };
  if (widgetConfig && typeof widgetConfig === 'object') apply(widgetConfig);
  try {
    const d = platformApi?.dataNode?.user;
    let saved = null;
    if (d?.getByKeys) {
      saved = await d.getByKeys(CFG_NODE, CFG_KEYS);
    } else if (d?.getByKey) {
      saved = {};
      for (const k of CFG_KEYS) {
        try {
          saved[k] = await d.getByKey(CFG_NODE, k);
        } catch {
          /* 该项未配置 */
        }
      }
    }
    if (saved && typeof saved === 'object') applySaved(saved);
  } catch {
    /* 首次无配置 */
  }
  out.baseUrl = await healBase(out.baseUrl, platformApi);
  if (out.wanUrl) out.wanUrl = normalizeBase(out.wanUrl, '');
  const st = styleOf(out);
  for (const k of STYLE_KEYS) {
    // 名称保留配置原文（可能为空），让「留空用默认名」真正生效；
    // 界面渲染时各处用 styleOf(cfg).serverName，那里兜底为「飞牛音乐」。
    if (k === 'serverName') continue;
    out[k] = st[k];
  }
  return out;
}

/** 保存配置到用户级 dataNode（同时写一份到卡片 widgetInfo，兼容旧逻辑） */
export async function saveConfig(platformApi, cfg, widgetInfo) {
  const st = styleOf(cfg);
  const items = {
    serverName: st.serverName,
    connType: cfg.connType || 'url',
    fnid: cfg.fnid || '',
    baseUrl: await healBase(cfg.baseUrl, platformApi),
    username: String(cfg.username || '').trim(),
    password: String(cfg.password || ''),
    wanUrl: normalizeBase(cfg.wanUrl || '', ''),
    mediaRelay: normalizeBase(cfg.mediaRelay || '', ''),
    deviceId: cfg.deviceId || '',
    token: cfg.token || '',
    bgType: st.bgType,
    bgOpacity: st.bgOpacity,
    bgBlur: st.bgBlur,
    bgColor: st.bgColor,
    textColor: st.textColor,
    titleColor: st.titleColor,
    textSize: st.textSize,
    lyricColor: st.lyricColor,
    lyricHiColor: st.lyricHiColor,
    lyricSize: st.lyricSize,
  };
  const d = platformApi?.dataNode?.user;
  if (d?.setByKeys) await d.setByKeys(CFG_NODE, items);
  else if (d?.setByKey) {
    for (const [k, v] of Object.entries(items)) await d.setByKey(CFG_NODE, k, v);
  }
  try {
    if (widgetInfo && platformApi?.widget?.save) {
      await platformApi.widget.save({
        ...widgetInfo,
        config: { ...(widgetInfo.config || {}), ...items },
      });
    }
  } catch {
    /* 主页面场景下没有 widgetInfo */
  }
  await bumpConfigRev(platformApi);
  return items;
}

/**
 * 退出登录：清掉会话令牌与密码，强制下次重新登录。
 * 保留连接方式、地址、账号名和外观设置，方便重新登录时不用重新填一遍。
 * saveConfig 内部会 bumpConfigRev，已打开的卡片/主页面会自动回到未登录态。
 */
export async function logoutConfig(platformApi, cfg) {
  const cleared = { ...(cfg || {}) };
  cleared.token = '';
  cleared.password = '';
  cleared.deviceId = '';
  await saveConfig(platformApi, cleared);
  return cleared;
}

/**
 * 配置变更计数：设置窗口保存后 +1，已打开的卡片/主页面轮询发现变化就重新读配置。
 * 卡片、弹窗、主页面是独立文档，无法共享内存，统一走 SDK 的 localCache
 * （应用规范禁止直接调用浏览器本地存储）。
 */
const REV_KEY = 'fnmusic:cfgRev';
let _revMem = 0;

export async function bumpConfigRev(platformApi) {
  _revMem += 1;
  try {
    const c = platformApi?.localCache?.user;
    if (c?.set) await c.set(REV_KEY, _revMem);
  } catch {
    /* 缓存不可用时仅内存自增 */
  }
  return _revMem;
}

export async function configRev(platformApi) {
  try {
    const c = platformApi?.localCache?.user;
    if (c?.get) {
      const v = await c.get(REV_KEY);
      if (v !== undefined && v !== null && v !== '') _revMem = Number(v) || 0;
    }
  } catch {
    /* 读不到就沿用内存值 */
  }
  return _revMem;
}

/** 按平台 networkMode（LAN/WAN/AUTO）决定浏览器直连地址：外网优先用 wanUrl */
export function resolveMedia(cfg, networkMode) {
  return pickMedia({
    lanMedia: cfg.baseUrl,
    wanMedia: cfg.wanUrl || '',
    networkMode,
    mode: 'auto',
  });
}

/**
 * 本地媒体中转探测。
 *
 * 背景：飞牛音乐的 /track/stream 与 /static/cover 都要求 Authorization 头，
 * 且不提供 CORS、也不接受 query/Cookie 传令牌。<audio>/<img> 无法携带自定义头，
 * 所以本地音乐必须由一个小中转把 ?t=<token> 还原成 Authorization 头。
 *
 * 探测顺序：
 *   1. 同源 /fnrelay —— 与页面协议一致，配合反代路径规则可零配置生效；
 *      HTTPS 页面下这是唯一不会被 Mixed Content 拦截的通道。
 *   2. http://<服务器主机>:18086 —— 仅在内网 HTTP 页面下尝试；HTTPS 页面里
 *      该请求必然被拦，且内网 IP 在公网不可达，直接跳过。
 *
 * 结果按会话缓存，不写回配置；设置页「自动探测」可传 force 立即重测。
 */
const RELAY_PORT = 18086;
const RELAY_SAME_ORIGIN_PATH = '/fnrelay';
let _relayCache;

/** 清掉会话缓存，让设置页的「自动探测」按钮能立即重测 */
export function resetRelayCache() {
  _relayCache = undefined;
}

async function probeHealth(base, platformApi) {
  try {
    const res = await platformApi?.network?.request({
      request: {
        targetUrl: `${base}/health`,
        method: 'GET',
        headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
        timeout: 4000,
      },
    });
    const j = typeof res === 'string' ? JSON.parse(res) : res;
    const body = j?.data && typeof j.data === 'object' ? j.data : j;
    return Boolean(body?.ok);
  } catch {
    return false;
  }
}

export async function detectRelay(cfg, force = false, platformApi) {
  const manual = normalizeBase(cfg?.mediaRelay, '');
  if (manual) return manual;
  if (!force && _relayCache !== undefined) return _relayCache;
  if (!platformApi?.network?.request) {
    _relayCache = '';
    return '';
  }

  const isHttps = typeof location !== 'undefined' && location.protocol === 'https:';
  const candidates = [];
  // 1) 同源路径：反代把 /fnrelay 剥前缀后指向 18086，页面与中转同为 HTTPS
  if (
    typeof location !== 'undefined' &&
    /^https?:$/.test(location.protocol) &&
    location.origin &&
    location.origin !== 'null'
  ) {
    candidates.push(`${location.origin}${RELAY_SAME_ORIGIN_PATH}`);
  }
  // 2) 内网默认端口：只在 HTTP 页面下有意义
  if (!isHttps) {
    const host = String(cfg?.baseUrl || '')
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .replace(/:\d+$/, '');
    if (host) candidates.push(`http://${host}:${RELAY_PORT}`);
  }

  for (const base of candidates) {
    if (await probeHealth(base, platformApi)) {
      _relayCache = base;
      return base;
    }
  }
  _relayCache = '';
  return '';
}

/** 供设置页测试按钮使用：检查一个中转地址是否可用 */
export async function probeRelay(base, platformApi) {
  const b = normalizeBase(base, '');
  if (!b) return { ok: false, msg: '请先填写中转地址，或点「自动探测」' };
  if (!platformApi?.network?.request) return { ok: false, msg: '当前环境不支持网络请求' };
  try {
    const res = await platformApi.network.request({
      request: {
        targetUrl: `${b}/health`,
        method: 'GET',
        headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
        timeout: 5000,
      },
    });
    const j = typeof res === 'string' ? JSON.parse(res) : res;
    const body = j?.data && typeof j.data === 'object' ? j.data : j;
    return body?.ok
      ? { ok: true, upstream: body.upstream || '' }
      : { ok: false, msg: '中转返回了异常响应' };
  } catch (e) {
    return { ok: false, msg: `连不上中转：${e?.message || e}` };
  }
}
