/**
 * 全局播放器（单例）
 * 卡片与主页面共享同一个播放状态。
 */
import { FnApi, AuthError, makeDeviceId, normalizeBase } from './api.js';
import { CFG_NODE, detectRelay } from './config.js';
import { activeIndex } from './lrc.js';

let instance = null;

/** 跨组件（卡片 / 主页面）共享的播放状态缓存键 */
const CACHE_KEY = 'nowPlaying';

export function getPlayer(ctx) {
  if (!instance) instance = new Player(ctx);
  else if (ctx) instance.attach(ctx);
  return instance;
}

export class Player {
  constructor(ctx) {
    this.ctx = ctx;
    this.api = new FnApi(ctx);
    this.api.onAuthRequired = () => this.ensureAuth(true);
    // 音频播放必须依赖浏览器 HTMLAudioElement，SDK 无对应能力（非存储/网络类原生 API）
    this.audio = new Audio();
    this.audio.preload = 'metadata';
    this.queue = [];
    this.index = -1;
    this.subs = new Set();
    this._hydrated = false;
    this.state = {
      cur: null,
      playing: false,
      time: 0,
      duration: 0,
      lyrics: [],
      active: -1,
      lineProgress: 0,
      loadingLyrics: false,
      error: '',
    };
    this._raf = 0;
    this._lastEmit = 0;
    this._bindAudio();
  }

  attach(ctx) {
    this.ctx = ctx;
    this.api.ctx = ctx;
    this.api.onAuthRequired = () => this.ensureAuth(true);
  }

  /** 退出登录：丢弃令牌、账号密码、播放队列与缓存，回到干净状态 */
  reset() {
    this.api.setToken('');
    this._cfg = {};
    this.queue = [];
    this.index = -1;
    this._hydrated = false;
    this._authPromise = null;
    this.state = {
      cur: null,
      playing: false,
      time: 0,
      duration: 0,
      lyrics: [],
      active: -1,
      lineProgress: 0,
      loadingLyrics: false,
      error: '',
    };
    try {
      this.audio.pause();
    } catch {
      /* ignore */
    }
    try {
      const c = this._cache();
      if (c?.del) c.del(CACHE_KEY).catch(() => {});
    } catch {
      /* ignore */
    }
    this.emit(true);
  }

  setBase(base) {
    this.api.configure(base);
  }

  /**
   * 应用完整配置：服务器地址 + 账号密码 + 外网媒体地址
   * cfg = { baseUrl, username, password, wanUrl, token, deviceId }
   */
  setConfig(cfg = {}, networkMode) {
    const base = cfg.baseUrl || cfg.base;
    this._cfg = { ...(this._cfg || {}), ...cfg };
    this.api.configure(base);
    if (networkMode) this.api.setNetworkMode(networkMode);
    const mediaOpts = {
      lanMedia: this.api.base,
      wanMedia: this._cfg.wanUrl || '',
      networkMode: networkMode || globalThis.__spNetworkMode,
      mode: 'auto',
      relay: normalizeBase(this._cfg.mediaRelay, ''),
    };
    this.api.applyMedia(mediaOpts);
    if (this._cfg.token) this.api.setToken(this._cfg.token);
    // 没手填中转地址时自动探测：HTTPS 页面优先同源 /fnrelay，内网 HTTP 试 IP:18086。
    // 本地音频必须带 Authorization 头，浏览器原生 <audio> 做不到。
    if (!mediaOpts.relay) {
      const snapshot = this._cfg;
      detectRelay(snapshot, false, this.ctx?.api).then((relay) => {
        if (relay && this._cfg === snapshot) this.api.applyMedia({ ...mediaOpts, relay });
      });
    }
    return this.api.mediaBase;
  }

  /**
   * 确保处于已登录状态：
   * 先用缓存 token 校验，失效则用账号密码重新登录；token 存回 dataNode 供卡片/页面共享。
   */
  ensureAuth(force = false) {
    if (force) this.api.setToken('');
    if (!this._authPromise) {
      this._authPromise = this._doAuth().finally(() => {
        this._authPromise = null;
      });
    }
    return this._authPromise;
  }

