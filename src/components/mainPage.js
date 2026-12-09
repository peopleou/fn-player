import { html, css } from 'lit';
import { MUSIC_ICON } from '../lib/brand.js';
import { SunPanelPageElement } from '@sun-panel/micro-app';
import { configRev, hexA, isConfigured, loadConfig, styleOf } from '../lib/config.js';
import { getPlayer } from '../lib/player.js';
import { fmtTime } from '../lib/lrc.js';
import './loginPanel.js';

const PAGE_SIZE = 80;
const LYRIC_LINE_H = 46;

export class MainPage extends SunPanelPageElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    ready: { state: true },
    needLogin: { state: true },
    view: { state: true },
    mode: { state: true },
    q: { state: true },
    loading: { state: true },
    loadingMore: { state: true },
    err: { state: true },
    list: { state: true },
    total: { state: true },
    listTitle: { state: true },
    playlists: { state: true },
    st: { state: true },
    userName: { state: true },
    toast: { state: true },
  };

  constructor() {
    super();
    this.ready = false;
    this.needLogin = false;
    this.view = 'list';
    this.mode = 'library';
    this.q = '';
    this.loading = false;
    this.loadingMore = false;
    this.err = '';
    this.list = [];
    this.total = 0;
    this.listTitle = '全部歌曲';
    this.playlists = [];
    this.st = {};
    this.userName = '';
    this.toast = '';
    this._unsub = null;
    this._lastSt = 0;
    this._style = styleOf({});
    this._rev = 0;
    this._revTimer = null;
  }

  async onInitialized() {
    let cfg;
    try {
      cfg = await loadConfig(this.spCtx.api, this.spCtx?.widgetInfo?.config);
    } catch {
      cfg = { baseUrl: '' };
    }
    this._cfg = cfg;
    this._style = styleOf(cfg);
    await this._watchConfig();
    if (!isConfigured(cfg)) {
      this.needLogin = true;
      this.ready = true;
      return;
    }
    await this._boot(cfg);
  }

  /** 设置窗口保存后（另一个文档），轮询感知并刷新名称/配色 */
  async _watchConfig() {
    if (this._revTimer) return;
    this._rev = await configRev(this.spCtx.api);
    this._revTimer = this.spCtx.api.timer.setInterval(async () => {
      const rev = await configRev(this.spCtx.api);
      if (rev === this._rev) return;
      this._rev = rev;
      this._reloadCfg();
    }, 1500);
  }

  async _reloadCfg() {
    let cfg;
    try {
      cfg = await loadConfig(this.spCtx.api, this.spCtx?.widgetInfo?.config);
    } catch {
      return;
    }
    const connChanged =
      cfg.baseUrl !== this._cfg?.baseUrl || cfg.username !== this._cfg?.username || cfg.password !== this._cfg?.password;
    this._cfg = cfg;
    this._style = styleOf(cfg);
    if (!isConfigured(cfg)) {
      this.needLogin = true;
      this.requestUpdate();
      return;
    }
    if (connChanged) await this._boot(cfg);
    else this.requestUpdate();
  }

  /** 登录成功后：接管配置并拉起数据 */
  async _boot(cfg) {
    const player = getPlayer(this.spCtx);
    this._player = player;
    this.needLogin = false;
    player.setConfig(cfg, this.spCtx?.networkMode);
    this._api = player.api;
    this.ready = true;

    if (this._unsub) this._unsub();
    this._unsub = player.sub((st, force) => {
      const now = performance.now();
      if (!force && now - this._lastSt < 220) return;
      this._lastSt = now;
      this.st = { ...st };
    });
    this.st = { ...player.state };

    this._guard(async () => {
      await player.ensureAuth();
      try {
        const me = await player.api.me();
        this.userName = me?.name || me?.nickname || me?.user?.name || cfg.username || '';
      } catch {
        this.userName = cfg.username || '';
      }
    }).then(() => {
      player.hydrate();
      this.loadLibrary();
      this.loadPlaylists();
    });
  }

  _onLogin(e) {
    e.stopPropagation();
    // 先记下本次生效的配置，轮询比较时以它为准，避免刚登录就被判定“连接变化”而重复加载
    this._cfg = e.detail;
    this._style = styleOf(e.detail);
    this._boot(e.detail);
    const name = e.detail?.serverName || '飞牛音乐';
    this._showToast(`登录成功，已连接 ${name}`);
  }

  /** 轻量提示条，几秒后自动消失 */
  _showToast(msg) {
    this.toast = msg;
    this.spCtx?.api?.timer?.clearTimeout(this._toastTimer);
    this._toastTimer = this.spCtx?.api?.timer?.setTimeout(() => {
      this.toast = '';
    }, 3200);
  }

  onNetworkModeChanged() {
    if (this._cfg) {
      getPlayer(this.spCtx).setConfig(this._cfg, this.spCtx?.networkMode);
      this.requestUpdate();
    }
  }

  onDisconnected() {
    if (this._unsub) this._unsub();
    this._unsub = null;
    if (this._revTimer) this.spCtx?.api?.timer?.clearInterval(this._revTimer);
    this._revTimer = null;
  }

  async _guard(fn) {
    this.loading = true;
    this.err = '';
    try {
      await fn();
    } catch (e) {
      this.err = e?.message || String(e);
    } finally {
      this.loading = false;
    }
  }

  async loadLibrary() {
    await this._guard(async () => {
      const r = await this._api.tracks({ page: 1, size: PAGE_SIZE });
      this.list = (r.list || []).map((t) => normalizeTrack(t));
      this.total = r.total || this.list.length;
      this.listTitle = '全部歌曲';
      this.mode = 'library';
      this.q = '';
    });
  }

  async loadPlaylists() {
    try {
      this.playlists = await this._api.playlists();
    } catch {
      this.playlists = [];
    }
  }

  async loadHistory() {
    await this._guard(async () => {
      const r = await this._api.history({ page: 1, size: PAGE_SIZE });
      this.list = (r.list || []).map((t) => normalizeTrack(t));
      this.total = r.total || this.list.length;
      this.listTitle = '最近播放';
      this.mode = 'history';
      this.q = '';
    });
  }

  async openPlaylist(pl) {
    await this._guard(async () => {
      // detail 只含元信息，曲目另取
      const r = await this._api.playlistTracks(pl.guid, { page: 1, size: 300 });
      this.list = (r.list || []).map((t) => normalizeTrack(t));
      this.total = r.total || this.list.length;
      this.listTitle = pl.name || '歌单';
      this.mode = 'playlist';
      this.q = '';
    });
  }

  async doSearch() {
    const q = String(this.q || '').trim();
    if (!q) {
      await this.loadLibrary();
      return;
    }
    await this._guard(async () => {
      const hits = await this._api.searchTracks(q, 100);
      this.list = hits.map((t) => normalizeTrack(t));
      this.total = this.list.length;
      this.listTitle = `“${q}” 的搜索结果`;
      this.mode = 'search';
    });
  }

  /** 滚动到底自动续 80 首 */
  async _onScroll(e) {
    const el = e.currentTarget;
    if (this.mode !== 'library' || this.loadingMore) return;
    if (this.list.length >= this.total) return;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - 120) return;
    this.loadingMore = true;
    try {
      const page = Math.floor(this.list.length / PAGE_SIZE) + 1;
      const r = await this._api.tracks({ page, size: PAGE_SIZE });
      const more = (r.list || []).map((t) => normalizeTrack(t));
      const seen = new Set(this.list.map((t) => t.guid));
      this.list = [...this.list, ...more.filter((t) => !seen.has(t.guid))];
      this.total = r.total || this.total;
    } catch {
      /* 失败就保持现状 */
    } finally {
      this.loadingMore = false;
    }
  }

  play(track) {
    this._player.playTrack(track, this.list);
  }

  openConfig() {
    try {
      this.spCtx.api.window.open({ componentName: 'fnplayer-config', title: `${this._style.serverName} · 设置` });
    } catch {
      /* ignore */
    }
  }

  _seek(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    this._player.seekRatio((e.clientX - rect.left) / Math.max(1, rect.width));
  }

  _artist(t) {
    if (!t) return '';
    if (t.artist) return t.artist;
    if (Array.isArray(t.artists)) return t.artists.map((a) => a.name).join(' / ');
    return '';
  }

  _cover(t, size) {
    if (!t || !t.coverId) return '';
    return this._api ? this._api.coverUrl(t.coverId, size) : '';
  }

  _toggleView() {
    this.view = this.view === 'now' ? 'list' : 'now';
  }

  // ---------------- 顶部 ----------------
  _topbar() {
    return html`
      <div class="topbar">
        <div class="brand">
          <img class="brand-dot" src=${MUSIC_ICON} alt="" />
          <span class="brand-name">${this._style.serverName}</span>
        </div>
        <div class="search">
          <svg class="search-ico" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="7"></circle>
            <path d="M20 20l-3.5-3.5"></path>
          </svg>
          <input
            type="search"
            placeholder="搜索歌曲、歌手、专辑"
            .value=${this.q}
            @input=${(e) => {
              this.q = e.target.value;
            }}
            @keydown=${(e) => {
              if (e.key === 'Enter') this.doSearch();
            }}
          />
          ${this.q
            ? html`<button
                class="clear"
                title="清空"
                @click=${() => {
                  this.q = '';
                  this.loadLibrary();
                }}
              >
                ✕
              </button>`
            : ''}
        </div>
        <div class="topbar-gap"></div>
        <button class="tb-btn" title="重新加载曲库" @click=${() => this.loadLibrary()}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M20 11a8 8 0 1 0-2.3 5.7"></path>
            <path d="M20 5v6h-6"></path>
          </svg>
        </button>
        <button class="tb-btn" title="设置" @click=${() => this.openConfig()}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3"></circle>
            <path
              d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a1.7 1.7 0 0 0-1.6-1H1a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 2.6 9a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 7 4.6h.1A1.7 1.7 0 0 0 8.6 3V3a2 2 0 1 1 4 0v.1A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 19.4 9v.1a1.7 1.7 0 0 0 1.6 1.5H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
            ></path>
          </svg>
        </button>
        <button class="tb-user" title="账号 / 设置" @click=${() => this.openConfig()}>
          <span class="ava">${(this.userName || '飞').slice(0, 1).toUpperCase()}</span>
          ${this.userName ? html`<span class="tb-user-name">${this.userName}</span>` : ''}
        </button>
      </div>
    `;
  }

  // ---------------- 侧栏 ----------------
  _sidebar() {
    return html`
      <aside class="side">
        <div class="side-title">媒体库</div>
        <div class="nav ${this.mode === 'library' ? 'on' : ''}" @click=${() => this.loadLibrary()}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor">
            <path d="M4 5h16v2H4zm0 6h16v2H4zm0 6h10v2H4z" />
          </svg>
          <span>全部歌曲</span>
        </div>
        <div class="nav ${this.mode === 'history' ? 'on' : ''}" @click=${() => this.loadHistory()}>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="9"></circle>
            <path d="M12 7v5l3 2"></path>
          </svg>
          <span>最近播放</span>
        </div>

        <div class="side-title mt">我的歌单</div>
        <div class="pl-scroll">
          ${this.playlists.length
            ? this.playlists.map(
                (pl) => html`
                  <div
                    class="nav sub ${this.mode === 'playlist' && this._plGuid === pl.guid ? 'on' : ''}"
                    title=${pl.name || ''}
                    @click=${() => {
                      this._plGuid = pl.guid;
                      this.openPlaylist(pl);
                    }}
                  >
                    <span class="pl-name">${pl.name || '未命名歌单'}</span>
                  </div>
                `,
              )
            : html`<div class="side-empty">暂无歌单</div>`}
        </div>
      </aside>
    `;
  }

  // ---------------- 列表 ----------------
  _rows() {
    if (this.loading && !this.list.length) {
      return html`<div class="state"><span class="spin"></span>正在加载…</div>`;
    }
    if (this.err) {
      return html`
        <div class="state err">
          <div>${this.err}</div>
          <button class="mini" @click=${() => this.loadLibrary()}>重试</button>
        </div>
      `;
    }
    if (!this.list.length) return html`<div class="state">这里还没有歌曲</div>`;
    return html`
      <div class="rows" @scroll=${this._onScroll}>
        <div class="row head">
          <div class="c-idx">#</div>
          <div class="c-main">标题</div>
          <div class="c-album">专辑</div>
          <div class="c-dur">时长</div>
        </div>
        ${this.list.map((t, i) => {
          const active = this.st?.cur?.guid === t.guid;
          const cv = this._cover(t, 96);
          return html`
            <div class="row ${active ? 'active' : ''}" @dblclick=${() => this.play(t)} @click=${() => this.play(t)}>
              <div class="c-idx">
                ${active
                  ? html`<span class="bars ${this.st?.playing ? 'go' : ''}"><i></i><i></i><i></i></span>`
                  : html`<span class="no">${i + 1}</span>`}
              </div>
              <div class="c-main">
                <div class="c-cover">
                  ${cv ? html`<img src=${cv} alt="" loading="lazy" />` : html`<span>♪</span>`}
                </div>
                <div class="c-text">
                  <div class="t-title">${t.title}</div>
                  <div class="t-artist">${this._artist(t) || '未知歌手'}</div>
                </div>
              </div>
              <div class="c-album">${t.album?.name || '—'}</div>
              <div class="c-dur">${fmtTime((t.duration || 0) / 1000)}</div>
            </div>
          `;
        })}
        ${this.mode === 'library' && this.list.length < this.total
          ? html`<div class="more">${this.loadingMore ? '加载中…' : `继续下滑加载剩余 ${this.total - this.list.length} 首`}</div>`
          : ''}
      </div>
    `;
  }

  _listView() {
    return html`
      <div class="list-head">
        <div class="lh-title">${this.listTitle}</div>
        <div class="lh-count">${this.total ? `${this.total} 首` : ''}</div>
        <div class="lh-gap"></div>
        ${this.list.length
          ? html`<button class="play-all" @click=${() => this.play(this.list[0])}>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                <path d="M8 5v14l11-7z" />
              </svg>
              播放全部
            </button>`
          : ''}
      </div>
      ${this._rows()}
    `;
  }

  // ---------------- 播放页（歌词） ----------------
  _nowView() {
    const st = this.st || {};
    const t = st.cur;
    if (!t) {
      return html`
        <div class="now-empty">
          <div class="ne-ico">♪</div>
          <div>还没有在播放的歌曲</div>
          <button class="mini" @click=${() => (this.view = 'list')}>去曲库挑一首</button>
        </div>
      `;
    }
    const cover = this._cover(t, 600);
    const lines = st.lyrics || [];
    const active = st.active;
    const idx = active < 0 ? 0 : active;
    return html`
      <div class="now">
        ${cover
          ? html`<div class="now-bg" style="background-image:url('${cover}')"></div>`
          : ''}
        <div class="now-veil"></div>
        <div class="now-inner">
          <div class="now-left">
            <div class="now-cover">
              ${cover ? html`<img src=${cover} alt="" />` : html`<span>♪</span>`}
            </div>
            <div class="now-title">${t.title}</div>
            <div class="now-artist">${this._artist(t) || '未知歌手'}</div>
            ${t.album?.name ? html`<div class="now-album">${t.album.name}</div>` : ''}
          </div>
          <div class="now-right">
            ${lines.length
              ? html`
                  <div class="lyr-clip">
                    <div class="lyr-inner" style="transform:translateY(${-(idx + 0.5) * LYRIC_LINE_H}px)">
                      ${lines.map(
                        (line, i) => html`
                          <div
                            class="lyr-line ${i === active ? 'on' : ''} ${i < active ? 'past' : ''}"
                            @click=${() => this._player.seek(line.t)}
                          >
                            ${line.text}
                          </div>
                        `,
                      )}
                    </div>
                  </div>
                `
              : html`<div class="lyr-none">${st.loadingLyrics ? '歌词加载中…' : '这首歌没有歌词'}</div>`}
          </div>
        </div>
        <button class="back" @click=${() => (this.view = 'list')}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M15 5l-7 7 7 7"></path>
          </svg>
          返回列表
        </button>
      </div>
    `;
  }

  // ---------------- 播放条 ----------------
  _playerBar() {
    const st = this.st || {};
    const t = st.cur;
    const dur = st.duration || 0;
    const pct = dur > 0 ? Math.min(100, (st.time / dur) * 100) : 0;
    const noCur = !t;
    return html`
      <div class="pbar">
        <div class="pb-meta ${noCur ? 'dim' : ''}" @click=${() => t && this._toggleView()}>
          <div class="pb-cover">
            ${t && this._cover(t, 120)
              ? html`<img src=${this._cover(t, 120)} alt="" />`
              : html`<span>♪</span>`}
          </div>
          <div class="pb-text">
            <div class="pb-title">${t?.title || '未在播放'}</div>
            <div class="pb-artist">${this._artist(t) || this._style.serverName}</div>
          </div>
        </div>

        <div class="pb-mid">
          <div class="pb-ctrl">
            <span class="ctrl-pad" aria-hidden="true"></span>
            <div class="ctrl-main">
              <button class="cbtn" title="上一首" @click=${() => this._player.prev()}>
                <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
                  <path d="M6 6h2v12H6zm3.5 6l8.5 6V6z" />
                </svg>
              </button>
              <button class="cbtn play" @click=${() => this._player.toggle()}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
                  <path d=${st.playing ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M8 5v14l11-7z'} />
                </svg>
              </button>
              <button class="cbtn" title="下一首" @click=${() => this._player.next()}>
                <svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor">
                  <path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" />
                </svg>
              </button>
            </div>
            <div class="ctrl-side">
              <span class="ctrl-sep" aria-hidden="true"></span>
              <button
                class="pb-lyr ${this.view === 'now' ? 'on' : ''}"
                title="歌词"
                @click=${() => this._toggleView()}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9">
                  <path d="M4 6h16M4 12h10M4 18h13"></path>
                </svg>
                <span>词</span>
              </button>
            </div>
          </div>
          <div class="pb-progress">
            <span class="pb-time">${fmtTime(st.time)}</span>
            <div class="pb-track" @click=${this._seek}>
              <div style="width:${pct}%"></div>
            </div>
            <span class="pb-time">${fmtTime(dur)}</span>
          </div>
        </div>
      </div>
    `;
  }

  render() {
    if (this.needLogin) {
      return html`
        <div class="page login-page">
          <fn-login-panel .spCtx=${this.spCtx} @login=${this._onLogin}></fn-login-panel>
        </div>
      `;
    }
    const st = this._style;
    return html`
      <div
        class="page"
        style="--lyr:${hexA(st.lyricColor, 0.32)};--lyr-dim:${hexA(st.lyricColor, 0.62)};
        --lyr-hi:${st.lyricHiColor};--lyr-size:${st.lyricSize}px"
      >
        ${this._topbar()}
        <div class="body">
          ${this._sidebar()}
          <section class="content">${this.view === 'now' ? this._nowView() : this._listView()}</section>
        </div>
        ${this._playerBar()}
        ${this.toast
          ? html`<div class="toast"><span class="toast-mark">✓</span>${this.toast}</div>`
          : ''}
      </div>
    `;
  }

  static styles = css`
    :host {
      display: block;
      height: 100%;
      color: #fff;
      font-family: 'Montserrat', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC',
        'Microsoft YaHei', sans-serif;
      --accent: #fc5732;
      --accent-soft: rgba(252, 87, 50, 0.16);
      --line: rgba(255, 255, 255, 0.08);
      --t1: #fff;
      --t2: rgba(255, 255, 255, 0.66);
      --t3: rgba(255, 255, 255, 0.4);
    }
    * {
      box-sizing: border-box;
    }
    .page {
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden;
      /* 与飞牛音乐官方同一套底色：紫调深灰，不是纯黑 */
      background: linear-gradient(to bottom, #2d293a 0%, #14121b 100%);
    }
    .login-page {
      background: #14121b;
    }

    /* ---------- 成功提示 ---------- */
    .toast {
      position: fixed;
      top: 20px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 90;
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 10px 16px;
      border-radius: 10px;
      background: rgba(22, 40, 30, 0.96);
      border: 1px solid rgba(64, 190, 120, 0.4);
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.42);
      font-size: 13px;
      color: #a8ecc4;
      animation: toast-in 0.26s ease-out;
    }
    .toast-mark {
      width: 20px;
      height: 20px;
      flex: none;
      border-radius: 50%;
      background: #40be78;
      color: #0f1a13;
      font-size: 12px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    @keyframes toast-in {
      from {
        opacity: 0;
        transform: translate(-50%, -8px);
      }
      to {
        opacity: 1;
        transform: translate(-50%, 0);
      }
    }

    /* ---------- 顶栏 ---------- */
    .topbar {
      flex: none;
      height: 60px;
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 0 20px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 9px;
      flex: none;
    }
    .brand-dot {
      width: 23px;
      height: 23px;
      border-radius: 7px;
      display: block;
      flex: none;
      box-shadow: 0 3px 10px rgba(0, 0, 0, 0.4);
    }
    .topbar-gap {
      flex: 1;
    }
    .tb-user {
      display: flex;
      align-items: center;
      gap: 7px;
      height: 32px;
      padding: 0 10px 0 4px;
      border: none;
      border-radius: 16px;
      background: rgba(255, 255, 255, 0.06);
      color: var(--t2);
      cursor: pointer;
      font-size: 12px;
      font-family: inherit;
      transition: all 0.15s;
    }
    .tb-user:hover {
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
    }
    .ava {
      width: 24px;
      height: 24px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 11.5px;
      font-weight: 600;
      color: #fff;
      background: linear-gradient(135deg, #6b5bd2, #b04ac2);
      flex: none;
    }
    .tb-user-name {
      max-width: 84px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .brand-name {
      font-size: 15px;
      font-weight: 600;
      letter-spacing: 0.02em;
    }
    .search {
      flex: 1;
      max-width: 420px;
      height: 34px;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 10px 0 12px;
      border-radius: 9px;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid transparent;
      transition: all 0.15s;
    }
    .search:focus-within {
      background: rgba(255, 255, 255, 0.09);
      border-color: rgba(255, 255, 255, 0.12);
    }
    .search-ico {
      flex: none;
      color: var(--t3);
    }
    .search input {
      flex: 1;
      min-width: 0;
      height: 100%;
      border: none;
      background: transparent;
      color: #fff;
      font-size: 12.5px;
      outline: none;
      font-family: inherit;
    }
    .search input::placeholder {
      color: var(--t3);
    }
    .search input::-webkit-search-cancel-button {
      display: none;
    }
    .clear {
      border: none;
      background: transparent;
      color: var(--t3);
      cursor: pointer;
      font-size: 11px;
      padding: 2px 4px;
    }
    .tb-btn {
      width: 32px;
      height: 32px;
      flex: none;
      border: none;
      border-radius: 8px;
      background: transparent;
      color: var(--t2);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s;
    }
    .tb-btn:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #fff;
    }

    /* ---------- 主体 ---------- */
    .body {
      flex: 1;
      display: flex;
      min-height: 0;
      padding: 0 12px 0 6px;
      gap: 4px;
    }
    .side {
      width: 190px;
      flex: none;
      display: flex;
      flex-direction: column;
      padding: 4px 8px 0 10px;
      min-height: 0;
    }
    .side-title {
      font-size: 10.5px;
      letter-spacing: 0.1em;
      color: var(--t3);
      padding: 6px 10px 8px;
      text-transform: uppercase;
    }
    .side-title.mt {
      margin-top: 14px;
    }
    .nav {
      display: flex;
      align-items: center;
      gap: 8px;
      height: 34px;
      padding: 0 10px;
      border-radius: 8px;
      font-size: 13px;
      color: var(--t2);
      cursor: pointer;
      user-select: none;
      transition: all 0.13s;
    }
    .nav svg {
      flex: none;
      opacity: 0.75;
    }
    .nav:hover {
      background: rgba(255, 255, 255, 0.05);
      color: #fff;
    }
    .nav.on {
      background: rgba(255, 255, 255, 0.1);
      color: #fff;
      font-weight: 500;
    }
    .nav.on svg {
      opacity: 0.95;
    }
    .nav.sub {
      height: 32px;
      font-size: 12.5px;
    }
    .pl-name {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pl-scroll {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding-right: 2px;
    }
    .pl-scroll::-webkit-scrollbar,
    .rows::-webkit-scrollbar,
    .lyr-clip::-webkit-scrollbar {
      width: 6px;
    }
    .pl-scroll::-webkit-scrollbar-thumb,
    .rows::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.12);
      border-radius: 6px;
    }
    .side-empty {
      font-size: 12px;
      color: var(--t3);
      padding: 6px 10px;
    }

    .content {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      min-height: 0;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.028);
      overflow: hidden;
    }

    /* ---------- 列表 ---------- */
    .list-head {
      flex: none;
      display: flex;
      align-items: baseline;
      gap: 10px;
      padding: 18px 20px 10px;
    }
    .lh-title {
      font-size: 17px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lh-count {
      font-size: 11.5px;
      color: var(--t3);
      flex: none;
    }
    .lh-gap {
      flex: 1;
    }
    .play-all {
      display: flex;
      align-items: center;
      gap: 5px;
      height: 30px;
      padding: 0 14px 0 11px;
      border: none;
      border-radius: 15px;
      background: var(--accent);
      color: #fff;
      font-size: 12.5px;
      font-weight: 500;
      cursor: pointer;
      font-family: inherit;
      box-shadow: 0 4px 14px rgba(252, 87, 50, 0.28);
      flex: none;
    }
    .play-all:hover {
      filter: brightness(1.08);
    }
    .rows {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding: 0 8px 16px;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 12px;
      height: 52px;
      padding: 0 12px;
      border-radius: 8px;
      cursor: pointer;
      transition: background 0.12s;
    }
    .row:hover {
      background: rgba(255, 255, 255, 0.055);
    }
    .row.active {
      background: rgba(255, 255, 255, 0.075);
    }
    .row.active .t-title {
      color: var(--accent);
    }
    .row.head {
      height: 26px;
      cursor: default;
      font-size: 10.5px;
      letter-spacing: 0.06em;
      color: var(--t3);
      padding-bottom: 2px;
    }
    .row.head:hover {
      background: none;
    }
    .c-idx {
      width: 26px;
      flex: none;
      text-align: center;
      font-size: 12px;
      color: var(--t3);
      font-variant-numeric: tabular-nums;
    }
    .c-main {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 11px;
    }
    .c-cover {
      width: 36px;
      height: 36px;
      flex: none;
      border-radius: 6px;
      overflow: hidden;
      background: rgba(255, 255, 255, 0.06);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      color: var(--t3);
    }
    .c-cover img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .row.head .c-main {
      padding-left: 0;
    }
    .c-text {
      min-width: 0;
    }
    .t-title {
      font-size: 13.5px;
      color: #fff;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: color 0.12s;
    }
    .t-artist {
      font-size: 11.5px;
      color: var(--t3);
      margin-top: 3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .c-album {
      width: 180px;
      flex: none;
      font-size: 12px;
      color: var(--t2);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      padding-left: 12px;
    }
    .c-dur {
      width: 52px;
      flex: none;
      text-align: right;
      font-size: 11.5px;
      color: var(--t3);
      font-variant-numeric: tabular-nums;
    }
    .bars {
      display: inline-flex;
      align-items: flex-end;
      gap: 2px;
      height: 12px;
    }
    .bars i {
      width: 2px;
      height: 4px;
      border-radius: 1px;
      background: var(--accent);
    }
    .bars.go i {
      animation: eq 0.9s ease-in-out infinite;
    }
    .bars.go i:nth-child(2) {
      animation-delay: 0.2s;
    }
    .bars.go i:nth-child(3) {
      animation-delay: 0.45s;
    }
    @keyframes eq {
      0%,
      100% {
        height: 3px;
      }
      50% {
        height: 12px;
      }
    }
    .more {
      text-align: center;
      font-size: 11.5px;
      color: var(--t3);
      padding: 14px 0 6px;
    }
    .state {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      font-size: 13px;
      color: var(--t2);
      padding: 40px;
    }
    .state.err {
      color: #ff9a86;
    }
    .spin {
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.15);
      border-top-color: var(--accent);
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin {
      to {
        transform: rotate(360deg);
      }
    }
    .mini {
      height: 30px;
      padding: 0 14px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #fff;
      font-size: 12.5px;
      cursor: pointer;
      font-family: inherit;
    }
    .mini:hover {
      background: rgba(255, 255, 255, 0.12);
    }

    /* ---------- 播放页 ---------- */
    .now {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .now-bg {
      position: absolute;
      inset: -10%;
      background-size: cover;
      background-position: center;
      filter: blur(60px) saturate(1.4) brightness(0.5);
      transform: scale(1.15);
    }
    .now-veil {
      position: absolute;
      inset: 0;
      background: linear-gradient(
          to bottom,
          rgba(20, 18, 27, 0.42) 0%,
          rgba(20, 18, 27, 0.72) 55%,
          rgba(20, 18, 27, 0.92) 100%
        ),
        radial-gradient(60% 60% at 22% 42%, rgba(252, 87, 50, 0.14) 0%, transparent 70%);
    }
    .now-inner {
      position: relative;
      height: 100%;
      display: flex;
      gap: 30px;
      padding: 34px 32px 28px 36px;
    }
    .now-left {
      width: 208px;
      flex: none;
      min-width: 0;
      display: flex;
      flex-direction: column;
      justify-content: center;
    }
    .now-cover {
      width: 188px;
      height: 188px;
      border-radius: 12px;
      overflow: hidden;
      background: rgba(255, 255, 255, 0.07);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 36px;
      color: var(--t3);
      box-shadow: 0 18px 44px rgba(0, 0, 0, 0.5);
    }
    .now-cover img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .now-title {
      font-size: 18px;
      font-weight: 700;
      margin-top: 18px;
      line-height: 1.35;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }
    .now-artist {
      font-size: 13px;
      color: var(--t2);
      margin-top: 7px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .now-album {
      font-size: 11.5px;
      color: var(--t3);
      margin-top: 4px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .now-right {
      flex: 1;
      min-width: 0;
      position: relative;
    }
    .lyr-clip {
      position: absolute;
      inset: 0;
      overflow: hidden;
      mask-image: linear-gradient(to bottom, transparent 0%, #000 18%, #000 78%, transparent 100%);
      -webkit-mask-image: linear-gradient(to bottom, transparent 0%, #000 18%, #000 78%, transparent 100%);
    }
    .lyr-inner {
      position: absolute;
      top: 50%;
      left: 0;
      right: 0;
      transition: transform 0.45s cubic-bezier(0.22, 0.61, 0.36, 1);
    }
    .lyr-line {
      height: ${LYRIC_LINE_H}px;
      line-height: ${LYRIC_LINE_H}px;
      font-size: var(--lyr-size, 15px);
      color: var(--lyr, rgba(255, 255, 255, 0.3));
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: color 0.2s, font-size 0.2s;
      text-align: center;
      padding: 0 16px;
    }
    .lyr-line:hover {
      color: var(--lyr-dim, rgba(255, 255, 255, 0.6));
    }
    .lyr-line.on {
      font-size: calc(var(--lyr-size, 15px) * 1.3);
      font-weight: 600;
      color: var(--lyr-hi, #fff);
      text-shadow: 0 2px 18px rgba(0, 0, 0, 0.45);
    }
    .lyr-line.on:hover {
      color: var(--lyr-hi, #fff);
    }
    .lyr-none {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      color: var(--t3);
    }
    .back {
      position: absolute;
      top: 16px;
      right: 18px;
      display: flex;
      align-items: center;
      gap: 4px;
      height: 30px;
      padding: 0 12px 0 8px;
      border: none;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.08);
      color: var(--t2);
      font-size: 12px;
      cursor: pointer;
      font-family: inherit;
      backdrop-filter: blur(10px);
    }
    .back:hover {
      background: rgba(255, 255, 255, 0.14);
      color: #fff;
    }
    .now-empty {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      color: var(--t2);
      font-size: 13px;
    }
    .ne-ico {
      width: 64px;
      height: 64px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.06);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 26px;
      color: var(--t3);
    }

    /* ---------- 播放条 ---------- */
    .pbar {
      flex: none;
      height: 76px;
      display: flex;
      align-items: center;
      gap: 18px;
      padding: 0 20px;
      border-top: 1px solid var(--line);
      background: rgba(0, 0, 0, 0.16);
      backdrop-filter: blur(18px);
    }
    .pb-meta {
      width: 260px;
      flex: none;
      display: flex;
      align-items: center;
      gap: 11px;
      cursor: pointer;
      min-width: 0;
    }
    .pb-meta.dim {
      cursor: default;
      opacity: 0.65;
    }
    .pb-cover {
      width: 44px;
      height: 44px;
      flex: none;
      border-radius: 8px;
      overflow: hidden;
      background: rgba(255, 255, 255, 0.07);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 15px;
      color: var(--t3);
    }
    .pb-cover img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .pb-text {
      min-width: 0;
    }
    .pb-title {
      font-size: 13px;
      font-weight: 500;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pb-artist {
      font-size: 11px;
      color: var(--t3);
      margin-top: 3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pb-mid {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 6px;
    }
    .pb-ctrl {
      width: 100%;
      max-width: 560px;
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
    }
    .ctrl-main {
      display: flex;
      align-items: center;
      gap: 10px;
      justify-self: center;
    }
    .ctrl-side {
      display: flex;
      align-items: center;
      gap: 12px;
      justify-self: start;
    }
    .ctrl-sep {
      width: 1px;
      height: 18px;
      background: rgba(255, 255, 255, 0.14);
    }
    .cbtn {
      width: 32px;
      height: 32px;
      border: none;
      border-radius: 50%;
      background: transparent;
      color: var(--t2);
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.13s;
    }
    .cbtn:hover {
      color: #fff;
      background: rgba(255, 255, 255, 0.09);
    }
    .cbtn.play {
      width: 36px;
      height: 36px;
      background: rgba(255, 255, 255, 0.1);
      color: #fff;
    }
    .cbtn.play:hover {
      background: rgba(255, 255, 255, 0.18);
    }
    .pb-progress {
      width: 100%;
      max-width: 560px;
      display: flex;
      align-items: center;
      gap: 9px;
    }
    .pb-time {
      font-size: 10.5px;
      color: var(--t3);
      font-variant-numeric: tabular-nums;
      flex: none;
      width: 34px;
      text-align: center;
    }
    .pb-track {
      flex: 1;
      height: 3px;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.14);
      cursor: pointer;
      transition: height 0.12s;
    }
    .pb-track:hover {
      height: 5px;
    }
    .pb-track > div {
      height: 100%;
      border-radius: 3px;
      background: var(--accent);
    }
    .pb-lyr {
      flex: none;
      display: flex;
      align-items: center;
      gap: 5px;
      height: 28px;
      padding: 0 10px;
      border-radius: 7px;
      border: none;
      background: transparent;
      color: var(--t2);
      font-size: 12px;
      line-height: 1;
      cursor: pointer;
      font-family: inherit;
      transition: all 0.13s;
    }
    .pb-lyr:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #fff;
    }
    .pb-lyr.on {
      background: var(--accent-soft);
      color: var(--accent);
    }
  `;
}

/** 兼容不同接口返回的曲目结构 */
function normalizeTrack(t) {
  if (!t) return t;
  const cover = t.coverId || t.album?.coverId || (Array.isArray(t.artists) ? t.artists[0]?.coverId : '');
  return {
    ...t,
    guid: t.guid || t.id || t.trackGuid,
    title: t.title || t.name || '未知曲目',
    coverId: cover,
    duration: t.duration || 0,
  };
}
