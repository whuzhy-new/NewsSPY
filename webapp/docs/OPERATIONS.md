# 运行、发布和故障手册

本地开发在仓库根执行 `npm --prefix webapp run dev`。前端 3000，API 8000。生产预览构建后运行 `npm --prefix webapp start`，两者共用 3000。已有 3000 预览时可给独立验收实例选空闲端口。云端在腾讯云 Lighthouse 新加坡地域，Caddy 代理到本机 3000，`newsspy.service` 运行 `/opt/newsspy/webapp/server/index.mjs`。云端和本地的 SQLite、环境变量和服务进程是独立的。

## 腾讯云路径

已验证的部署通道是 Tencent CLI 自动化助手 TAT。优先使用已配置的 `newsspy` profile，将其凭据留在本地配置目录。运维入口和示例在 [newsspy-cloud-ops](../skills/newsspy-cloud-ops/SKILL.md)。目标实例从控制台或已核实的项目上下文确认，生产服务用 `sudo -n` 访问。不要为部署开放额外的 SSH 端口，也不要把 CLI 密钥写进脚本参数或记录。TAT 远程命令本身有留痕。

先提交小型只读命令，在同一个 invocation 上查询状态。该检查的期望输出是 `active` 与 `/api/health` 的 HTTP 200。连接超时先查看 task 状态，同一个命令正在运行时不要重复提交。

```sh
cat > /tmp/newsspy-inspect.sh <<'SH'
set -e
systemctl is-active newsspy caddy
curl -fsS http://127.0.0.1:3000/api/health
SH

python3 webapp/skills/newsspy-cloud-ops/scripts/tat.py \
  --profile newsspy --region ap-singapore run --instance "$NEWSSPY_INSTANCE" /tmp/newsspy-inspect.sh
# 用上一步返回的 InvocationId。
python3 webapp/skills/newsspy-cloud-ops/scripts/tat.py \
  --profile newsspy --region ap-singapore status "$NEWSSPY_INVOCATION"
```

## 发布顺序

1. 确定改动和线上版本，明确前后端是否要一起发布。先将待发布代码提交并推送到 GitHub 的目标分支，确认远端包含该提交；推送或核验失败时停止发布。不要将本地数据库、环境变量或运行记录提交到仓库。
2. 从已推送的提交生成或逐项核对部署包，确保源码与该提交一致；通过构建、受影响测试和浏览器验收。检查 bundle 的完整依赖图，记录提交 SHA、变更文件、入口 JS、旧版回滚点及发布包 SHA-256。打包确定的 `dist` 文件和改动的 `server`、`shared` 文件。大包可以使用独立传输目录和小块 TAT 上传，或已授权的文件传输通道。重组后验证整包和各文件。发布包只列要发布的文件。
3. 在云端独立目录解包并验证。将会被替换的 HTML、服务模块、共享模块备份到 `webapp/.runtime/release-backups/<release>`。确认没在运行写库的采集或事件生成，再执行需要重启的发布。数据库、账号和 `.env` 继续留在原来的服务数据目录。
4. 先原样发布以内容哈希命名的所有依赖，再发布 HTML。保留旧版哈希文件给已打开的标签页。不可单独改 CSS 文件名后只改 HTML，Vite 还会在 JS 中引用延迟加载的 CSS。字体需要跨环境映射时，在构建或打包时完整校验引用图和对应文件。服务模块发布后，确认 systemd 启动，并在有限时限内轮询 loopback 健康端点；systemd 显示 active 不代表 Node 已开始监听。健康检查通过后再切换公开入口，回滚后也按相同步骤等待就绪。
5. 检查 HTTPS 的入口及其完整依赖，带有效会话验证首页、事件详情、栏目和仓库。用直达、刷新和站内跳转复核已发生的故障。保存截图、测试结果及发布哈希到 `STATE.md`，并记录备份位置。

```sh
npm --prefix webapp test
npm --prefix webapp run build
python3 webapp/scripts/verify-web-assets.py webapp/dist
python3 webapp/scripts/verify-web-assets.py https://newsspy.octoai.cc
```