  async _doAuth() {
    const cfg = this._cfg || {};
    const api = this.api;

    if (api.token) {
      try {
        await api.me();
        return true;
      } catch (e) {
        if (!(e instanceof AuthError)) throw e;
        api.setToken('');
      }
    }
    if (cfg.token) {
      api.setToken(cfg.token);
      try {
        await api.me();
        return true;
      } catch (e) {
        if (!(e instanceof AuthError)) throw e;
        api.setToken('');
      }
    }
    if (!cfg.username || !cfg.password) {
      throw new Error('请先在设置里填写服务器地址、用户名和密码');
    }
    const deviceId = cfg.deviceId || makeDeviceId();
    const { token } = await api.login(cfg.username, cfg.password, deviceId);
    cfg.token = token;
    cfg.deviceId = deviceId;
    this._cfg = cfg;
    this._persistSession(token, deviceId);
    return true;
  }

  _persistSession(token, deviceId) {
    try {
      const d = this.ctx?.api?.dataNode?.user;
      if (d?.setByKeys) d.setByKeys(CFG_NODE, { token, deviceId }).catch(() => {});
    } catch {
      /* 存不上也不影响本次使用 */
    }
  }

  // ---------- 跨组件状态共享 ----------
  _cache() {
    try {
      return this.ctx?.api?.localCache?.app || null;
    } catch {
      return null;
    }
  }

  /** 卡片独立文档里没有播放记录，从缓存回填当前曲目 */
  async hydrate() {
    if (this._hydrated || this.state.cur) return;
    this._hydrated = true;
    const cache = this._cache();
    if (!cache) return;
    let saved;
    try {
      saved = await cache.get(CACHE_KEY);
    } catch {
      return;
    }
    if (!saved || !saved.track || !saved.track.guid) return;
    if (this.state.cur) return;
    this.queue = Array.isArray(saved.queue) && saved.queue.length ? saved.queue : [saved.track];
    this.index = saved.index >= 0 ? saved.index : 0;
    const st = this.state;
    st.cur = saved.track;
    st.duration = (saved.track.duration || 0) / 1000;
    st.loadingLyrics = true;
    this.emit(true);
    try {
      st.lyrics = await this.api.lyrics(saved.track.guid);
    } catch {
      st.lyrics = [];
    } finally {
      st.loadingLyrics = false;
      this.emit(true);
    }
  }

  async _persist() {
    const cache = this._cache();
    if (!cache) return;
    try {
      await cache.set(
        CACHE_KEY,
        {
          track: this.state.cur,
          queue: this.queue.slice(0, 300),
          index: this.index,
          at: Date.now(),
        },
        60 * 60 * 24 * 7,
      );
    } catch {
      /* 忽略缓存失败 */
    }
  }

  // ---------- 订阅 ----------
  sub(fn) {
    this.subs.add(fn);
    return () => this.subs.delete(fn);
  }

  emit(force = false) {
    const now = performance.now();
    if (!force && now - this._lastEmit < 60) return;
    this._lastEmit = now;
    this.subs.forEach((fn) => {
      try {
        fn(this.state, force);
      } catch {
        /* ignore */
      }
    });
  }

