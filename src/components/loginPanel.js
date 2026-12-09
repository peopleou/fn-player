/**
 * 连接 / 登录面板（主页面与设置窗口共用）
 *
 * 支持两种连接方式：
 *   1. 飞牛 ID（FN Connect）：最安全，不需要公网 IP / 端口映射，走官方中继
 *   2. 服务器地址：内网 IP:端口，或自己的域名/反代地址
 */
import { LitElement, html, css } from 'lit';
import { MUSIC_ICON } from '../lib/brand.js';
import { FnApi, candidatesFor, fnidFrom, makeDeviceId } from '../lib/api.js';
import { saveConfig, CFG_NODE } from '../lib/config.js';

const PROBE_TIMEOUT = 8000;
const ELEMENT = 'fn-login-panel';
// Sun-Panel 面板账户登出后，宿主的 dataNode / network 代理会抛
// "[MicroAppApi] not logged in yet"。这类错误与飞牛账号无关，必须单独解释，
// 否则用户会误以为密码填错了。
const HOST_LOGOUT_MSG =
  'Sun-Panel 面板账户已退出：微应用需要面板登录后才能读写配置与发起请求。请先在面板重新登录，再刷新本页，然后重试。这不是飞牛账号或密码的问题。';

export class LoginPanel extends LitElement {
  static properties = {
    spCtx: { attribute: false },
    cfg: { attribute: false },
    compact: { type: Boolean },
    mode: { state: true },
    fnid: { state: true },
    url: { state: true },
    username: { state: true },
    password: { state: true },
    wanUrl: { state: true },
    showAdvanced: { state: true },
    busy: { state: true },
    status: { state: true },
    error: { state: true },
    serverName: { state: true },
    connectedName: { state: true },
    success: { state: true },
    hostLoggedOut: { state: true },
  };

  constructor() {
    super();
    this.mode = 'fnid';
    this.fnid = '';
    this.url = '';
    this.username = '';
    this.password = '';
    this.wanUrl = '';
    this.showAdvanced = false;
    this.busy = false;
    this.status = '';
    this.error = '';
    this.serverName = '';
    this.connectedName = '';
    this.success = false;
    this.hostLoggedOut = false;
    this._deviceId = '';
    this._hostChecked = false;
  }

  willUpdate(changed) {
    // spCtx 由父组件传入，首次拿到时后台探测一次面板登录态，
    // 这样用户一打开设置就能看到提示，不必等点「登录」才报错。
    if (changed.has('spCtx') && this.spCtx && !this._hostChecked) {
      this._hostChecked = true;
      this._hostReady().then((ok) => {
        this.hostLoggedOut = !ok;
      });
    }
    if (changed.has('cfg') && this.cfg) {
      this.mode = this.cfg.connType === 'url' ? 'url' : 'fnid';
      this.fnid = this.cfg.fnid || '';
      this.url = this.cfg.baseUrl || '';
      this.username = this.cfg.username || '';
      this.password = this.cfg.password || '';
      this.wanUrl = this.cfg.wanUrl || '';
      this.serverName = this.cfg.serverName || '';
      this.showAdvanced = Boolean(this.cfg.wanUrl || this.cfg.mediaRelay);
      this._deviceId = this.cfg.deviceId || '';
    }
  }

  get _input() {
    return (this.mode === 'fnid' ? this.fnid : this.url).trim();
  }

  _setMode(m) {
    if (this.busy) return;
    this.mode = m;
    this.error = '';
    this.status = '';
  }

  /** 探测宿主面板是否仍有登录用户；只把「未登录」视为不可用，其他错误放行 */
  async _hostReady() {
    const d = this.spCtx?.api?.dataNode?.user;
    if (!d) return true;
    try {
      if (d.getByKeys) await d.getByKeys(CFG_NODE, ['token']);
      else if (d.getByKey) await d.getByKey(CFG_NODE, 'token');
      return true;
    } catch (e) {
      return !/not logged in|未登录|MicroAppApi/i.test(String(e?.message || e));
    }
  }

