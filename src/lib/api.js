/**
 * 飞牛音乐 API 封装
 *
 * 后端：飞牛音乐网关（http://NAS:5666/music 或 https://<fnid>.fnos.net/music）
 * 所有 JSON 接口经 Sun-Panel 后端代理（network.request）访问，避免跨域；
 * 音频流与封面由浏览器 <audio>/<img> 直连同一地址。
 *
 * 接口返回统一为 { code: 0, msg: '', data: {...} }
 * 分页统一为 page(从 1 开始) + size；GUID 形参大写（playlistGUID / albumGUID / artistGUID / trackGUID）
 */

// 默认不预设任何服务器地址：发布到商店后由用户自己填（飞牛 ID 或地址）
export const DEFAULT_BASE = '';
const API_PREFIX = '/music/api/v1';

/** 飞牛 Web 服务默认端口（http / https），不写端口时按这个顺序探测 */
export const DEFAULT_HTTP_PORT = 5666;
export const DEFAULT_HTTPS_PORT = 5667;

import { parseLrc } from './lrc.js';
import { md5Hex } from './md5.js';
import { sha256Hex } from './sha256.js';

/** 登录态失效（token 过期/无效）时抛出，便于上层重新登录 */
export class AuthError extends Error {
  constructor(message = '登录已失效，请重新登录') {
    super(message);
    this.name = 'AuthError';
    this.code = 99999;
  }
}

/** 32 位十六进制设备标识 */
export function makeDeviceId() {
  const hex = '0123456789abcdef';
  let s = '';
  const c = typeof crypto !== 'undefined' ? crypto : null;
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint8Array(16);
    c.getRandomValues(buf);
    for (let i = 0; i < 16; i++) s += hex[buf[i] & 15] + hex[buf[i] >> 4];
    return s;
  }
  for (let i = 0; i < 32; i++) s += hex[Math.floor(Math.random() * 16)];
  return s;
}

/**
 * 规范化用户填写的地址：
 * - 允许只填 IP / IP:端口 / 域名，自动补 http://
 * - 去掉结尾斜杠
 * - 允许误填成 .../music/api/v1 或 .../music，自动截断
 */
export function normalizeBase(input, fallback = DEFAULT_BASE) {
  let s = String(input || '').trim();
  if (!s) return fallback;
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  s = s.replace(/\/+$/, '');
  s = s.replace(/\/music(\/api\/v1)?$/i, '');
  return s.replace(/\/+$/, '') || fallback;
}

/**
 * 是否是把飞牛 ID 直接当成地址存下来的畸形值，例如 http://yourname。
 * 这种主机名没有点、没有端口，面板服务端 DNS 必然解析失败。
 * localhost 与纯数字主机名不在此列。
 */
export function isBareIdBase(input) {
  const s = String(input || '').trim();
  if (!s) return false;
  const m = s.match(/^(?:https?:\/\/)?([a-z0-9-]+)(?::\d+)?\/?$/i);
  if (!m) return false;
  const h = m[1].toLowerCase();
  return h !== 'localhost' && !/^\d+$/.test(h);
}

/** 浏览器是否处于局域网（用于 AUTO 模式下选内网/外网媒体地址） */
export function isPrivateHost(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.lan')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const p = h.split('.').map(Number);
    if (p[0] === 10) return true;
    if (p[0] === 127) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    return false;
  }
  // 单段主机名（如 nas）视为内网
  return !h.includes('.');
}

/**
 * 选出浏览器直连用的媒体地址。
 * networkMode 由平台注入：'LAN' | 'WAN' | 'AUTO'
 * mode 为用户在设置里手动指定的优先级：'auto' | 'lan' | 'wan'
 */