新服务启动失败、页面持续出错或资源校验失败时，用本轮备份恢复入口和变动后的服务模块，必要时撤销本轮新增后端模块，重启并重复健康及登录后验收。先恢复可读版本，再定位故障文件。数据恢复是单独事项，应使用对应数据库的一致性备份。

构建为较大的带哈希 JS/CSS 生成同名 `.br` 文件。发布时把压缩件和原件一起校验，随静态资源先于 HTML 发布。支持 Brotli 的浏览器使用 `.br` 内容，请求 URL 保持原名，响应按 `Accept-Encoding` 区分缓存；缺压缩件时沿用原静态路由和 Caddy 的压缩协商。撤回这次服务改动时，恢复备份的 `server/index.mjs` 和 `dist/index.html`，重启后核对旧入口、延迟依赖和授权页面。保留现存哈希文件可兼容已打开的页面。

## 快速判定

| 症状 | 证据和处置 |
| --- | --- |
| 出现应用内「页面暂时无法显示」 | 看浏览器 Console 和 Network。若延迟加载的 JS 或 CSS 缺失，对照入口 bundle 的逐层引用补齐同字节资源，保留原哈希。HTML 使用 `no-cache`，资源使用不可变缓存，延迟资源加载失败可自动重试一次 |
| 页面显示代理错误或连接失败 | 查 `systemctl status newsspy caddy`、`journalctl -u newsspy -u caddy` 和 loopback `/api/health`。分清代理、服务启动、主机网络和前端错误 |
| 首页、仓库或分析变慢 | 分开量 HTML TTFB、登录/读模型接口耗时、响应字节、真实可用内容时间。普通列表用读模型，原文导出按需取完整记录。分析的完整统计与下钻另测 |
| 采集慢或报错 | 先看单源输出和错误状态。用 `--probe --sources <key>` 只读验证，避免把验证码、失效授权或代理 TLS 误判成「无新增」 |
| 事件生成/排序失败 | 查采集阶段与 SSE 日志，找出失败范围。保留旧数据，在授权范围内决定重试失败组或手动生成。无需为了查错重新抓取 |
| SQLite 写冲突 | 检查 SQLite 状态、备份、当前写任务和 revision。409 先重新读版本，比对差异后再决定操作 |

性能基线见 [2026-11-16 线上测量](PERFORMANCE_2026-11-16.md)。Tencent TAT 的 [官方运维文档](https://cloud.tencent.com/document/product/1340) 记录命令和 API 参数。

分析预计算结果位于 `webapp/.runtime/analytics/`。先检查 `24h.json` 和 `all.json` 的修改时间、权限与服务日志，再用普通读者对比会话内默认统计与独立分析接口。新闻或算法版本改变、窗口到期时会重新计算。缓存可重建，备份和恢复范围仍以新闻、事件和账号数据库为准。

## HTTPS 传输

Caddy 由官方稳定包更新，`/etc/caddy/Caddyfile` 配置 HTTP/1.1、HTTP/2、HTTP/3 并关闭 QUIC 0-RTT。公网 HTTP/3 使用 IPv4 UDP 443，轻量云规则名为 `NewsSPY HTTPS HTTP/3`。代理升级前先用同一 Caddyfile 校验新版，再用本机独立端口验证 TLS、反向代理、会话隔离和 Brotli。公网验证用支持 UDP 的独立网络，HTTP/2 和 HTTP/3 分别测试。

临时撤回 HTTP/3 时，先读取最新防火墙版本，使用 `DeleteFirewallRules` 只删除 `NewsSPY HTTPS HTTP/3` 对应的 UDP 443 规则。若需要回退 Caddy 包和配置，使用 `/opt/newsspy/webapp/.runtime/release-backups/20261117-quic` 中的 `Caddyfile` 和 `old-caddy.deb`。重新启动代理后验证 TCP 443、匿名与授权阅读、资源和 health 接口。 [Caddy 官方包安装](https://caddyserver.com/docs/install#debian-ubuntu-raspbian) · [腾讯云防火墙删除接口](https://cloud.tencent.com/document/api/1207/48253)