  async submit() {
    if (this.busy) return;
    this.error = '';
    this.status = '';
    this.connectedName = '';
    this.success = false;

    if (!this._input) {
      this.error = this.mode === 'fnid' ? '请填写你的飞牛 ID' : '请填写服务器地址';
      return;
    }
    if (!this.username || !this.password) {
      this.error = '请填写飞牛账号和密码';
      return;
    }

    if (!this._deviceId) this._deviceId = makeDeviceId();

    this.busy = true;
    let lastErr = null;
    let hit = null;
    let candidates = [];
    try {
      // 面板账户已退出时，后面所有 SDK 调用都会失败，提前拦住并给出可操作的指引。
      if (!(await this._hostReady())) {
        this.hostLoggedOut = true;
        this.error = HOST_LOGOUT_MSG;
        return;
      }
      this.hostLoggedOut = false;
      // 飞牛 ID：先问 FN Connect 要真实中继域名（不同账号域名可能不同）
      if (this.mode === 'fnid') this.status = '正在查询飞牛 ID 的中继地址…';
      candidates = await candidatesFor(this.spCtx, this._input);
      if (!candidates.length) throw new Error('地址格式不对，看看下面的例子');
      for (const base of candidates) {
        this.status = `正在连接 ${base.replace(/^https?:\/\//, '')} …`;
        const api = new FnApi(this.spCtx);
        api.configure(base);
        try {
          const info = await api.sysConfig(PROBE_TIMEOUT);
          hit = { base, api, info };
          break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (!hit) throw lastErr || new Error('连不上');

      const info = hit.info || {};
      this.connectedName = info.serverName || 'fnAudio';
      this.status = `已连上 ${this.connectedName}，正在登录…`;

      const { token } = await hit.api.login(this.username.trim(), this.password, this._deviceId);
      // JSON 接口走服务端代理：优先内网 IP（NAS 本机最稳）。
      // 但封面/音频是浏览器直连，外网访问时内网 IP 不可达 —— 自动把官方解析出的
      // 中继域名填进「外网媒体地址」，这样内网走内网 IP、外网走中继域名，两不误。
      const relay = candidates.find((c) => /\.fnos\.net$/i.test(c.replace(/^https?:\/\//, '').split('/')[0]));
      const wanUrl = this.wanUrl || (this.mode === 'fnid' ? relay || '' : '');
      const cfg = {
        // 保留设置窗口里配过的名称与外观，别因为重新登录被重置
        ...(this.cfg || {}),
        connType: this.mode,
        serverName: this.serverName.trim(),
        fnid: this.mode === 'fnid' ? fnidFrom(this.fnid) : '',
        baseUrl: hit.base,
        username: this.username.trim(),
        password: this.password,
        wanUrl,
        deviceId: this._deviceId,
        token,
      };
      // saveConfig 内部会把中继域名自愈成真正可达的地址（优先内网 IP）。
      // 事件必须派发自愈后的地址，否则主页面会拿中继域名去拉列表 —— 容器内 DNS 解析不了，曲库就空了。
      const saved = await saveConfig(this.spCtx?.api, cfg);
      const detail = { ...cfg, baseUrl: saved?.baseUrl || cfg.baseUrl };
      this.success = true;
      this.status = '登录成功，正在进入音乐库…';
      // 停留片刻，让成功反馈真正可见，再切到主界面
      await new Promise((r) => this.spCtx?.api?.timer?.setTimeout(r, 900));
      this.dispatchEvent(
        new CustomEvent('login', { detail, bubbles: true, composed: true }),
      );
    } catch (e) {
      this.error = describeError(e, candidates[0] || this._input);
    } finally {
      this.busy = false;
    }
  }

  _onKey(e) {
    if (e.key === 'Enter') this.submit();
  }

  render() {
    return html`
      <div class="wrap ${this.compact ? 'compact' : ''}">
        <div class="card">
          <div class="brand">
            <div class="logo">
              <img src=${MUSIC_ICON} alt="" />
            </div>
            <div>
              <div class="t1">连接飞牛音乐</div>
              <div class="t2">用你自己的飞牛账号登录</div>
            </div>
          </div>

          ${this.hostLoggedOut
            ? html`<div class="host-warn">
                <b>Sun-Panel 面板账户已退出</b>
                <span>微应用需要面板登录后才能读写配置与发起请求。请先在面板重新登录，再刷新本页，然后重试。</span>
              </div>`
            : ''}

          <div class="tabs">
            <button class=${this.mode === 'fnid' ? 'on' : ''} @click=${() => this._setMode('fnid')}>
              飞牛 ID
            </button>
            <button class=${this.mode === 'url' ? 'on' : ''} @click=${() => this._setMode('url')}>
              服务器地址
            </button>
          </div>

          ${this.mode === 'fnid'
            ? html`
                <label class="label">飞牛 ID（FN Connect）</label>
                <input
                  class="input"
                  .value=${this.fnid}
                  placeholder="只填 ID，例如 yourname"
                  autocomplete="off"
                  spellcheck="false"
                  @input=${(e) => {
                    this.fnid = e.target.value;
                  }}
                  @keydown=${this._onKey}
                />
                <div class="hint">
                  在飞牛系统「设置 → 远程访问 → FN Connect」里可以看到自己的 ID，只填 ID 本身即可。也支持直接粘贴完整链接（如
                  https://fnos.net/yourname 或 https://yourname.fnos.net），程序会自动识别并查询这台 NAS 的真实接口地址。
                </div>
              `
            : html`
                <label class="label">服务器地址</label>
                <input
                  class="input"
                  .value=${this.url}
                  placeholder="192.168.1.10:5666"
                  autocomplete="off"
                  spellcheck="false"
                  @input=${(e) => {
                    this.url = e.target.value;
                  }}
                  @keydown=${this._onKey}
                />
                <div class="hint">
                  内网填 <code>IP:5666</code>（HTTP）或 <code>IP:5667</code>（HTTPS）—— 飞牛 Web 服务默认端口，不写端口会自动试这两个；有域名或反代的直接填完整地址。
                </div>
              `}

          <label class="label">服务器名称（选填）</label>
          <input
            class="input"
            .value=${this.serverName}
            placeholder="留空默认「飞牛音乐」"
            autocomplete="off"
            spellcheck="false"
            @input=${(e) => {
              this.serverName = e.target.value;
            }}
            @keydown=${this._onKey}
          />
          <div class="hint">
            留空即显示「飞牛音乐」。它会作为程序名称显示在卡片与播放页左上角，多台 NAS 可以取不同名称方便区分。
          </div>

          <div class="two">
            <div>
              <label class="label">账号</label>
              <input
                class="input"
                .value=${this.username}
                placeholder="飞牛用户名"
                autocomplete="username"
                @input=${(e) => {
                  this.username = e.target.value;
                }}
                @keydown=${this._onKey}
              />
            </div>
            <div>
              <label class="label">密码</label>
              <input
                class="input"
                type="password"
                .value=${this.password}
                placeholder="登录密码"
                autocomplete="current-password"
                @input=${(e) => {
                  this.password = e.target.value;
                }}
                @keydown=${this._onKey}
              />
            </div>
          </div>

          <div class="adv-toggle" @click=${() => (this.showAdvanced = !this.showAdvanced)}>
            <span>${this.showAdvanced ? '收起' : '高级选项'}</span>
            <span class="chev">${this.showAdvanced ? '▾' : '▸'}</span>
          </div>
          ${this.showAdvanced
            ? html`
                <label class="label">外网媒体地址（选填）</label>
                <input
                  class="input"
                  .value=${this.wanUrl}
                  placeholder="https://music.example.com"
                  @input=${(e) => {
                    this.wanUrl = e.target.value;
                  }}
                />
                <div class="hint">
                  封面和音频由浏览器直接加载。如果外网打开时封面/声音加载不出来，在这里填一个外网能访问的地址（反代或 DDNS）；用飞牛
                  ID 登录时留空即可。
                </div>
              `
            : ''}

          <button class="submit" @click=${() => this.submit()} ?disabled=${this.busy}>
            ${this.busy ? '登录中…' : '登录'}
          </button>

          ${this.success
            ? html`<div class="ok-banner">
                <span class="ok-mark">✓</span>
                <div>
                  <b>登录成功</b>
                  <small>已连接 ${this.connectedName || this.serverName || '飞牛音乐'}</small>
                </div>
              </div>`
            : this.status && !this.error
              ? html`<div class="msg ok">${this.status}</div>`
              : ''}
          ${this.error ? html`<div class="msg bad">${this.error}</div>` : ''}

          <div class="foot">
            只连接你填写的这台 NAS，账号密码仅用于换取登录令牌，令牌有效期约一年，过期会自动重新登录。
          </div>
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
      --accent: #fc5732;
      --line: rgba(255, 255, 255, 0.1);
    }
    .wrap {
      box-sizing: border-box;
      height: 100%;
      overflow-y: auto;
      padding: 28px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: radial-gradient(120% 90% at 50% -10%, #34304a 0%, #1b1924 45%, #14121b 100%);
    }
    .wrap.compact {
      padding: 22px 24px;
      align-items: flex-start;
    }
    .card {
      width: 100%;
      max-width: 410px;
      display: flex;
      flex-direction: column;
      background: rgba(255, 255, 255, 0.025);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 16px;
      padding: 26px 24px 22px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
    }
    .wrap.compact .card {
      max-width: 100%;
      padding: 20px 18px 16px;
      background: transparent;
      border: none;
      box-shadow: none;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 22px;
    }
    .logo {
      width: 42px;
      height: 42px;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.42);
      flex: none;
    }
    .logo img {
      display: block;
      width: 100%;
      height: 100%;
    }
    .t1 {
      font-size: 17px;
      font-weight: 600;
      letter-spacing: 0.01em;
    }
    .t2 {
      font-size: 12px;
      color: rgba(255, 255, 255, 0.55);
      margin-top: 4px;
    }
    .tabs {
      display: flex;
      gap: 6px;
      padding: 4px;
      border-radius: 10px;
      background: rgba(255, 255, 255, 0.06);
      margin-bottom: 20px;
    }
    .tabs button {
      flex: 1;
      height: 32px;
      border: none;
      border-radius: 7px;
      background: transparent;
      color: rgba(255, 255, 255, 0.6);
      font-size: 13px;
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
    .label {
      display: block;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.6);
      margin: 0 0 7px;
    }
    .two {
      display: flex;
      gap: 12px;
      margin-top: 16px;
    }
    .two > div {
      flex: 1;
      min-width: 0;
    }
    .input,
    .field {
      width: 100%;
      box-sizing: border-box;
      height: 42px;
      border-radius: 9px;
      border: 1px solid var(--line);
      background: rgba(255, 255, 255, 0.05);
      color: #fff;
      font-size: 13.5px;
      display: flex;
      align-items: center;
      transition: border-color 0.15s, background 0.15s;
    }
    .input {
      padding: 0 13px;
      outline: none;
      font-family: inherit;
    }
    .field:focus-within,
    .input:focus {
      border-color: rgba(252, 87, 50, 0.6);
      background: rgba(255, 255, 255, 0.07);
    }
    .field input {
      flex: 1;
      min-width: 0;
      height: 100%;
      border: none;
      background: transparent;
      color: #fff;
      font-size: 13.5px;
      padding: 0 13px;
      outline: none;
      font-family: inherit;
    }
    .field .suffix {
      flex: none;
      padding: 0 13px 0 0;
      font-size: 13px;
      color: rgba(255, 255, 255, 0.38);
      user-select: none;
    }
    .hint {
      font-size: 11.5px;
      line-height: 1.8;
      color: rgba(255, 255, 255, 0.42);
      margin-top: 8px;
    }
    code {
      background: rgba(255, 255, 255, 0.08);
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 11px;
    }
    .adv-toggle {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 18px;
      font-size: 12px;
      color: rgba(255, 255, 255, 0.45);
      cursor: pointer;
      user-select: none;
    }
    .adv-toggle:hover {
      color: rgba(255, 255, 255, 0.75);
    }
    .chev {
      font-size: 10px;
    }
    .submit {
      height: 44px;
      border: none;
      border-radius: 10px;
      background: linear-gradient(135deg, #fc5732, #e6432b);
      color: #fff;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      font-family: inherit;
      box-shadow: 0 8px 22px rgba(252, 87, 50, 0.28);
      transition: transform 0.12s, box-shadow 0.12s;
      margin-top: 22px;
    }
    .submit:hover {
      transform: translateY(-1px);
    }
    .submit:disabled {
      opacity: 0.6;
      cursor: default;
      transform: none;
      box-shadow: none;
    }
    .host-warn {
      margin-top: 14px;
      padding: 12px 14px;
      border-radius: 10px;
      background: rgba(255, 178, 66, 0.12);
      border: 1px solid rgba(255, 178, 66, 0.34);
      color: #ffd39a;
      line-height: 1.7;
    }
    .host-warn b {
      display: block;
      font-size: 13px;
      margin-bottom: 3px;
    }
    .host-warn span {
      display: block;
      font-size: 12px;
      color: rgba(255, 211, 154, 0.78);
    }
    .msg {
      margin-top: 12px;
      padding: 10px 12px;
      border-radius: 8px;
      font-size: 12.5px;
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
      margin-top: 14px;
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 13px 15px;
      border-radius: 11px;
      background: rgba(64, 190, 120, 0.13);
      border: 1px solid rgba(64, 190, 120, 0.32);
      animation: ok-in 0.28s ease-out;
    }
    .ok-mark {
      width: 30px;
      height: 30px;
      flex: none;
      border-radius: 50%;
      background: #40be78;
      color: #0f1a13;
      font-size: 18px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .ok-banner b {
      display: block;
      font-size: 13.5px;
      color: #a8ecc4;
    }
    .ok-banner small {
      display: block;
      font-size: 11.5px;
      color: rgba(168, 236, 196, 0.7);
      margin-top: 3px;
    }
    @keyframes ok-in {
      from {
        opacity: 0;
        transform: translateY(6px);
      }
      to {
        opacity: 1;
        transform: none;
      }
    }
    .foot {
      margin-top: 18px;
      font-size: 11px;
      line-height: 1.8;
      color: rgba(255, 255, 255, 0.3);
    }
  `;
}

if (!customElements.get(ELEMENT)) customElements.define(ELEMENT, LoginPanel);

function describeError(e, firstBase) {
  const msg = String(e?.message || e || '未知错误');
  if (/not logged in|未登录|MicroAppApi/i.test(msg)) return HOST_LOGOUT_MSG;
  if (/不是飞牛音乐接口/.test(msg)) {
    return '这个地址指向的不是飞牛音乐服务：请只填飞牛 ID（例如 yourname），或带 /music 的服务器地址。';
  }
  if (/用户名或密码错误/.test(msg)) return '用户名或密码错误，或者该账号没有音乐库权限';
  if (/登录已失效/.test(msg)) return '登录状态已失效，请重新填写密码';
  if (/timeout|超时|ETIMEDOUT/i.test(msg)) {
    return `连接超时：连不上 ${pretty(firstBase)}。确认 NAS 开着、地址正确，外网请改用飞牛 ID 登录。`;
  }
  if (/Failed|refused|ECONNREFUSED|ENOTFOUND|getaddrinfo|network/i.test(msg)) {
    return `连接失败：连不上 ${pretty(firstBase)}。检查地址是否正确（内网用 IP:5666，外网用飞牛 ID）。`;
  }
  return msg;
}

function pretty(base) {
  return String(base || '').replace(/^https?:\/\//, '');
}