export function pickMedia({ lanMedia, wanMedia, networkMode, mode = 'auto' }) {
  const lan = normalizeBase(lanMedia, DEFAULT_BASE);
  const wan = wanMedia ? normalizeBase(wanMedia, '') : '';
  const use = (m) => (m === 'lan' ? 'lan' : m === 'wan' ? 'wan' : null);
  const manual = use(mode);
  if (manual === 'wan') return wan || lan;
  if (manual === 'lan') return lan;
  if (networkMode === 'LAN') return lan;
  if (networkMode === 'WAN') return wan || lan;
  // AUTO：按浏览器当前用的主机名判断
  const host = typeof window !== 'undefined' ? window.location.hostname : '';
  return isPrivateHost(host) ? lan : wan || lan;
}

function unwrap(res) {
  let data = res;
  // 平台可能包一层 { status, data }
  if (data && typeof data === 'object' && 'data' in data && !('code' in data)) {
    data = data.data;
  }
  if (typeof data === 'string') {
    const s = data.trim();
    if (!s) return null;
    try {
      data = JSON.parse(s);
    } catch {
      return { __raw: s };
    }
  }
  if (data && typeof data === 'object' && 'code' in data) {
    const code = Number(data.code);
    if (code !== 0) {
      // 99999 / 401：令牌无效或过期；120001：凭据不被接受
      if (code === 99999 || code === 401) throw new AuthError(data.msg || '登录已失效');
      if (code === 120001) throw new Error('用户名或密码错误');
      throw new Error(data.msg || `接口错误 ${code}`);
    }
    return data.data ?? null;
  }
  return data ?? null;
}

export class FnApi {
  constructor(ctx) {
    this.ctx = ctx;
    this.base = DEFAULT_BASE;
    this.mediaBase = DEFAULT_BASE;
    this.mediaRelay = '';
    this.mode = 'auto';
    this.token = '';
  }

  setToken(token) {
    this.token = token || '';
    return this.token;
  }

  /**
   * 账号密码登录。飞牛音乐要求 password 为 sha256(明文) 的十六进制串。
   * 成功返回 { token, user }
   */
  async login(username, password, deviceId) {
    const res = await this.request('/user/password-login', {
      method: 'POST',
      body: { username, password: sha256Hex(password), deviceId },
      auth: false,
    });
    const token = res?.userToken || res?.token;
    if (!token) throw new Error('登录失败：服务端未返回令牌');
    this.token = token;
    return { token, user: res?.user || null };
  }

  /** 当前 token 对应的用户（同时可用于校验 token 是否仍有效） */
  async me() {
    return this.request('/user/me');
  }

  /** base：JSON 接口地址（走面板服务端转发）；media：浏览器直连地址（封面/音频） */
  configure(base, media) {
    const b = normalizeBase(base);
    this.mediaBase = media ? normalizeBase(media, b) : b;
    this.base = b;
    return b;
  }

  /** 按内外网偏好重新决定媒体地址 */
  applyMedia({ lanMedia, wanMedia, networkMode, mode, relay }) {
    this.mode = mode || 'auto';
    this.mediaRelay = relay ? normalizeBase(relay, '') : '';
    this.mediaBase = this.mediaRelay || pickMedia({
      lanMedia: lanMedia || this.base,
      wanMedia,
      networkMode: networkMode || globalThis.__spNetworkMode,
      mode: this.mode,
    });
    return this.mediaBase;
  }

  setNetworkMode(networkMode) {
    globalThis.__spNetworkMode = networkMode;
  }

  setMediaBase(media) {
    this.mediaBase = media ? normalizeBase(media, this.base) : this.base;
  }

  path(p) {
    return `${this.base}${API_PREFIX}${p}`;
  }

  mediaPath(p) {
    const u = `${this.mediaBase}${API_PREFIX}${p}`;
    // 媒体中转把 query 里的 ?t=<token> 还原成 Authorization 头。
    // <audio>/<img> 不能自带请求头，这是让本地音乐可播放的唯一可行方式。
    if (!this.mediaRelay || !this.token) return u;
    return `${u}${u.includes('?') ? '&' : '?'}t=${encodeURIComponent(this.token)}`;
  }

