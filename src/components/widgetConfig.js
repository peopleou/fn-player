import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, css } from 'lit';
import { loadConfig } from '../lib/config.js';
import './settingsPanel.js';

/** 设置窗口：连接 + 卡片外观 + 文字/歌词 */
export class WidgetConfig extends SunPanelPageElement {
  static properties = {
    spCtx: { type: Object, attribute: false },
    cfg: { state: true },
  };

  constructor() {
    super();
    this.cfg = null;
  }

  async onInitialized(info = {}) {
    try {
      this.cfg = await loadConfig(this.spCtx.api, info?.widgetInfo?.config || this.spCtx?.widgetInfo?.config);
    } catch {
      this.cfg = {};
    }
  }

  /** 保存/退出成功：留出时间显示成功反馈，再让卡片刷新并关掉设置窗 */
  _done(e) {
    e?.stopPropagation?.();
    this.spCtx?.api?.timer?.setTimeout(() => {
      try {
        this.spCtx.api.window.close();
      } catch {
        /* ignore */
      }
    }, 1300);
  }

  render() {
    return html`
      <div class="wrap">
        <fn-settings-panel .spCtx=${this.spCtx} .cfg=${this.cfg} compact @saved=${this._done}></fn-settings-panel>
      </div>
    `;
  }

  static styles = css`
    :host {
      display: block;
      height: 100%;
      background: #14121b;
    }
    .wrap {
      height: 100%;
      overflow: hidden;
    }
  `;
}
