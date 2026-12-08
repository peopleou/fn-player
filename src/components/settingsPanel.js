/**
 * 设置面板（连接 + 外观 + 文字）
 *
 * 只有这里会写配置；主页面首次使用时走 loginPanel（更简的登录页）。
 * 保存后 bumpConfigRev()，已打开的卡片和主页面 1.5s 内自动重读配置。
 */
import { LitElement, html, css } from 'lit';
import { MUSIC_ICON } from '../lib/brand.js';
import { FnApi, candidatesFor, fnidFrom, makeDeviceId } from '../lib/api.js';
import { STYLE_DEFAULTS, hexA, logoutConfig, probeRelay, saveConfig, styleOf, detectRelay, resetRelayCache } from '../lib/config.js';
import { getPlayer } from '../lib/player.js';

const PROBE_TIMEOUT = 8000;
const ELEMENT = 'fn-settings-panel';

const BG_TYPES = [
  { v: 'blur', t: '毛玻璃', d: '封面虚化打底' },
  { v: 'solid', t: '纯色块', d: '单一底色' },
  { v: 'transparent', t: '透明', d: '跟随面板背景' },
];

export class SettingsPanel extends LitElement {
  static properties = {
    spCtx: { attribute: false },
    cfg: { attribute: false },
    compact: { type: Boolean },
    tab: { state: true },
    // 连接
    serverName: { state: true },
    mode: { state: true },
    fnid: { state: true },
    url: { state: true },
    username: { state: true },
    password: { state: true },
    wanUrl: { state: true },
    mediaRelay: { state: true },
    relayTest: { state: true },
    relayCopied: { state: true },
    showAdv: { state: true },
    // 外观
    bgType: { state: true },
    bgOpacity: { state: true },
    bgBlur: { state: true },
    bgColor: { state: true },
    // 文字
    textColor: { state: true },
    titleColor: { state: true },
    textSize: { state: true },
    lyricColor: { state: true },
    lyricHiColor: { state: true },
    lyricSize: { state: true },
    // 状态
    busy: { state: true },
    status: { state: true },
    error: { state: true },
    success: { state: true },
    confirmLogout: { state: true },
  };

  constructor() {
    super();
    this.tab = 'conn';
    this.serverName = '';
    this.mode = 'fnid';
    this.fnid = '';
    this.url = '';
    this.username = '';
    this.password = '';
    this.wanUrl = '';
    this.mediaRelay = '';
    this.relayTest = '';
    this.relayCopied = false;
    this.showAdv = false;
    this.bgType = STYLE_DEFAULTS.bgType;
    this.bgOpacity = STYLE_DEFAULTS.bgOpacity;
    this.bgBlur = STYLE_DEFAULTS.bgBlur;
    this.bgColor = STYLE_DEFAULTS.bgColor;
    this.textColor = STYLE_DEFAULTS.textColor;
    this.titleColor = STYLE_DEFAULTS.titleColor;
    this.textSize = STYLE_DEFAULTS.textSize;
    this.lyricColor = STYLE_DEFAULTS.lyricColor;
    this.lyricHiColor = STYLE_DEFAULTS.lyricHiColor;
    this.lyricSize = STYLE_DEFAULTS.lyricSize;
    this.busy = false;
    this.status = '';
    this.error = '';
    this.success = false;
    this.confirmLogout = false;
    this._deviceId = '';
    this._token = '';
    this._loaded = false;
  }

  willUpdate(changed) {
    if (changed.has('cfg') && this.cfg && !this._loaded) {
      const c = this.cfg;
      const s = styleOf(c);
      this.serverName = c.serverName || '';
      this.mode = c.connType === 'url' ? 'url' : 'fnid';
      this.fnid = c.fnid || '';
      this.url = c.baseUrl || '';
      this.username = c.username || '';
      this.password = c.password || '';
      this.wanUrl = c.wanUrl || '';
      this.mediaRelay = c.mediaRelay || '';
      this.showAdv = Boolean(c.wanUrl || c.mediaRelay);
      this.bgType = s.bgType;
      this.bgOpacity = s.bgOpacity;
      this.bgBlur = s.bgBlur;
      this.bgColor = s.bgColor;
      this.textColor = s.textColor;
      this.titleColor = s.titleColor;
      this.textSize = s.textSize;
      this.lyricColor = s.lyricColor;
      this.lyricHiColor = s.lyricHiColor;
      this.lyricSize = s.lyricSize;
      this._deviceId = c.deviceId || '';
      this._token = c.token || '';
      this._orig = {
        mode: c.connType === 'url' ? 'url' : 'fnid',
        fnid: c.fnid || '',
        base: c.baseUrl || '',
        user: c.username || '',
        pass: c.password || '',
        token: c.token || '',
      };
      this._loaded = true;
    }
  }