  qs(params = {}) {
    const usable = Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '');
    if (!usable.length) return '';
    return `?${usable.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;
  }

  async request(p, opts = {}) {
    const { method = 'GET', body, timeout = 15000, auth = true, retried = false } = opts;
    const req = {
      targetUrl: this.path(p),
      method,
      // 明确要求不压缩：后端代理若只透传 body 而丢掉 content-encoding，会拿到压缩字节
      headers: { Accept: 'application/json', 'Accept-Encoding': 'identity' },
    };
    // 飞牛音乐用裸 token 作为 Authorization（不加 Bearer）
    if (auth && this.token) req.headers.Authorization = this.token;
    if (timeout) req.timeout = timeout;
    if (body !== undefined) {
      req.headers['Content-Type'] = 'application/json';
      req.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await this.ctx.api.network.request({ request: req });
    } catch (err) {
      const fallback = err?.response?.data ?? err?.data;
      if (fallback === undefined || fallback === null) throw err;
      res = fallback;
    }
    try {
      return unwrap(res);
    } catch (err) {
      // 令牌失效时自动重新登录一次
      if (err instanceof AuthError && auth && !retried && typeof this.onAuthRequired === 'function') {
        await this.onAuthRequired();
        return this.request(p, { ...opts, retried: true });
      }
      throw err;
    }
  }

  // ---------- 系统 ----------
  /**
   * 探测服务器信息。顺带校验返回的是不是真的音乐接口：
   * 飞牛门户（https://fnos.net/<id>）对任意路径都返回一个 HTML 页面，
   * 若不校验会被误判成「连上了」。
   */
  async sysConfig(timeout = 15000) {
    const r = await this.request('/sys/config', { timeout });
    if (!r || typeof r !== 'object' || r.__raw || (!r.serverVersion && !r.serverGUID && !r.serverName)) {
      throw new Error('返回的不是飞牛音乐接口（可能是网页或错误页）');
    }
    return r;
  }

  // ---------- 搜索 ----------
  async searchTracks(q, size = 60) {
    const r = await this.request(`/search/track${this.qs({ q, page: 1, size })}`);
    return r?.list || [];
  }

  async searchAlbums(q, size = 30) {
    const r = await this.request(`/search/album${this.qs({ q, page: 1, size })}`);
    return r?.list || [];
  }

  async searchArtists(q, size = 30) {
    const r = await this.request(`/search/artist${this.qs({ q, page: 1, size })}`);
    return r?.list || [];
  }

  async searchSuggest(q) {
    const r = await this.request(`/search/suggest${this.qs({ q })}`);
    return r?.list || [];
  }

  // ---------- 曲库 ----------
  async tracks({ page = 1, size = 60, sort } = {}) {
    const r = await this.request(`/track/list${this.qs({ page, size, sort })}`);
    return { list: r?.list || [], total: r?.total ?? 0 };
  }

  async albums({ page = 1, size = 60 } = {}) {
    const r = await this.request(`/album/list${this.qs({ page, size })}`);
    return { list: r?.list || [], total: r?.total ?? 0 };
  }

  async artists({ page = 1, size = 60 } = {}) {
    const r = await this.request(`/artist/list${this.qs({ page, size })}`);
    return { list: r?.list || [], total: r?.total ?? 0 };
  }

  // ---------- 歌单 ----------
  async playlists() {
    const r = await this.request('/playlist/list');
    return r?.list || [];
  }

  async playlistDetail(guid) {
    return this.request(`/playlist/detail${this.qs({ guid })}`);
  }

  /** 歌单曲目（playlist/detail 只给元信息，曲目要单独取） */
  async playlistTracks(guid, { page = 1, size = 200 } = {}) {
    const r = await this.request(
      `/track/playlist-detail/list${this.qs({ page, playlistGUID: guid, size })}`,
    );
    return { list: r?.list || [], total: r?.total ?? 0 };
  }

  async albumTracks(guid, { page = 1, size = 200 } = {}) {
    const r = await this.request(
      `/track/album-detail/list${this.qs({ page, albumGUID: guid, size })}`,
    );
    return { list: r?.list || [], total: r?.total ?? 0 };
  }

  async artistTracks(guid, { page = 1, size = 200 } = {}) {
    const r = await this.request(
      `/track/artist-detail/list${this.qs({ page, artistGUID: guid, size })}`,
    );
    return { list: r?.list || [], total: r?.total ?? 0 };
  }

  // ---------- 最近播放 ----------
  async history({ page = 1, size = 60 } = {}) {
    const r = await this.request(`/play-history/list${this.qs({ page, size })}`);
    return { list: r?.list || [], total: r?.total ?? 0 };
  }

  // ---------- 歌词 ----------
  /** 返回解析后的歌词行 [{t, text}] */
  async lyrics(trackGuid) {
    if (!trackGuid) return [];
    try {
      const r = await this.request(`/lyric/list${this.qs({ trackGUID: trackGuid })}`);
      const list = r?.list || [];
      if (!list.length) return [];
      const preferred = r?.preferred;
      const hit = list.find((x) => x.guid === preferred) || list[0];
      return hit?.content ? parseLrc(hit.content) : [];
    } catch {
      return [];
    }
  }

  // ---------- 媒体地址 ----------
  /** 封面：统一走 /static/cover?coverId=&size=（返回 webp/png） */
  coverUrl(coverId, size) {
    if (!coverId) return '';
    return this.mediaPath(`/static/cover${this.qs({ coverId, size })}`);
  }

  streamUrl(trackGuid) {
    return this.mediaPath(`/track/stream${this.qs({ guid: trackGuid })}`);
  }
}

/**
 * ---------------- FN Connect（飞牛 ID 远程访问） ----------------
 *
 * 飞牛的中继域名不是固定的：不同账号可能落在不同域名通道上
 * （老的是 <id>.fnid.fnos.net，现在常见 <id>.fnos.net，以后还可能换）。
 * 所以飞牛 ID 不做后缀拼接，而是问官方接口要真实地址：
 *
 *   POST https://fnos.net/api/v1/fn/con   { fnId }
 *   → { fn: ["yourname.fnos.net:443"], ipv4: [...], port: { httpPort, httpsPort } }
 *
 * 该接口要两个签名头：
 *   fn-sign = sha256("trim_connect`<id>`<ms>`anna")
 *   authx   = nonce=..&timestamp=..&sign=md5(<PREFIX>_<path>_<nonce>_<ts>_md5(body)_<apiKey>)
 * 前端在 http 页面拿不到 crypto.subtle，所以 md5/sha256 都用纯 JS 实现。
 */
const FN_CON_URL = 'https://fnos.net/api/v1/fn/con';
const FN_CON_PATH = '/api/v1/fn/con';
const FN_SIGN_PREFIX = 'NDzZTVxnRKP8Z0jXg1VAMonaG8akvh';
const FN_API_KEY = 'zIGtkc3dqZnJpd29qZXJqa2w7c';

/** 是否像一个纯飞牛 ID（没有协议、点、端口、斜杠） */
export function isFnid(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, '');
  return /^[a-z0-9][a-z0-9-]*$/i.test(s);
}

