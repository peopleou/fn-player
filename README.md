# 飞牛音乐播放器 · Sun-Panel 微应用

在 [Sun-Panel](https://sun-panel.top) 面板里直接浏览、搜索、播放你飞牛 NAS（fnOS）上的音乐库。支持桌面卡片（含逐字歌词）、独立播放页面、飞牛 ID 远程登录，以及背景/配色/字号的完整自定义。

> 本项目是第三方客户端，与飞牛官方无关联。它只访问你自己填写的 NAS 地址；播放 NAS 本地音乐所需的媒体转发组件由你在自己的 NAS 上部署，不经过任何第三方服务器。

![播放页](docs/screenshots/player.png)

![曲库列表](docs/screenshots/library.png)

## 功能

- **两种连接方式**：飞牛 ID（FN Connect 自动解析真实中继地址）或直接填内网/外网地址（`IP:端口`、域名、完整 URL）
- **完整曲库**：全部歌曲、最近播放、我的歌单、搜索（歌曲/歌手/专辑）、分页
- **播放能力**：顺序播放、上一首/下一首、拖动进度、封面模糊背景
- **逐字歌词**：独立歌词页，当前行放大高亮，点击任意行跳转播放位置
- **卡片组件**：4x4 / 2x4 / 2x2 三种尺寸，可显示歌名与多行歌词，背景支持透明、毛玻璃、纯色块，歌名颜色与其他文字颜色独立配置
- **主题自定义**：背景类型与透明度、模糊强度、歌名颜色、文字颜色、歌词颜色/高亮色/字号
- **会话自愈**：令牌过期自动重登；配置损坏（如把飞牛 ID 误存成地址）自动修复

## 环境要求

- Node.js >= 18.20
- Sun-Panel v2（含微应用支持）
- 一台已开启音乐服务的飞牛 NAS

## 开发与构建

```bash
npm install

# 本地开发（需要 Sun-Panel 宿主注入 spCtx，见官方文档）
npm run dev

# 构建产物到 dist/
npm run build

# 构建并打包成可导入的 zip，输出到 packages/
npm run pack
```

打包后的 `packages/peopleou-fnplayer-<version>.zip` 可直接在 Sun-Panel 的微应用管理页导入。

## 安装

1. 下载或自行打包得到 `peopleou-fnplayer-x.y.z.zip`
2. Sun-Panel → 应用市场 / 微应用 → 导入本地微应用包
3. 把「飞牛音乐播放器」添加到桌面，点击卡片即可登录

## 配置说明

首次打开卡片会进入登录页，二选一：

| 方式 | 填写内容 | 适用场景 |
|---|---|---|
| 飞牛 ID | 只填 ID 本身，例如 `yourname` | 内外网都能用，自动走 FN Connect |
| 服务器地址 | `192.168.1.10:5666` 或 `https://music.example.com` | 内网直连或已有反向代理 |

- 端口默认 `5666`（http）/ `5667`（https），端口不同时请一并填写。
- 飞牛 ID 也支持直接粘贴完整链接（`https://fnos.net/yourname` 或 `https://yourname.fnos.net`），程序会自动提取 ID 并向 FN Connect 查询当前可用的中继域名——飞牛的域名通道不止一个，不同账号可能不同，因此不要把域名写死。
- **服务器名称（选填）**：作为程序名称显示在卡片与播放页左上角，留空默认「飞牛音乐」；多台 NAS 可填不同名称区分。
- 登录凭据为你的飞牛账号，密码经 SHA-256 摘要后提交，不明文保存；本地只保存登录令牌与摘要，存放于 Sun-Panel 用户级 `dataNode`（`scope: user`，非公开），不经过任何第三方。

## 本地音乐无法播放？一条命令部署媒体中转

这是飞牛音乐服务的接口限制，不是本应用的缺陷：

- `/music/api/v1/track/stream` 与 `/static/cover` **强制要求 `Authorization` 请求头**，缺少时返回 `401 INVALID TOKEN`
- 服务端**不提供 CORS**，也不接受通过 `?token=`、Cookie 或路径传令牌

而浏览器的 `<audio>` / `<img>` 无法携带自定义请求头，因此需要一个中间层把令牌补上。仓库内提供了极小的实现 `relay/relay.py`（纯标准库、流式转发、支持 Range，只做这一件事）。

### 一键部署（推荐）

把仓库里的 `relay/` 目录（`relay.py` + `docker-compose.yml`，安装包内也已附带）放到 NAS 上，在该目录执行：

```bash
docker compose up -d
```

`docker-compose.yml` 使用 host 网络、挂载 `relay.py`、默认上游 `http://127.0.0.1:30900`、监听 `18086`、开机自启。若飞牛音乐服务端口不是 `30900`，编辑 `FN_UPSTREAM` 后重新 `docker compose up -d`。

健康检查：`curl http://127.0.0.1:18086/health` → `{"ok":true,"upstream":"..."}`

<details><summary>不用 compose？等价的 docker run</summary>

```bash
docker run -d --name fnmusic-relay --restart unless-stopped --network host \
  -e FN_UPSTREAM=http://127.0.0.1:30900 -e PORT=18086 \
  -v "$PWD/relay.py:/app/relay.py:ro" \
  python:3.12-alpine python /app/relay.py
```

</details>

### 部署完之后：通常不用在应用里填地址

应用会自动探测中转，探测顺序：

1. **同源 `/fnrelay`**（HTTPS 页面优先）—— 只要在反代配好路径规则，零配置生效
2. `http://<服务器地址>:18086` —— 内网 HTTP 访问时的默认端口

也可以在设置 → 高级选项里点「自动探测」立即重测，或手动填地址后点「测试中转」。

> **HTTPS 必须配同源路径**：通过 `https://` 打开 Sun-Panel 时，浏览器会拦截 `http://` 的中转请求（Mixed Content），且内网 IP 在公网不可达。此时请把中转挂到同一个 https 域名下的 `/fnrelay` 路径（见下一节）。程序不会再浪费时间去探测必然被拦的 HTTP 地址。

### HTTPS 反代下本地音乐不响？

现象：内网 `http://<NAS>:3002` 一切正常，通过 `https://your.domain` 打开时能登录、能刷出曲库，但 NAS 本地歌曲无法播放（在线音源正常）。

原因：登录与曲库等 JSON 接口走 Sun-Panel 服务端代理（请求由 NAS 本机发出），不受影响；音频与封面则由浏览器 `<audio>` / `<img>` 直连媒体地址。自动探测得到的是 `http://<NAS内网IP>:18086`，HTTPS 页面下该请求会被浏览器按混合内容直接拦截；而且这个内网地址在公网访问时本身就不可达。

解决思路：让中转也通过 HTTPS 暴露，不再依赖内网 IP。

**1）反代加一条路径规则**（以 Nginx 为例；Lucky 请直接用独立子域名，见本节末尾）

在 `your.domain` 的反向代理规则下新增子规则 / 路径规则：

| 项 | 值 |
|---|---|
| 路径前缀 | `/fnrelay` |
| 目标地址 | `http://127.0.0.1:18086` |
| 路径处理 | **去掉 `/fnrelay` 前缀**（各版本叫「路径替换」「忽略前缀」「Trim Prefix」，替换目标填 `/`） |

Nginx 等价写法（`proxy_pass` 结尾的 `/` 就是剥前缀，不能省）：

```nginx
location /fnrelay/ {
    proxy_pass http://127.0.0.1:18086/;   # 末尾 / 会去掉 /fnrelay/ 前缀
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Range $http_range;
    proxy_set_header If-Range $http_if_range;
    proxy_buffering off;                  # 音频流不要缓冲，否则拖不动进度条
    proxy_request_buffering off;
    proxy_read_timeout 300s;
}
```

若反代不在 NAS 上，把 `127.0.0.1` 换成 NAS 的内网 IP。**结尾斜杠是关键**：少了它，请求会以 `/fnrelay/music/api/v1/...` 原样转发给中转，导致 404。

**2）在应用里指定中转地址**

设置 → 高级选项 → 「本地音乐中转地址」填：

```
https://your.domain/fnrelay
```

点「测试中转」应显示 ✓，然后保存并刷新页面。程序会拼出 `https://your.domain/fnrelay/music/api/v1/track/stream?guid=...&t=<token>`，中转把 `t` 还原成 `Authorization` 头，全程同源 HTTPS，不再被拦截。

**3）验证**

```bash
curl https://your.domain/fnrelay/health
# {"ok":true,"upstream":"http://127.0.0.1:30900"}
```

**Lucky 用户：独立子域名（推荐）**。Lucky 的反向代理不做路径重写，官方文档也明确不建议用「域名/路径」形式做反代，因此上面的 `/fnrelay` 方案在 Lucky 上不成立。请在现有主规则下新建一条**子规则**（共用同一端口与证书）：前端地址填 `fnrelay.your.domain`（纯域名），后端地址填 `http://NAS内网IP:18086`，根路径直转、无需处理前缀；设置里填 `https://fnrelay.your.domain`。中转已带 CORS 头，跨子域名不影响。还需确认：DNS 有该子域名解析（或已有 `*.your.domain` 泛记录）、证书覆盖该子域名、FRP / Cloudflare Tunnel 已放行该子域名。

## 目录结构

```
config/            微应用注册与窗口尺寸
src/
  components/      卡片、主页面、登录页、设置页
  lib/             API 封装、播放器、配置与样式、摘要算法
locales/           中英文文案
public/            应用图标
relay/relay.py              媒体中转（可选部署）
relay/docker-compose.yml    一条命令部署：docker compose up -d
build/             构建与打包脚本
```

## 应用规范与 SDK 使用

本应用只使用 Sun-Panel 微应用 SDK 提供的能力，不直接调用浏览器原生的存储与网络函数：

| 能力 | 使用方式 |
|---|---|
| 配置读写 | `api.dataNode.user`（`getByKeys` / `setByKeys`） |
| 网络请求（含中转健康探测、FN Connect 解析） | `api.network.request` |
| 跨文档缓存（配置变更计数） | `api.localCache.user` |
| 定时器 | `api.timer`（`setTimeout` / `setInterval`） |

不使用 `localStorage`、`fetch`、`XMLHttpRequest`、剪贴板等原生 API。音频播放依赖浏览器 `HTMLAudioElement`，这是播放媒体的必要能力，SDK 未提供替代接口。

## 已知限制

- 令牌由飞牛服务端签发，长期不用会失效；应用会自动重登，若仍提示登录失败，请在设置页「退出登录」后重新登录。
- 曲库很大时首屏按分页加载，搜索依赖服务端接口。
- 歌词取接口返回的逐行时间轴；无歌词的曲目只显示占位提示。

## 许可证

[MIT](LICENSE)

## 致谢

- [Sun-Panel](https://github.com/hslr-s/sun-panel) 及其微应用开发模板
- 飞牛（fnOS）音乐服务提供的接口
