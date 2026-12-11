# 🐳 Docker 部署指南

[← 返回 README](./README.zh-CN.md)

用 Docker 运行本项目的「方式 A 绿色便携网关」：**不用装 Node、不污染系统，一条命令启动，重启 / 升级后 API Key 与 Google 登录都会保留。**

容器内部仍然调用本仓库自己的 `setup.mjs` 来生成配置，并锁定同一个已验证版本的 OpenClaw。插件行为与 `setup.sh` 方式**完全一致**，只针对容器环境做了必要调整：

| 调整 | 原因 |
| :--- | :--- |
| 网关 `bind: lan` | 只监听容器内回环时，宿主机通过端口映射访问不到 |
| 代理里的 `127.0.0.1` 自动改写为 `host.docker.internal` | 容器里的 `127.0.0.1` 指的是容器自己 |
| Google 登录回调中继（`8788 → 8787`） | 浏览器和 Docker 在同一台电脑时，授权后自动完成登录，无需粘贴地址 |

---

## 三步上手

> 前置：已安装 [Docker Desktop](https://www.docker.com/products/docker-desktop/)（Windows / macOS），或 Docker Engine + Compose v2（Linux）。

### 第 1 步：启动网关

```bash
git clone https://github.com/jiahao2333/openclaw-st-ultra-pure.git
cd openclaw-st-ultra-pure
docker compose up -d
```

首次运行会在本地构建镜像（约 1–3 分钟）。**国内网络**建议先执行：

```bash
cp .env.example .env
# 编辑 .env：NPM_REGISTRY=https://registry.npmmirror.com
```

### 第 2 步：登录 Google AI Ultra（只需一次）

```bash
docker exec -it openclaw-st st login
```

1. 打开终端里打印的 Google 链接，登录订阅了 **Google AI Ultra** 的账号；授权页**务必勾选** “Use your Google Account to access generative AI capabilities”。
2. **浏览器和 Docker 在同一台电脑上**：授权后自动完成登录，终端显示 `Google AI Ultra plan connected (<邮箱>)`。
3. **浏览器在另一台电脑上**（比如 Docker 跑在 NAS / 服务器上）：浏览器会跳到一个打不开的 `http://127.0.0.1:8787/...` 页面，这是正常的。把**地址栏里的完整地址**复制下来，粘贴回终端回车。终端会显示 `[st] 已收到授权地址…`，几秒后登录完成。授权链接 10 分钟内有效，过期了重新运行 `st login` 即可。

> ⚠️ 建议只绑定**一个**自用账号，不要多号轮换，以免触发 Google 风控。登录凭据绑定在本机的设备密钥上，**不能**把数据卷拷到别的机器使用。

### 第 3 步：在酒馆中连接

```bash
docker exec openclaw-st st info
```

会打印出 Base URL 和 API Key。在 SillyTavern 顶部的 **插头图标（API 连接）** 中填写：

| 项目 | 值 |
| :--- | :--- |
| API 类型 | `Chat Completion` |
| 聊天补全源 | `Custom (OpenAI-compatible)` |
| 自定义端点 | `http://127.0.0.1:18789/v1`（酒馆跑在宿主机上） |
| API 密钥 | `st-oc-...`（`st info` 输出的那串） |

点击 **Connect**，然后在模型下拉框里选择 `openclaw/st-gemini-4-carbon-medium` 等档位（完整列表见 [README](./README.zh-CN.md#酒馆下拉菜单预置模型与思考档位速查表)）。

---

## 一键连同酒馆一起部署（可选）

还没装 SillyTavern？用一条命令同时启动网关和酒馆：

```bash
docker compose --profile sillytavern up -d
```

- 打开酒馆：<http://127.0.0.1:8000>
- 自定义端点填：`http://openclaw-st:18789/v1`（容器之间用服务名互相访问）
- 酒馆的配置、角色卡、聊天记录都保存在仓库下的 `./sillytavern/` 目录，方便直接放入角色卡和备份。

---

## 常用命令

| 操作 | 命令 |
| :--- | :--- |
| 启动 / 停止 | `docker compose up -d` / `docker compose down` |
| 查看日志 | `docker compose logs -f openclaw-st` |
| 登录 Google | `docker exec -it openclaw-st st login` |
| 查看账号与额度状态 | `docker exec openclaw-st st status` |
| 显示连接信息 / 只显示 Key | `docker exec openclaw-st st info` / `st key` |
| 测试到 Google 的网络 | `docker exec openclaw-st st check` |
| 调用 OpenClaw 原生命令 | `docker exec -it openclaw-st st openclaw doctor` |
| 升级 | `git pull && docker compose up -d --build` |

---

## 配置项（`.env`）

所有配置项都是可选的，不建立 `.env` 也能直接用。完整说明见 [`.env.example`](./.env.example)。

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `ST_PROXY` | `auto` | `auto` 会自动探测宿主机上常见的代理端口（7890 / 7897 / 10809 / 10808 / 2080…）；`none` 表示直连；也可以填 `http://127.0.0.1:7890`（会自动改写为宿主机地址） |
| `NPM_REGISTRY` | npmjs | 构建镜像时使用的 npm 源；国内建议填 `https://registry.npmmirror.com` |
| `ST_PORT` | `18789` | 网关在宿主机上的端口 |
| `ST_BIND` | `127.0.0.1` | 网关和酒馆端口绑定在宿主机的哪个地址；只有局域网里其他设备需要访问时才改成 `0.0.0.0` |
| `ST_API_KEY` | 随机生成 | 手动固定 API Key（否则首次启动时随机生成，并永久保存在数据卷里） |
| `ST_OAUTH_PORT` | `8787` | 登录回调在宿主机上的端口；如果 8787 已被占用可以改，但改了之后只能用粘贴地址的方式登录 |
| `ST_FIRST_TURN_PLACEHOLDER` 等 | — | 插件选项，见 `.env.example` |
| `ST_MANAGE_CONFIG` | `true` | 设为 `false` 后，启动时不再重写 `openclaw.json`（适合手动修改过配置的高级用户） |

修改 `.env` 后执行 `docker compose up -d` 即可生效。

### 关于代理（国内用户必读）

- 必须是 **HTTP 或混合（mixed）端口**。OpenClaw 不支持 `socks5://`；v2rayN 请填它的 HTTP 端口（例如 10809）。
- **Docker Desktop（Windows / macOS）**：通常直接可用。
- **Linux Docker Engine**：需要在代理软件里开启「**允许局域网连接（Allow LAN）**」，否则容器连不上宿主机上的代理。
- 启动日志里会打印 `Google 连通性正常` 或具体的失败原因；也可以随时运行 `docker exec openclaw-st st check` 来检查。

---

## 在服务器 / NAS 上部署

1. 酒馆和网关放在同一台机器上：推荐用 `--profile sillytavern`，网关不需要对外暴露。
2. 酒馆在别的设备上：在 `.env` 里设置 `ST_BIND=0.0.0.0`，酒馆端点填 `http://<服务器IP>:18789/v1`。请保管好 API Key，**切勿暴露到公网**，也不要和别人共享同一个账号的额度。
3. 登录时有两种方式：
   - 粘贴地址（见上文第 2 步第 3 点）；或者
   - 先在自己电脑上执行 `ssh -L 8787:127.0.0.1:8787 user@服务器`，再打开登录链接，授权后会自动完成。

---

## 数据、备份与卸载

所有状态（`openclaw.json`、API Key、Google 登录凭据）都保存在名为 `openclaw-st_st-state` 的 Docker 数据卷里。

```bash
# 备份（只能在同一台机器上恢复：登录凭据绑定了本机的设备密钥）
docker run --rm -v openclaw-st_st-state:/state -v "$PWD":/backup busybox tar czf /backup/st-state.tgz -C /state .

# 恢复：先停止服务，再把备份解压回数据卷
docker compose down
docker run --rm -v openclaw-st_st-state:/state -v "$PWD":/backup busybox sh -c "rm -rf /state/* && tar xzf /backup/st-state.tgz -C /state"
docker compose up -d

# 彻底卸载（连同 API Key 和登录凭据一起删除）
docker compose down -v
```

---

## 常见问题

<details>
<summary><b>酒馆报 401 / Unauthorized</b></summary>

API Key 填错了。执行 `docker exec openclaw-st st key` 查看正确的 Key。
</details>

<details>
<summary><b>报错 <code>No API key found for provider "google"</code></b></summary>

还没有登录 Google，执行 `docker exec -it openclaw-st st login`。
</details>

<details>
<summary><b>日志提示「无法连接 Google」</b></summary>

代理没有配置好。在 `.env` 里显式设置 `ST_PROXY=http://127.0.0.1:<你的HTTP端口>`，然后执行 `docker compose up -d`。Linux 用户还需要在代理软件里开启 Allow LAN。
</details>

<details>
<summary><b>登录时报 <code>The connection to the provider failed</code>，日志里有 <code>blocked URL fetch ... special-use IP address</code></b></summary>

部分路由器（OpenWrt / OpenClash / AdGuard Home 等）在没有 IPv6 解析结果时，会返回 `::` 来代替，OpenClaw 的安全检查看到 `::` 就会拦下整个请求。镜像内置的 DNS 修正会自动过滤掉这类地址（`ST_DNS_FIX`，默认开启），请确认已拉取最新镜像。可以这样自检：

```bash
docker exec openclaw-st node -e "require('dns').lookup('oauth2.googleapis.com',{all:true},(e,a)=>console.log(e||a))"
```

如果解析出的是 `198.18.x.x`，说明代理开着 fake-IP 模式，请改用 `ST_PROXY` 显式填写代理端口。
</details>

<details>
<summary><b><code>docker compose up</code> 报 8787 端口被占用</b></summary>

在 `.env` 里设置 `ST_OAUTH_PORT=18787`（任意一个空闲端口），之后登录时使用粘贴地址的方式。
</details>

<details>
<summary><b>想用 OpenClaw 的最新版</b></summary>

在 `.env` 中设置 `OPENCLAW_SPEC=openclaw@latest`，然后执行 `docker compose up -d --build`。不设置时默认使用本项目验证过的版本，更稳定。
</details>

<details>
<summary><b>内存占用</b></summary>

网关会启动若干个工作线程，常驻内存约 0.8–1 GB。建议给 Docker 至少分配 2 GB 内存。
</details>

---

## 预构建镜像（可选）

本仓库附带 GitHub Actions 工作流 [`.github/workflows/docker-publish.yml`](./.github/workflows/docker-publish.yml)，会自动构建 `linux/amd64` + `linux/arm64` 双架构镜像，并推送到 `ghcr.io/<owner>/openclaw-st-ultra-pure`。

使用预构建镜像可以跳过本地构建。在 `.env` 中设置：

```bash
ST_IMAGE=ghcr.io/jiahao2333/openclaw-st-ultra-pure:latest
```

然后执行 `docker compose pull && docker compose up -d`。

> 镜像标签规则：默认分支（main）→ `:latest`；其他分支 → 分支名（例如 `docker` 分支 → `:docker`）；`v*` 标签 → 对应版本号；每次提交另有 `:sha-xxxxxxx`。
>
> 注意：首次发布后，需要在 GitHub 的 **Packages → Package settings** 里把该镜像设为 Public，否则别人拉取不到。