/** 从 ID / <id>.fnos.net / <id>.fnid.fnos.net / fnos.net/<id> 里取出纯 ID */
export function fnidFrom(raw) {
  let s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return '';
  s = s.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const host = s.split('/')[0].toLowerCase();
  const rest = s.slice(host.length).replace(/^\/+/, '');
  if (host === 'fnos.net' || host === 'www.fnos.net') {
    // 门户形式：https://fnos.net/yourname
    const seg = rest.split('/')[0].replace(/[^a-z0-9-]/gi, '');
    return /^[a-z0-9][a-z0-9-]*$/i.test(seg) ? seg : '';
  }
  if (/\.fnid\.fnos\.net$/.test(host)) return host.replace(/\.fnid\.fnos\.net$/, '');
  if (/\.fnos\.net$/.test(host)) return host.replace(/\.fnos\.net$/, '').split('.').pop();
  return isFnid(s) ? s.toLowerCase() : '';
}

/** 让 "host:443" → "https://host"，其它端口原样带上 */
function relayToBase(hostPort) {
  const h = String(hostPort || '').trim().replace(/^https?:\/\//i, '');
  if (!h) return '';
  const m = h.match(/^(.*):(\d{2,5})$/);
  if (!m) return `https://${h}`;
  return m[2] === '443' ? `https://${m[1]}` : `https://${m[1]}:${m[2]}`;
}

/**
 * 问 FN Connect 要这个 ID 的真实中继地址。
 * 返回 { hosts, ipv4, ports }，失败抛错（调用方自行兜底）。
 */
export async function resolveFnid(ctx, fnid, timeout = 4000) {
  const body = JSON.stringify({ fnId: fnid });
  const ts = Date.now();
  const nonce = String(Math.floor(Math.random() * 900000) + 100000);
  const authx = `nonce=${nonce}&timestamp=${ts}&sign=${md5Hex(
    [FN_SIGN_PREFIX, FN_CON_PATH, nonce, ts, md5Hex(body), FN_API_KEY].join('_'),
  )}`;
  const fnSign = sha256Hex(['trim_connect', fnid, ts, 'anna'].join('`'));
  const res = await ctx.api.network.request({
    request: {
      targetUrl: FN_CON_URL,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept-Encoding': 'identity',
        authx,
        'fn-sign': fnSign,
      },
      body,
      timeout,
    },
  });
  const data = unwrap(res);
  if (!data || typeof data !== 'object') throw new Error('FN Connect 没有返回这个 ID 的信息');
  return {
    hosts: Array.isArray(data.fn) ? data.fn.filter(Boolean) : [],
    ipv4: Array.isArray(data.ipv4) ? data.ipv4.filter(Boolean) : [],
    ports: data.port || {},
  };
}