  // ---------------- 表单 → 配置 ----------------

  _form() {
    return {
      serverName: this.serverName.trim() || STYLE_DEFAULTS.serverName,
      connType: this.mode,
      fnid: this.mode === 'fnid' ? fnidFrom(this.fnid) : '',
      // 飞牛 ID 模式下绝不能把 ID 原文当 baseUrl（会存成 http://yourname，DNS 必失败）
      baseUrl: this.mode === 'fnid' ? this.cfg?.baseUrl || '' : this.url || '',

      username: this.username.trim(),
      password: this.password,
      wanUrl: this.wanUrl,
      mediaRelay: this.mediaRelay,
      deviceId: this._deviceId,
      token: this._token,
      bgType: this.bgType,
      bgOpacity: Number(this.bgOpacity),
      bgBlur: Number(this.bgBlur),
      bgColor: this.bgColor,
      textColor: this.textColor,
      titleColor: this.titleColor,
      textSize: Number(this.textSize),
      lyricColor: this.lyricColor,
      lyricHiColor: this.lyricHiColor,
      lyricSize: Number(this.lyricSize),
    };
  }

  get _style() {
    return styleOf(this._form());
  }

  async _testRelay() {
    this.relayTest = '正在检测…';
    const r = await probeRelay(this.mediaRelay);
    this.relayTest = r.ok
      ? `✓ 可用（上游 ${r.upstream || '已连接'}）`
      : `✗ ${r.msg}`;
  }

  /** 重新探测中转：优先同源 /fnrelay，找到就自动填入输入框 */
  async _autoRelay() {
    this.relayTest = '正在自动探测…';
    resetRelayCache();
    const found = await detectRelay({ baseUrl: this._form().baseUrl, mediaRelay: '' }, true);
    if (found) {
      this.mediaRelay = found;
      this.relayTest = `✓ 已找到并填入：${found}`;
    } else {
      this.relayTest = '✗ 没找到中转。请先按下方命令部署；HTTPS 访问还需在反代加 /fnrelay 路径规则。';
    }
  }

  /** 一键复制部署命令，方便粘到 NAS 终端 */
  async _copyDeploy() {
    try {
      await navigator.clipboard.writeText('docker compose up -d');
      this.relayCopied = true;
      setTimeout(() => {
        this.relayCopied = false;
        this.requestUpdate();
      }, 2200);
    } catch {
      this.relayTest = '复制失败，请手动选中下方命令复制';
    }
  }

  // ---------------- 连接 ----------------

