import { SunPanelWidgetElement } from '@sun-panel/micro-app';
import { html, css } from 'lit';
import { getPlayer } from '../lib/player.js';
import { configRev, hexA, loadConfig, styleOf } from '../lib/config.js';
import { fmtTime } from '../lib/lrc.js';
import { MUSIC_ICON } from '../lib/brand.js';


export class Widget extends SunPanelWidgetElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    _st: { state: true },
  };

  constructor() {
    super();
    this._st = null;
    this._unsub = null;
    this._cfg = null;
    this._style = styleOf({});
    this._rev = 0;
    this._revTimer = null;
  }

  async onInitialized() {
    this._rev = await configRev(this.spCtx.api);
    const player = getPlayer(this.spCtx);
    this._st = { ...player.state };
    this._unsub = player.sub((st) => {
      this._st = { ...st };
    });
    this.requestUpdate();
    // 配置：卡片自身 > 用户级全局；登录后再回填播放状态
    this._applyConfig();

    // 用户在设置窗口里改了名称/配色，卡片要跟着变（不同文档，用轮询感知）
    this._revTimer = this.spCtx.api.timer.setInterval(async () => {
      const rev = await configRev(this.spCtx.api);
      if (rev !== this._rev) {
        this._rev = rev;
        this._applyConfig();
      }
    }, 1500);
  }

  async _applyConfig() {
    const player = getPlayer(this.spCtx);
    try {
      const cfg = await loadConfig(this.spCtx.api, this.spCtx?.widgetInfo?.config);
      player.setConfig(cfg, this.spCtx?.networkMode);
      this._cfg = cfg;
      this._style = styleOf(cfg);
      try {
        await player.ensureAuth();
      } catch (e) {
        this._authErr = e?.message || '登录失败';
      }
      this.requestUpdate();
    } catch {
      /* 读配置失败不阻塞渲染 */
    }
    // 卡片是独立文档，播放状态从 cache 回填
    player.hydrate();
  }

  onNetworkModeChanged() {
    const player = getPlayer(this.spCtx);
    if (this._cfg) {
      player.setConfig(this._cfg, this.spCtx?.networkMode);
      this.requestUpdate();
    }
  }

  onWidgetInfoChanged(info) {
    const player = getPlayer(this.spCtx);
    this._cfg = { ...(this._cfg || {}), ...(info?.config || {}) };
    this._style = styleOf(this._cfg);
    if (this._cfg.baseUrl) player.setConfig(this._cfg, this.spCtx?.networkMode);
    this.requestUpdate();
  }

  onDisconnected() {
    if (this._unsub) this._unsub();
    this._unsub = null;
    if (this._revTimer) this.spCtx?.api?.timer?.clearInterval(this._revTimer);
    this._revTimer = null;
  }

  _player() {
    return getPlayer(this.spCtx);
  }

  _s() {
    return this._style || styleOf(this._cfg);
  }

  _open() {
    try {
      this.spCtx.api.window.open({ componentName: 'fnplayer-main', title: this._s().serverName });
    } catch {
      /* ignore */
    }
  }

  _act(fn) {
    return (e) => {
      e.stopPropagation();
      e.preventDefault();
      const p = this._player();
      fn(p);
      this._st = { ...p.state };
    };
  }

  _seek(e) {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    this._player().seekRatio(ratio);
  }

  _cover(player) {
    const track = this._st?.cur;
    if (!track) return '';
    return player.api.coverUrl(track.coverId, 320);
  }

  _artistOf(track) {
    if (!track) return '';
    if (track.artist) return track.artist;
    if (Array.isArray(track.artists) && track.artists.length) {
      return track.artists.map((a) => a.name).join(' / ');
    }
    return '';
  }

  /** 卡片左上角的服务器名称（程序名称；选填，留空默认「飞牛音乐」） */
  _serverName(size) {
    const s = this._s();
    const fs = size.fs + 2;
    const ic = Math.round(fs * 1.25);
    return html`
      <div
        style="position:absolute;left:${size.left}px;top:${size.top}px;display:flex;align-items:center;
        gap:6px;max-width:calc(100% - ${size.left * 2}px);font-size:${fs}px;font-weight:700;
        letter-spacing:.05em;color:${hexA(s.textColor, 0.72)};text-shadow:0 1px 6px rgba(0,0,0,.45)"
      >
        <img
          src=${MUSIC_ICON}
          alt=""
          style="flex:none;width:${ic}px;height:${ic}px;border-radius:${Math.round(ic * 0.28)}px;
          box-shadow:0 1px 5px rgba(0,0,0,.45)"
        />
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${s.serverName}</span>
      </div>
    `;
  }

  _lyrics(count, k, gap) {
    const s = this._s();
    const st = this._st;
    const lines = st?.lyrics || [];
    const fs = Math.round(s.lyricSize * k * 10) / 10;
    const tipColor = hexA(s.lyricColor, 0.8);
    if (!st?.cur) {
      const tip = this._cfg && this._cfg.baseUrl ? '点一下卡片选择音乐' : '点一下卡片登录飞牛账号';
      return html`<div style="font-size:${fs}px;color:${tipColor};line-height:1.5;text-shadow:0 1px 8px rgba(0,0,0,.35)">
        ${tip}
      </div>`;
    }
    if (!lines.length) {
      return html`<div style="font-size:${fs}px;color:${tipColor};line-height:1.5">
        ${st.loadingLyrics ? '歌词加载中…' : '暂无歌词'}
      </div>`;
    }
    const active = st.active;
    const start = active < 0 ? 0 : active;
    const rows = [];
    for (let i = 0; i < count; i += 1) {
      const idx = start + i;
      if (idx >= lines.length) break;
      const line = lines[idx];
      if (i === 0 && active >= 0) {
        const pct = Math.max(0, Math.min(100, (st.lineProgress || 0) * 100)).toFixed(1);
        rows.push(html`
          <div
            style="font-size:${fs}px;font-weight:600;line-height:1.5;margin-bottom:${gap}px;
            background:linear-gradient(90deg,${s.lyricHiColor} 0%,${s.lyricHiColor} ${pct}%,
            ${hexA(s.lyricColor, 0.78)} ${pct}%,${hexA(s.lyricColor, 0.78)} 100%);
            -webkit-background-clip:text;background-clip:text;color:transparent;
            white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
          >${line.text}</div>
        `);
      } else {
        const dim = i === 0 ? 0.9 : 0.62;
        rows.push(html`
          <div
            style="font-size:${(fs * 0.92).toFixed(1)}px;line-height:1.5;margin-bottom:${gap}px;
            color:${hexA(s.lyricColor, dim)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
          >${line.text}</div>
        `);
      }
    }
    return rows;
  }

  _btn(path, size, onClick) {
    const s = this._s();
    return html`
      <button
        style="all:unset;cursor:pointer;display:flex;align-items:center;justify-content:center;
        width:${size + 12}px;height:${size + 12}px;border-radius:50%"
        @click=${onClick}
      >
        <svg width=${size} height=${size} viewBox="0 0 24 24" fill=${hexA(s.textColor, 0.94)}>
          <path d=${path}></path>
        </svg>
      </button>
    `;
  }

  _bottom(scale) {
    const s = this._s();
    const st = this._st || {};
    const playing = st.playing;
    const dur = st.duration || 0;
    const pct = dur > 0 ? Math.min(100, (st.time / dur) * 100) : 0;
    const fs = 11 * scale;
    return html`
      <div style="display:flex;align-items:center;gap:${8 * scale}px">
        ${this._btn('M6 6h2v12H6zm3.5 6l8.5 6V6z', 16 * scale, this._act((p) => p.prev()))}
        ${this._btn(
          playing ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M8 5v14l11-7z',
          22 * scale,
          this._act((p) => p.toggle()),
        )}
        ${this._btn('M16 6h2v12h-2zM6 18l8.5-6L6 6z', 16 * scale, this._act((p) => p.next()))}
        <div
          style="flex:1;height:3px;border-radius:3px;background:${hexA(s.textColor, 0.22)};cursor:pointer"
          @click=${this._seek}
        >
          <div style="width:${pct}%;height:100%;border-radius:3px;background:#fc5732"></div>
        </div>
        <div
          style="font-size:${fs}px;color:${hexA(s.textColor, 0.6)};font-variant-numeric:tabular-nums;flex:none"
        >
          ${fmtTime(st.time)} / ${fmtTime(dur)}
        </div>
      </div>
    `;
  }

  /** 背景：毛玻璃（封面虚化 + 底色）/ 纯色块 / 透明 */
  _frame(inner, cover) {
    const s = this._s();
    const alpha = s.bgOpacity / 100;
    const showCover = Boolean(cover) && s.bgType === 'blur';
    const blurPx = Math.max(0, s.bgBlur) * 1.8;
    let veil = 'transparent';
    let extra = '';
    if (s.bgType === 'blur') {
      // 蒙层比设定值再淡一点，否则封面的颜色会被压成一片灰
      veil = hexA(s.bgColor, Math.min(1, alpha * 0.82));
      // 一层薄玻璃质感，让毛玻璃不是单纯的模糊图
      extra = `background:linear-gradient(180deg,rgba(255,255,255,.06),rgba(255,255,255,0) 55%)`;
    } else if (s.bgType === 'solid') {
      veil = hexA(s.bgColor, alpha);
    }
    return html`
      <div
        style="position:relative;width:100%;height:100%;overflow:hidden;border-radius:inherit;
        cursor:pointer;background:${s.bgType === 'transparent' ? 'transparent' : hexA(s.bgColor, alpha)}"
        @click=${this._open}
      >
        ${showCover
          ? html`<img
              src=${cover}
              alt=""
              style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;
              filter:blur(${blurPx}px) brightness(0.74) saturate(1.35);
              transform:scale(1.45)"
            />`
          : ''}
        ${veil !== 'transparent' ? html`<div style="position:absolute;inset:0;background:${veil}"></div>` : ''}
        ${extra ? html`<div style="position:absolute;inset:0;${extra}"></div>` : ''}
        ${inner}
      </div>
    `;
  }

  render4x4() {
    const st = this._st || {};
    const player = this._player();
    const cover = this._cover(player);
    const s = this._s();
    const track = st.cur;
    const title = track?.title || '未在播放';
    const artist = this._artistOf(track);
    return this._frame(
      html`
        ${this._serverName({ left: 26, top: 20, fs: 10.5 })}
        <div style="position:absolute;left:26px;right:26px;top:50%;transform:translateY(-52%)">
          <div
            style="margin:0 0 10px;font-size:${s.textSize}px;font-weight:700;color:${hexA(s.titleColor, 0.92)};
            white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 10px rgba(0,0,0,.4)"
          >
            ${title}${artist
              ? html` <span style="font-weight:400;color:${hexA(s.titleColor, 0.55)}">· ${artist}</span>`
              : ''}
          </div>
          <div>${this._lyrics(6, 1, 2)}</div>
        </div>
        <div style="position:absolute;left:26px;right:26px;bottom:22px">${this._bottom(1)}</div>
      `,
      cover,
    );
  }

  render2x4() {
    const st = this._st || {};
    const player = this._player();
    const cover = this._cover(player);
    const s = this._s();
    const track = st.cur;
    const title = track?.title || '未在播放';
    const artist = this._artistOf(track);
    return this._frame(
      html`
        ${this._serverName({ left: 20, top: 15, fs: 10 })}
        <div style="position:absolute;left:20px;right:20px;top:50%;transform:translateY(-54%)">
          <div
            style="margin:0 0 8px;font-size:${Math.round(s.textSize * 0.94 * 10) / 10}px;font-weight:700;
            color:${hexA(s.titleColor, 0.92)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
          >
            ${title}${artist
              ? html` <span style="font-weight:400;color:${hexA(s.titleColor, 0.55)}">· ${artist}</span>`
              : ''}
          </div>
          <div>${this._lyrics(4, 0.96, 1)}</div>
        </div>
        <div style="position:absolute;left:20px;right:20px;bottom:16px">${this._bottom(0.92)}</div>
      `,
      cover,
    );
  }

  render2x2() {
    const st = this._st || {};
    const player = this._player();
    const cover = this._cover(player);
    const s = this._s();
    const track = st.cur;
    return this._frame(
      html`
        <div style="position:absolute;left:18px;right:18px;top:50%;transform:translateY(-56%)">
          <div
            style="margin:0 0 7px;font-size:${Math.round(s.textSize * 0.9 * 10) / 10}px;font-weight:700;
            color:${hexA(s.titleColor, 0.92)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
          >
            ${track?.title || '未在播放'}
          </div>
          <div>${this._lyrics(2, 0.96, 1)}</div>
        </div>
        <div style="position:absolute;left:18px;right:18px;bottom:14px">${this._bottom(0.85)}</div>
      `,
      cover,
    );
  }

  render2x1() {
    const st = this._st || {};
    const player = this._player();
    const cover = this._cover(player);
    const s = this._s();
    const track = st.cur;
    return this._frame(
      html`
        <div style="position:absolute;left:18px;right:120px;top:50%;transform:translateY(-52%)">
          <div
            style="font-size:${Math.round(s.textSize * 0.94 * 10) / 10}px;font-weight:700;
            color:${hexA(s.titleColor, 0.94)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
          >
            ${track?.title || '未在播放'}
          </div>
          <div
            style="font-size:11.5px;color:${hexA(s.textColor, 0.55)};margin-top:4px;
            white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
          >
            ${this._artistOf(track) || s.serverName}
          </div>
        </div>
        <div style="position:absolute;right:14px;top:50%;transform:translateY(-50%);display:flex;gap:2px">
          ${this._btn('M6 6h2v12H6zm3.5 6l8.5 6V6z', 15, this._act((p) => p.prev()))}
          ${this._btn(
            st.playing ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M8 5v14l11-7z',
            20,
            this._act((p) => p.toggle()),
          )}
          ${this._btn('M16 6h2v12h-2zM6 18l8.5-6L6 6z', 15, this._act((p) => p.next()))}
        </div>
      `,
      cover,
    );
  }

  render1x2() {
    return this.render2x1();
  }

  render1x1() {
    const st = this._st || {};
    const player = this._player();
    const cover = this._cover(player);
    return this._frame(
      html`
        <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">
          ${this._btn(
            st.playing ? 'M6 5h4v14H6zm8 0h4v14h-4z' : 'M8 5v14l11-7z',
            30,
            this._act((p) => p.toggle()),
          )}
        </div>
      `,
      cover,
    );
  }

  render1xfull() {
    const st = this._st || {};
    const player = this._player();
    const cover = this._cover(player);
    const s = this._s();
    const track = st.cur;
    return this._frame(
      html`
        <div style="position:absolute;left:24px;top:0;bottom:0;display:flex;align-items:center;gap:14px;width:34%">
          ${cover
            ? html`<img src=${cover} style="width:48px;height:48px;border-radius:8px;object-fit:cover;flex:none" />`
            : ''}
          <div style="min-width:0">
            <div
              style="font-size:${Math.round(s.textSize * 0.94 * 10) / 10}px;font-weight:700;
              color:${hexA(s.titleColor, 0.94)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
            >
              ${track?.title || '未在播放'}
            </div>
            <div
              style="font-size:11.5px;color:${hexA(s.textColor, 0.55)};margin-top:3px;
              white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
            >
              ${this._artistOf(track) || s.serverName}
            </div>
          </div>
        </div>
        <div style="position:absolute;right:24px;left:40%;top:50%;transform:translateY(-50%)">
          <div style="margin:0 0 8px">${this._lyrics(2, 0.96, 1)}</div>
          ${this._bottom(0.9)}
        </div>
      `,
      cover,
    );
  }

  render() {
    const size = this.spCtx?.widgetInfo?.gridSize || '4x4';
    let body;
    if (size === '1x1') body = this.render1x1();
    else if (size === '1x2') body = this.render1x2();
    else if (size === '2x1') body = this.render2x1();
    else if (size === '2x2') body = this.render2x2();
    else if (size === '2x4') body = this.render2x4();
    else if (size === '1xfull') body = this.render1xfull();
    else body = this.render4x4();
    return html`<div class="root">${body}</div>`;
  }

  static styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100%;
    }
    .root {
      width: 100%;
      height: 100%;
      overflow: hidden;
      border-radius: inherit;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
    }
  `;
}