/**
 * 候选地址（异步版，登录/设置窗口用这个）：
 *   纯飞牛 ID  → 先问官方要真实中继域名，再退回猜测的老域名
 *   飞牛门户   → https://fnos.net/<id> 先按 ID 解析
 *   完整地址   → 原样优先，另外补上解析到的中继域名
 */
export async function candidatesFor(ctx, raw, opts = {}) {
  const out = [];
  const add = (u) => {
    const n = normalizeBase(u, '');
    if (n && !out.includes(n)) out.push(n);
  };
  const s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return out;

  // 门户地址（fnos.net/<id>）本身不是接口，直接按 ID 解析
  const isPortal = /^https?:\/\/(www\.)?fnos\.net\//i.test(s);
  const literal = /^https?:\/\//i.test(s) && !isPortal ? normalizeBase(s, '') : '';
  const litHost = literal ? literal.replace(/^https?:\/\//i, '').split('/')[0] : '';
  // 中继域名（yourname.fnos.net / yourname.fnid.fnos.net）在 NAS 容器内 DNS 解析不稳定，
  // 不能排在接口地址第一顺位 —— 否则登录探测那一刻通了、之后拉列表就 no such host。
  // 这类地址降级到内网 IP 之后再用。
  const litIsRelay = /(^|\.)fnos\.net$/i.test(litHost.replace(/:\d+$/, ''));
  if (literal && !litIsRelay) add(literal);

  const id = fnidFrom(s);
  if (!id) return out.length ? out : baseCandidates(s);

  try {
    const r = await resolveFnid(ctx, id, opts.timeout);
    // JSON 接口全部经面板服务端(templateProxy)发出，服务端就在 NAS 本机，
    // 所以官方解析出的内网 IP 才是最稳定可达的地址 —— 必须优先于中继域名。
    // 中继域名(xxx.fnos.net)在 NAS 容器内 DNS 常常解析不了（bad address / no such host），
    // 之前把它排第一，导致「登录探测恰好通、存下来后拉列表全失败」。
    // 内网 IP 无条件加入（与浏览器所在网络无关），逐个探测，谁通谁上。
    for (const ip of r.ipv4) {
      add(`http://${ip}:${r.ports.httpPort || DEFAULT_HTTP_PORT}`);
      if (r.ports.httpsPort) add(`https://${ip}:${r.ports.httpsPort}`);
    }
    if (literal && litIsRelay) add(literal);
    for (const h of r.hosts) add(relayToBase(h));
  } catch {
    /* 解析失败（离线/接口变更）：继续用下面的兜底 */
    if (literal && litIsRelay) add(literal);
  }

  // 兜底：历史上用过的两种域名通道，接口不可用时仍然有机会连上
  add(`https://${id}.fnos.net`);
  add(`https://${id}.fnid.fnos.net`);
  return out;
}

function browserHost() {
  try {
    return typeof window !== 'undefined' ? window.location.hostname : '';
  } catch {
    return '';
  }
}

/**
 * 把用户在登录页填的东西解析成「候选服务器地址」列表，按可信度排序。
 * 支持四种填法：
 *   1. 飞牛 ID            yourname            → 先问 FN Connect 要真实中继域名（见 candidatesFor）
 *   2. FN Connect 域名    yourname.fnos.net   → https://yourname.fnos.net
 *   3. 内网 IP           192.168.1.10        → http://192.168.1.10:5666
 *   4. 完整地址           http://ip:5666      → 原样
 * 返回的每项都已是「到 /music 之前」的根地址，可直接给 FnApi.configure()。
 */
export function baseCandidates(raw) {
  let s = String(raw || '').trim().replace(/\s+/g, '');
  if (!s) return [];
  const out = [];
  const push = (u) => {
    const n = normalizeBase(u, '');
    if (n && !out.includes(n)) out.push(n);
  };

  // 0) 飞牛门户地址 https://fnos.net/<id>：换成中继域名试试
  const id = fnidFrom(s);
  if (id && /^https?:\/\/(www\.)?fnos\.net\//i.test(s)) {
    push(`https://${id}.fnos.net`);
    push(`https://${id}.fnid.fnos.net`);
    return out;
  }

  // 1) 已经带协议：原样用它（normalizeBase 会去掉多余的 /music 路径）
  if (/^https?:\/\//i.test(s)) {
    push(s);
    return out;
  }

  s = s.replace(/\/+$/, '');
  const host = s.split('/')[0];
  if (!host) return out;
  const hasPort = /:\d{2,5}$/.test(host);
  const bare = host.replace(/:\d{2,5}$/, '');

  // 2) 飞牛 ID：纯字母/数字/短横线，没有点也没有端口
  if (/^[a-z0-9][a-z0-9-]*$/i.test(bare) && !host.includes('.') && !hasPort) {
    push(`https://${bare}.fnos.net`);
    push(`https://${bare}.fnid.fnos.net`);
    return out;
  }

  // 3) FN Connect 域名（新老两种）
  if (/\.fnos\.net$/i.test(bare)) {
    if (/\.fnid\.fnos\.net$/i.test(bare)) {
      push(`https://${bare}`);
      push(`https://${bare.replace(/\.fnid\.fnos\.net$/i, '.fnos.net')}`);
    } else {
      push(`https://${bare}`);
      push(`https://${bare.replace(/\.fnos\.net$/i, '.fnid.fnos.net')}`);
    }
    return out;
  }

  // 4) 带端口的地址：http 优先，再试 https
  if (hasPort) {
    push(`http://${host}`);
    push(`https://${host}`);
    return out;
  }

  // 5) 只有一个 IP：飞牛 Web 服务默认 5666(http) / 5667(https)
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    push(`http://${host}:${DEFAULT_HTTP_PORT}`);
    push(`https://${host}:${DEFAULT_HTTPS_PORT}`);
    push(`http://${host}`);
    return out;
  }

  // 6) 普通域名：内网域名先试 http，其余先试 https
  if (isPrivateHost(bare)) {
    push(`http://${host}`);
    push(`https://${host}`);
  } else {
    push(`https://${host}`);
    push(`http://${host}`);
  }
  return out;
}