  async _connect() {
    const input = (this.mode === 'fnid' ? this.fnid : this.url).trim();
    if (!input) throw new Error(this.mode === 'fnid' ? '请填写飞牛 ID' : '请填写服务器地址');
    if (!this.username || !this.password) throw new Error('请填写飞牛账号和密码');
    if (this.mode === 'fnid') this.status = '正在查询飞牛 ID 的中继地址…';
    const candidates = await candidatesFor(this.spCtx, input);
    if (!candidates.length) throw new Error('地址格式不对，参考输入框下面的例子');

    let lastErr = null;
    for (const base of candidates) {
      this.status = `正在连接 ${pretty(base)} …`;
      const api = new FnApi(this.spCtx);
      api.configure(base);
      try {
        const info = await api.sysConfig(PROBE_TIMEOUT);
        const name = info?.serverName || 'fnAudio';
        this.status = `已连上 ${name}，正在登录…`;
        const { token } = await api.login(this.username.trim(), this.password, this._deviceId);
        // 外网媒体地址：官方解析出的中继域名（浏览器直连可用，容器内不可达无妨）
        const relay = candidates.find(
          (c) => /\.fnos\.net$/i.test(c.replace(/^https?:\/\//, '').split('/')[0]),
        );
        return { base, token, serverName: name, relay };
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('连不上');
  }

  async _save() {
    if (this.busy) return;
    this.error = '';
    this.status = '';
    this.success = false;
    this.confirmLogout = false;
    if (!this._deviceId) this._deviceId = makeDeviceId();
    this.busy = true;
    try {
      let base = this._form().baseUrl;
      let token = this._token;
      // 只改外观/名称时不必再登录（离线也能存）；改了连接信息才重新验证
      const o = this._orig || {};
      const input = this.mode === 'fnid' ? fnidFrom(this.fnid) : this.url.trim();
      const changed =
        !o.token ||
        this.mode !== o.mode ||
        this.username !== o.user ||
        this.password !== o.pass ||
        (this.mode === 'fnid' ? input !== o.fnid : input !== o.base);
      const needLogin = (changed || !base) && Boolean(this.username && this.password);
      let wanUrl;
      if (needLogin) {
        const r = await this._connect();
        base = r.base;
        token = r.token;
        // 飞牛 ID 登录：外网媒体地址留空时自动用中继域名，保证外网也能出封面和声音
        if (this.mode === 'fnid' && !this.wanUrl && r.relay) wanUrl = r.relay;
      }
      const cfg = { ...this._form(), baseUrl: base, token, ...(wanUrl ? { wanUrl } : {}) };
      const saved = await saveConfig(this.spCtx?.api, cfg);
      this._token = token;
      this.success = true;
      this.status = needLogin ? '已保存，登录成功' : '已保存';
      // 派发自愈后的地址（saveConfig 可能把中继域名换成可达的内网 IP）
      const detail = { ...cfg, baseUrl: saved?.baseUrl || cfg.baseUrl };
      this.dispatchEvent(new CustomEvent('saved', { detail, bubbles: true, composed: true }));
    } catch (e) {
      this.error = describeError(e, this._form().baseUrl || this._input);
      this.status = '';
      this.success = false;
    } finally {
      this.busy = false;
    }
  }

  /** 退出登录：清掉令牌与密码，先二次确认，避免误触 */
  async _logout() {
    if (this.busy) return;
    if (!this.confirmLogout) {
      this.confirmLogout = true;
      this.error = '';
      this.status = '';
      this.success = false;
      // 5 秒无操作自动收起确认
      clearTimeout(this._confirmTimer);
      this._confirmTimer = setTimeout(() => {
        this.confirmLogout = false;
        this.requestUpdate();
      }, 5000);
      return;
    }
    clearTimeout(this._confirmTimer);
    this.busy = true;
    this.error = '';
    this.status = '';
    try {
      const base = this.cfg || this._form();
      const cfg = await logoutConfig(this.spCtx?.api, base);
      // 本窗口也要回到未登录态；卡片/主页面通过 rev 轮询自动跟随
      this._token = '';
      this.password = '';
      this.username = '';
      this.confirmLogout = false;
      this.success = true;
      this.status = '已退出登录，下次打开需要重新登录';
      try {
        getPlayer(this.spCtx).reset();
      } catch {
        /* ignore */
      }
      this.dispatchEvent(new CustomEvent('saved', { detail: cfg, bubbles: true, composed: true }));
    } catch (e) {
      this.error = '退出失败：' + (e?.message || e);
      this.success = false;
    } finally {
      this.busy = false;
    }
  }

  // ---------------- 小组件：颜色 / 滑杆 ----------------

  _color(label, key, hint) {
    const val = this[key];
    return html`
      <div class="cell">
        <label>${label}</label>
        <div class="color-row">
          <input
            type="color"
            .value=${val}
            @input=${(e) => {
              this[key] = e.target.value;
            }}
          />
          <input
            class="hex"
            .value=${val}
            spellcheck="false"
            @input=${(e) => {
              const v = e.target.value.trim();
              if (/^#?[0-9a-f]{6}$/i.test(v)) this[key] = v.startsWith('#') ? v : `#${v}`;
            }}
          />
        </div>
        ${hint ? html`<div class="sub">${hint}</div>` : ''}
      </div>
    `;
  }

  _range(label, key, min, max, unit, hint) {
    const val = Number(this[key]);
    return html`
      <div class="cell wide">
        <label>${label}<b>${val}${unit}</b></label>
        <input
          type="range"
          min=${min}
          max=${max}
          step="1"
          .value=${String(val)}
          @input=${(e) => {
            this[key] = Number(e.target.value);
          }}
        />
        ${hint ? html`<div class="sub">${hint}</div>` : ''}
      </div>
    `;
  }

  // ---------------- 预览 ----------------

  _preview() {
    const s = this._style;
    const alpha = s.bgOpacity / 100;
    const veil = s.bgType === 'transparent' ? 'transparent' : hexA(s.bgColor, alpha);
    const blurPx = s.bgType === 'blur' ? s.bgBlur * 1.8 : 0;
    return html`
      <div class="pv" style="background:${s.bgType === 'transparent' ? 'transparent' : hexA(s.bgColor, alpha)}">
        ${s.bgType !== 'transparent'
          ? html`<div
              class="pv-cover"
              style="filter:blur(${blurPx}px) brightness(.6) saturate(1.3);
              opacity:${s.bgType === 'blur' ? 1 : 0}"
            ></div>`
          : ''}
        ${veil !== 'transparent' ? html`<div class="pv-veil" style="background:${veil}"></div>` : ''}
        <div class="pv-in">
          <div class="pv-top" style="color:${hexA(s.textColor, 0.72)}">
            <img src=${MUSIC_ICON} alt="" />${s.serverName}
          </div>
          <div class="pv-title" style="font-size:${s.textSize}px;color:${hexA(s.titleColor, 0.92)}">
            雨蝶 (Live) <span style="font-weight:400;color:${hexA(s.titleColor, 0.55)}">· 李翊君</span>
          </div>
          <div
            class="pv-hi"
            style="font-size:${s.lyricSize}px;
            background:linear-gradient(90deg,${s.lyricHiColor} 0%,${s.lyricHiColor} 55%,
            ${hexA(s.lyricColor, 0.78)} 55%,${hexA(s.lyricColor, 0.78)} 100%);
            -webkit-background-clip:text;background-clip:text;color:transparent"
          >
            就这样忘了吧
          </div>
          <div class="pv-dim" style="font-size:${s.lyricSize * 0.92}px;color:${hexA(s.lyricColor, 0.62)}">
            该放就放 再想也没有用
          </div>
        </div>
      </div>
    `;
  }

  // ---------------- 各页 ----------------

  _connPage() {
    return html`
      <div class="group">
        <div class="cell wide">
          <label>服务器名称（选填）</label>
          <input
            class="input"
            .value=${this.serverName}
            placeholder=${STYLE_DEFAULTS.serverName}
            spellcheck="false"
            @input=${(e) => {
              this.serverName = e.target.value;
            }}
          />
          <div class="sub">作为程序名称显示在卡片与播放页左上角；留空即用「${STYLE_DEFAULTS.serverName}」，多台 NAS 可填不同名称区分。</div>
        </div>

        <div class="cell wide">
          <label>连接方式</label>
          <div class="seg">
            <button
              class=${this.mode === 'fnid' ? 'on' : ''}
              @click=${() => {
                this.mode = 'fnid';
              }}
            >
              飞牛 ID
            </button>
            <button
              class=${this.mode === 'url' ? 'on' : ''}
              @click=${() => {
                this.mode = 'url';
              }}
            >
              服务器地址
            </button>
          </div>
        </div>

        ${this.mode === 'fnid'
          ? html`
              <div class="cell wide">
                <label>飞牛 ID（FN Connect）</label>
                <input
                  class="input"
                  .value=${this.fnid}
                  placeholder="只填 ID，例如 yourname"
                  autocomplete="off"
                  spellcheck="false"
                  @input=${(e) => {
                    this.fnid = e.target.value;
                  }}
                  @keydown=${(e) => e.key === 'Enter' && this._save()}
                />
                <div class="sub">
                  只填 ID 本身即可（不用加后缀）。也支持粘贴完整链接：https://fnos.net/yourname 是网页入口，https://yourname.fnos.net
                  是接口地址；两种粘贴进来都会自动识别。程序会向 FN Connect 查询真实地址，并把接口请求走内网 IP（最稳）、封面与音频走中继域名。
                </div>
              </div>
            `
          : html`
              <div class="cell wide">
                <label>服务器地址</label>
                <input
                  class="input"
                  .value=${this.url}
                  placeholder="192.168.1.10:5666 或 https://music.example.com"
                  autocomplete="off"
                  spellcheck="false"
                  @input=${(e) => {
                    this.url = e.target.value;
                  }}
                  @keydown=${(e) => e.key === 'Enter' && this._save()}
                />
                <div class="sub">
                  内网填 <code>IP:5666</code>（HTTP）或 <code>IP:5667</code>（HTTPS）—— 飞牛 Web 服务默认端口，不写端口会自动试这两个；有域名或反代就填完整地址。
                </div>
              </div>
            `}

        <div class="cell">
          <label>账号</label>
          <input
            class="input"
            .value=${this.username}
            placeholder="飞牛用户名"
            autocomplete="username"
            spellcheck="false"
            @input=${(e) => {
              this.username = e.target.value;
            }}
          />
        </div>
        <div class="cell">
          <label>密码</label>
          <input
            class="input"
            type="password"
            .value=${this.password}
            placeholder="登录密码"
            autocomplete="current-password"
            @input=${(e) => {
              this.password = e.target.value;
            }}
          />
        </div>

        <div class="cell wide">
          <div class="adv" @click=${() => (this.showAdv = !this.showAdv)}>
            <span>${this.showAdv ? '收起高级选项' : '高级选项：媒体地址 / 媒体中转'}</span>
            <span>${this.showAdv ? '▾' : '▸'}</span>
          </div>
          ${this.showAdv
            ? html`
                <div class="sub" style="margin-top:6px">外网媒体地址（封面和音频由浏览器直连）</div>
                <input
                  class="input"
                  .value=${this.wanUrl}
                  placeholder="https://music.example.com"
                  spellcheck="false"
                  @input=${(e) => {
                    this.wanUrl = e.target.value;
                  }}
                />
                <div class="sub">
                  用飞牛 ID 登录时会自动填入中继地址 https://yourname.fnos.net，不用手改；若外网打开没图没声音，才需要在这里填。
                </div>
                <div class="sub" style="margin-top:10px">本地音乐中转地址（留空自动探测）</div>
                <input
                  class="input"
                  .value=${this.mediaRelay}
                  placeholder="https://your.domain/fnrelay"
                  spellcheck="false"
                  @input=${(e) => {
                    this.mediaRelay = e.target.value;
                  }}
                />
                <button class="mini" @click=${() => this._autoRelay()}>自动探测</button>
                <button class="mini" @click=${() => this._testRelay()}>测试中转</button>
                ${this.relayTest ? html`<div class="sub">${this.relayTest}</div>` : ''}
                <div class="sub">
                  本地音频/封面需要 Authorization 头，浏览器 &lt;audio&gt; 无法携带。留空时自动探测：HTTPS 页面优先试同源
                  <code>/fnrelay</code>，内网 HTTP 页面试 <code>IP:18086</code>。在线音源不受影响。
                </div>

                <div style="margin-top:12px;padding:12px;border:1px solid rgba(255,255,255,.12);border-radius:10px;background:rgba(255,255,255,.04);display:grid;gap:8px">
                  <div style="font-size:12px;font-weight:700">还没部署中转？一条命令</div>
                  <div class="sub">
                    把安装包 / 仓库里的 <code>relay/</code> 目录（<code>relay.py</code> + <code>docker-compose.yml</code>）放到 NAS，在该目录执行：
                  </div>
                  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
                    <code style="font-size:12px">docker compose up -d</code>
                    <button class="mini" @click=${() => this._copyDeploy()}>${this.relayCopied ? '已复制' : '复制'}</button>
                  </div>
                  <div class="sub">
                    健康检查 <code>curl http://127.0.0.1:18086/health</code>。若通过 HTTPS 域名访问，还需在反代把
                    <code>/fnrelay</code> 指向 <code>http://127.0.0.1:18086</code> 并去掉路径前缀 —— 配好后应用会自动探测到，无需在此手填。
                  </div>
                </div>
              `
            : ''}
        </div>
      </div>

      ${this._token
        ? html`
            <div class="logout-box">
              <div class="logout-info">
                <b>账号会话</b>
                <span>当前已登录。退出后卡片与主页面会回到登录页，需要重新输入密码。</span>
              </div>
              <button
                class="logout-btn ${this.confirmLogout ? 'confirm' : ''}"
                ?disabled=${this.busy}
                @click=${() => this._logout()}
              >
                ${this.busy ? '处理中…' : this.confirmLogout ? '确认退出？' : '退出登录'}
              </button>
            </div>
          `
        : ''}
    `;
  }

  _bgPage() {
    return html`
      ${this._preview()}
      <div class="group">
        <div class="cell wide">
          <label>卡片背景</label>
          <div class="cards">
            ${BG_TYPES.map(
              (b) => html`
                <button
                  class=${`bgcard ${this.bgType === b.v ? 'on' : ''}`}
                  @click=${() => {
                    this.bgType = b.v;
                  }}
                >
                  <span class=${`swatch ${b.v}`}></span>
                  <b>${b.t}</b>
                  <em>${b.d}</em>
                </button>
              `,
            )}
          </div>
        </div>

        ${this.bgType === 'transparent'
          ? html`<div class="cell wide tip">透明模式不画任何底色，卡片会直接透出面板背景，适合搭配浅色壁纸。</div>`
          : html`
              ${this._range('不透明度', 'bgOpacity', 0, 100, '%', '越高越实，越低越通透。')}
              ${this.bgType === 'blur'
                ? this._range('模糊强度', 'bgBlur', 0, 40, 'px', '封面虚化的程度，0 等于清晰封面加暗色蒙层。')
                : ''}
              ${this._color('底色', 'bgColor', '毛玻璃模式的蒙层颜色，或纯色块的填充色。')}
            `}
      </div>
    `;
  }

  _textPage() {
    return html`
      ${this._preview()}
      <div class="group">
        ${this._color('歌名颜色', 'titleColor', '只影响卡片里的歌名，不影响左上角服务器名称。')}
        ${this._range('歌名字号', 'textSize', 11, 26, 'px')}
        ${this._color('其他文字颜色', 'textColor', '左上角服务器标题、进度时间等；与歌名颜色相互独立。')}
        ${this._color('歌词颜色', 'lyricColor')}
        ${this._color('歌词高亮颜色', 'lyricHiColor', '当前正在唱的这一行，会从歌词颜色渐变到高亮色。')}
        ${this._range('歌词字号', 'lyricSize', 9, 24, 'px')}
      </div>
    `;
  }

  render() {
    const tabs = [
      ['conn', '连接'],
      ['bg', '卡片外观'],
      ['text', '文字与歌词'],
    ];
    return html`
      <div class="wrap ${this.compact ? 'compact' : ''}">
        <div class="head">
          <div class="logo">
            <img src=${MUSIC_ICON} alt="" />
          </div>
          <div class="ht">
            <div class="h1">${this._style.serverName}</div>
            <div class="h2">飞牛音乐播放器 · ${this._token ? '已登录' : '未连接'}</div>
          </div>
        </div>

        <div class="tabs">
          ${tabs.map(
            ([k, t]) =>
              html`<button class=${this.tab === k ? 'on' : ''} @click=${() => (this.tab = k)}>${t}</button>`,
          )}
        </div>

        <div class="body">
          ${this.tab === 'conn' ? this._connPage() : ''}
          ${this.tab === 'bg' ? this._bgPage() : ''}
          ${this.tab === 'text' ? this._textPage() : ''}
          ${this.success
            ? html`<div class="ok-banner">
                <span class="ok-mark">✓</span><b>${this.status}</b>
              </div>`
            : this.status
              ? html`<div class="msg ok">${this.status}</div>`
              : ''}
          ${this.error ? html`<div class="msg bad">${this.error}</div>` : ''}
        </div>

        <div class="foot">
          <button class="save" ?disabled=${this.busy} @click=${() => this._save()}>
            ${this.busy ? '处理中…' : '保存'}
          </button>
          <div class="note">账号密码只保存在你自己的面板里，仅用于换取飞牛登录令牌。</div>
        </div>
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
      --line: rgba(255, 255, 255, 0.1);
      --accent: #fc5732;
      --t2: rgba(255, 255, 255, 0.62);
      --t3: rgba(255, 255, 255, 0.4);
    }
    * {
      box-sizing: border-box;
    }
    .wrap {
      height: 100%;
      display: flex;
      flex-direction: column;
      padding: 18px 20px 0;
      background: radial-gradient(120% 90% at 50% -10%, #322e46 0%, #1b1924 45%, #14121b 100%);
    }
    .head {
      display: flex;
      align-items: center;
      gap: 10px;
      flex: none;
    }
    .logo {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      overflow: hidden;
      box-shadow: 0 5px 16px rgba(0, 0, 0, 0.42);
      flex: none;
    }
    .logo img {
      display: block;
      width: 100%;
      height: 100%;
    }
    .h1 {
      font-size: 14.5px;
      font-weight: 600;
    }
    .h2 {
      font-size: 11.5px;
      color: var(--t3);
      margin-top: 2px;
    }
    .tabs {
      display: flex;
      gap: 4px;
      padding: 3px;
      margin: 14px 0 12px;
      border-radius: 9px;
      background: rgba(255, 255, 255, 0.055);
      flex: none;
    }
    .tabs button {
      flex: 1;
      height: 30px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--t2);
      font-size: 12.5px;
      cursor: pointer;
      font-family: inherit;
      transition: all 0.15s;
    }
    .tabs button:hover {
      color: #fff;
    }
    .tabs button.on {
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
      font-weight: 600;
    }
    .body {
      flex: 1;
      min-height: 0;
      overflow-y: auto;
      padding-right: 2px;
      padding-bottom: 6px;
    }
    .body::-webkit-scrollbar {
      width: 6px;
    }
    .body::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.14);
      border-radius: 3px;
    }
    .group {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      padding: 14px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.028);
      border: 1px solid rgba(255, 255, 255, 0.055);
      margin-bottom: 10px;
    }
    .cell {
      width: calc(50% - 6px);
      min-width: 0;
    }
    .cell.wide {
      width: 100%;
    }
    .cell > label {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      font-size: 11.5px;
      color: var(--t2);
      margin-bottom: 6px;
    }
    .cell > label b {
      font-weight: 600;
      color: #fff;
      font-variant-numeric: tabular-nums;
    }
    .sub {
      font-size: 11px;
      line-height: 1.7;
      color: var(--t3);
      margin-top: 6px;
    }
    .tip {
      font-size: 11.5px;
      line-height: 1.7;
      color: var(--t3);
      padding: 2px 0;
    }
    code {
      background: rgba(255, 255, 255, 0.08);
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 10.5px;
    }
    .input,
    .field {
      width: 100%;
      height: 36px;
      border-radius: 8px;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.05);
      color: #fff;
      font-size: 12.5px;
      font-family: inherit;
      display: flex;
      align-items: center;
      transition: border-color 0.15s, background 0.15s;
    }
    .input {
      padding: 0 11px;
      outline: none;
    }
    .field input {
      flex: 1;
      min-width: 0;
      height: 100%;
      border: none;
      background: transparent;
      color: #fff;
      font-size: 12.5px;
      padding: 0 11px;
      outline: none;
      font-family: inherit;
    }
    .field .suffix {
      flex: none;
      padding-right: 11px;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.35);
      user-select: none;
    }
    .field:focus-within,
    .input:focus {
      border-color: rgba(252, 87, 50, 0.6);
      background: rgba(255, 255, 255, 0.07);
    }
    .seg {
      display: flex;
      gap: 4px;
      padding: 3px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.06);
    }
    .seg button {
      flex: 1;
      height: 30px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--t2);
      font-size: 12px;
      cursor: pointer;
      font-family: inherit;
    }
    .seg button.on {
      background: rgba(255, 255, 255, 0.13);
      color: #fff;
      font-weight: 600;
    }
    .adv {
      display: flex;
      justify-content: space-between;
      font-size: 11.5px;
      color: var(--t3);
      cursor: pointer;
      user-select: none;
      margin-bottom: 8px;
    }
    .adv:hover {
      color: var(--t2);
    }
    .mini {
      margin-top: 6px;
      padding: 5px 12px;
      font-size: 11px;
      color: var(--t2);
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 6px;
      cursor: pointer;
    }
    .mini:hover {
      color: #fff;
      border-color: rgba(255, 255, 255, 0.3);
    }
    /* 背景样式选择 */
    .cards {
      display: flex;
      gap: 8px;
    }
    .bgcard {
      flex: 1;
      min-width: 0;
      padding: 8px;
      border-radius: 10px;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.03);
      color: var(--t2);
      cursor: pointer;
      text-align: left;
      font-family: inherit;
      transition: all 0.15s;
    }
    .bgcard:hover {
      background: rgba(255, 255, 255, 0.06);
    }
    .bgcard.on {
      border-color: rgba(252, 87, 50, 0.65);
      background: rgba(252, 87, 50, 0.1);
      color: #fff;
    }
    .bgcard b {
      display: block;
      font-size: 12px;
      font-weight: 600;
      margin: 6px 0 2px;
    }
    .bgcard em {
      display: block;
      font-size: 10px;
      font-style: normal;
      color: var(--t3);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .swatch {
      display: block;
      height: 26px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.1);
    }
    .swatch.blur {
      background: linear-gradient(120deg, #7a4a86, #2b6f8f 55%, #b8512f);
      filter: blur(3px);
    }
    .swatch.solid {
      background: #14121b;
    }
    .swatch.transparent {
      background: repeating-conic-gradient(rgba(255, 255, 255, 0.12) 0% 25%, transparent 0% 50%) 0 0 / 10px 10px;
    }
    /* 颜色 */
    .color-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }
    input[type='color'] {
      width: 38px;
      height: 34px;
      padding: 0;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: transparent;
      cursor: pointer;
      flex: none;
    }
    input[type='color']::-webkit-color-swatch-wrapper {
      padding: 3px;
    }
    input[type='color']::-webkit-color-swatch {
      border: none;
      border-radius: 5px;
    }
    .hex {
      flex: 1;
      min-width: 0;
      height: 34px;
      border-radius: 8px;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.05);
      color: #fff;
      font-size: 12px;
      padding: 0 10px;
      outline: none;
      font-family: ui-monospace, Menlo, monospace;
      text-transform: lowercase;
    }
    .hex:focus {
      border-color: rgba(252, 87, 50, 0.6);
    }
    input[type='range'] {
      width: 100%;
      height: 4px;
      -webkit-appearance: none;
      appearance: none;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.14);
      outline: none;
      margin: 8px 0 2px;
    }
    input[type='range']::-webkit-slider-thumb {
      -webkit-appearance: none;
      width: 15px;
      height: 15px;
      border-radius: 50%;
      background: #fff;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
      cursor: pointer;
    }
    /* 预览 */
    .pv {
      position: relative;
      height: 104px;
      border-radius: 12px;
      overflow: hidden;
      margin-bottom: 10px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background-image: repeating-conic-gradient(rgba(255, 255, 255, 0.1) 0% 25%, transparent 0% 50%);
      background-size: 12px 12px;
      flex: none;
    }
    .pv-cover {
      position: absolute;
      inset: -20%;
      background: conic-gradient(from 200deg, #8b3d6b, #3c4f8a 45%, #b8512f 75%, #8b3d6b);
      transform: scale(1.02);
    }
    .pv-veil {
      position: absolute;
      inset: 0;
    }
    .pv-in {
      position: absolute;
      inset: 0;
      padding: 9px 12px;
      display: flex;
      flex-direction: column;
      justify-content: center;
    }
    .pv-top {
      position: absolute;
      left: 12px;
      top: 8px;
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.05em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: calc(100% - 24px);
    }
    .pv-top img {
      width: 11px;
      height: 11px;
      border-radius: 3px;
      flex: none;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
    }
    .pv-hi {
      font-weight: 600;
      line-height: 1.5;
      -webkit-background-clip: text;
      background-clip: text;
      color: transparent;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pv-dim {
      line-height: 1.5;
      margin-bottom: 6px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .pv-title {
      font-weight: 700;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-shadow: 0 1px 10px rgba(0, 0, 0, 0.4);
    }
    /* 底部 */
    .foot {
      flex: none;
      padding: 10px 2px 16px;
      border-top: 1px solid rgba(255, 255, 255, 0.07);
    }
    .save {
      width: 100%;
      height: 40px;
      border: none;
      border-radius: 10px;
      background: linear-gradient(135deg, #fc5732, #e6432b);
      color: #fff;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
      box-shadow: 0 8px 20px rgba(252, 87, 50, 0.26);
    }
    .save:hover {
      filter: brightness(1.06);
    }
    .save:disabled {
      opacity: 0.6;
      cursor: default;
      box-shadow: none;
    }
    .note {
      margin-top: 8px;
      font-size: 10.5px;
      color: rgba(255, 255, 255, 0.28);
      text-align: center;
    }
    .msg {
      margin: 6px 0 4px;
      padding: 9px 11px;
      border-radius: 8px;
      font-size: 11.5px;
      line-height: 1.7;
      word-break: break-all;
    }
    .msg.ok {
      background: rgba(64, 190, 120, 0.14);
      color: #7fe0a8;
    }
    .msg.bad {
      background: rgba(252, 87, 50, 0.14);
      color: #ff9a86;
    }
    .ok-banner {
      margin: 6px 0 4px;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 11px 13px;
      border-radius: 9px;
      background: rgba(64, 190, 120, 0.13);
      border: 1px solid rgba(64, 190, 120, 0.3);
      animation: ok-in 0.26s ease-out;
    }
    .ok-mark {
      width: 24px;
      height: 24px;
      flex: none;
      border-radius: 50%;
      background: #40be78;
      color: #0f1a13;
      font-size: 14px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .ok-banner b {
      font-size: 12.5px;
      color: #a8ecc4;
      font-weight: 600;
    }
    @keyframes ok-in {
      from {
        opacity: 0;
        transform: translateY(5px);
      }
      to {
        opacity: 1;
        transform: none;
      }
    }
    /* 退出登录 */
    .logout-box {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-top: 12px;
      padding: 12px 14px;
      border-radius: 11px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.028);
    }
    .logout-info {
      flex: 1;
      min-width: 0;
    }
    .logout-info b {
      display: block;
      font-size: 12px;
      color: var(--t2);
    }
    .logout-info span {
      display: block;
      font-size: 10.5px;
      line-height: 1.6;
      color: var(--t3);
      margin-top: 3px;
    }
    .logout-btn {
      flex: none;
      height: 34px;
      padding: 0 14px;
      border-radius: 8px;
      border: 1px solid rgba(252, 87, 50, 0.4);
      background: rgba(252, 87, 50, 0.1);
      color: #ff9a86;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
      transition: all 0.15s;
    }
    .logout-btn:hover {
      background: rgba(252, 87, 50, 0.18);
    }
    .logout-btn.confirm {
      background: #fc5732;
      color: #fff;
    }
    .logout-btn:disabled {
      opacity: 0.6;
      cursor: default;
    }
  `;
}

if (!customElements.get(ELEMENT)) customElements.define(ELEMENT, SettingsPanel);

function pretty(base) {
  return String(base || '').replace(/^https?:\/\//, '');
}

function describeError(e, firstBase) {
  const msg = String(e?.message || e || '未知错误');
  if (/不是飞牛音乐接口/.test(msg)) {
    return '这个地址指向的不是飞牛音乐服务：请只填飞牛 ID（例如 yourname），或带 /music 的服务器地址。';
  }
  if (/用户名或密码错误/.test(msg)) return '用户名或密码错误，或该账号没有音乐库权限';
  if (/登录已失效/.test(msg)) return '登录状态已失效，请重新填写密码';
  if (/请填写/.test(msg) || /格式/.test(msg)) return msg;
  if (/timeout|超时|ETIMEDOUT/i.test(msg)) {
    return `连接超时：连不上 ${pretty(firstBase)}。确认 NAS 开着、地址正确；外网建议改用飞牛 ID。`;
  }
  if (/Failed|refused|ECONNREFUSED|ENOTFOUND|getaddrinfo|network/i.test(msg)) {
    return `连接失败：连不上 ${pretty(firstBase)}。内网用 IP:5666，外网用飞牛 ID。`;
  }
  return msg;
}