  // ---------- 音频事件 ----------
  _bindAudio() {
    const a = this.audio;
    a.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(a.duration)) this.state.duration = a.duration;
      this.emit(true);
    });
    a.addEventListener('play', () => {
      this.state.playing = true;
      this._startRaf();
      this.emit(true);
    });
    a.addEventListener('pause', () => {
      this.state.playing = false;
      this._stopRaf();
      this.emit(true);
    });
    a.addEventListener('ended', () => {
      this.next();
    });
    a.addEventListener('error', () => {
      this.state.playing = false;
      const https = typeof location !== 'undefined' && location.protocol === 'https:';
      this.state.error = this.api.mediaRelay
        ? '音频加载失败：媒体中转不可达或令牌已失效。请在设置里点「自动探测」，或检查反代 /fnrelay 是否指向 18086 端口。'
        : https
          ? '本地音乐需要媒体中转。请在 NAS 上部署 relay（docker compose up -d），并在反代把 /fnrelay 指向 http://127.0.0.1:18086；应用会自动探测，无需手填。'
          : '本地音乐需要媒体中转（浏览器 <audio> 无法携带 Authorization 头）。请在设置 → 高级选项部署中转，或点「自动探测」。';
      this._stopRaf();
      this.emit(true);
    });
  }

  _startRaf() {
    if (this._raf) return;
    const tick = () => {
      if (!this.audio) return;
      const st = this.state;
      const t = this.audio.currentTime || 0;
      st.time = t;
      if (Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
        st.duration = this.audio.duration;
      }
      const idx = activeIndex(st.lyrics, t);
      st.active = idx;
      if (idx >= 0 && idx < st.lyrics.length) {
        const start = st.lyrics[idx].t;
        const end = idx + 1 < st.lyrics.length ? st.lyrics[idx + 1].t : (st.duration || start + 4);
        st.lineProgress = Math.max(0, Math.min(1, (t - start) / Math.max(0.2, end - start)));
      } else {
        st.lineProgress = 0;
      }
      this.emit();
      if (!this.audio.paused && !this.audio.ended) {
        this._raf = requestAnimationFrame(tick);
      } else {
        this._raf = 0;
      }
    };
    this._raf = requestAnimationFrame(tick);
  }

  _stopRaf() {
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
  }

  // ---------- 播放控制 ----------
  async playTrack(track, queue) {
    if (!track || !track.guid) return;
    if (Array.isArray(queue) && queue.length) {
      this.queue = queue.slice();
    } else if (!this.queue.length) {
      this.queue = [track];
    }
    const idx = this.queue.findIndex((x) => x.guid === track.guid);
    this.index = idx >= 0 ? idx : 0;
    if (idx < 0) this.queue = [track];

    const st = this.state;
    st.cur = track;
    st.lyrics = [];
    st.active = -1;
    st.lineProgress = 0;
    st.time = 0;
    st.duration = (track.duration || 0) / 1000;
    st.error = '';
    st.loadingLyrics = true;
    this.emit(true);
    this._persist();

    this.audio.src = this.api.streamUrl(track.guid);
    this.audio.load();
    try {
      const p = this.audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      /* ignore */
    }

    // 歌词（不阻塞播放）
    const guid = track.guid;
    try {
      const lines = await this.api.lyrics(guid);
      if (this.state.cur?.guid === guid) {
        this.state.lyrics = lines || [];
        this.state.active = activeIndex(this.state.lyrics, this.state.time);
      }
    } catch {
      if (this.state.cur?.guid === guid) this.state.lyrics = [];
    } finally {
      if (this.state.cur?.guid === guid) {
        this.state.loadingLyrics = false;
        this.emit(true);
      }
    }
  }

  toggle() {
    if (!this.state.cur) return;
    // 从缓存回填的曲目还没挂到 audio 上，先起播
    if (!this.audio.currentSrc && !this.audio.src) {
      this.playTrack(this.state.cur, this.queue);
      return;
    }
    if (this.audio.paused) {
      const p = this.audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else {
      this.audio.pause();
    }
  }

  next() {
    if (!this.queue.length) return;
    const ni = (this.index + 1) % this.queue.length;
    this.playTrack(this.queue[ni], this.queue);
  }

  prev() {
    if (!this.queue.length) return;
    if (this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      return;
    }
    const pi = (this.index - 1 + this.queue.length) % this.queue.length;
    this.playTrack(this.queue[pi], this.queue);
  }

  seek(sec) {
    if (!Number.isFinite(sec)) return;
    const d = this.audio.duration || this.state.duration || 0;
    this.audio.currentTime = Math.max(0, Math.min(d - 0.2, sec));
    this.emit(true);
  }

  seekRatio(r) {
    const d = this.audio.duration || this.state.duration || 0;
    if (d > 0) this.seek(d * Math.max(0, Math.min(1, r)));
  }

  destroy() {
    this._stopRaf();
    this.subs.clear();
  }
}
