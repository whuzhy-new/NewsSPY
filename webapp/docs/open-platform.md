# NewsSPY 开放平台

应用可以代表用户只读查询近七天的新闻与事件。登录后可在「开放平台 → 授权管理」查看或撤销授权。

## 快速接入

在[开放平台首页](/open-platform)点击「复制接入提示词」，发给你正在使用的 Agent。它会尝试安装 Skill、添加 NewsSPY MCP，并从客户端发起登录。在客户端打开的授权页选好权限后确认。若当前 Agent 无法修改客户端设置，请在客户端本机完成它提示的操作。

### 手动配置

1. [下载 NewsSPY Skill](/downloads/newsspy-news.zip)，解压后把 `newsspy-news` 目录放进支持 Agent Skills 的客户端的 Skill 目录。Codex 可使用 `~/.codex/skills/`。
2. 在客户端添加一个名为 `newsspy` 的远程 MCP 服务。传输方式选 Streamable HTTP，地址为 `https://newsspy.octoai.cc/mcp`。
3. 从 MCP 客户端发起登录，在它打开的浏览器页面完成 NewsSPY 授权，然后返回客户端。客户端会接收回调并管理令牌。

使用 Codex CLI 时，可在运行 Codex 的电脑上执行：

```sh
codex mcp add newsspy --url https://newsspy.octoai.cc/mcp --oauth-client-registration dcr
```

客户端提示登录时，在同一台电脑的浏览器完成授权。如果添加时未完成授权，可运行 `codex mcp login newsspy --oauth-client-registration dcr`。连接后可直接询问「查过去三天台湾政治里和九合一选举有关的事件，列出最新进展和原文链接」。

## 授权流程

兼容的 MCP 客户端通过 [受保护资源元数据](/.well-known/oauth-protected-resource/mcp) 发现 OAuth 服务器。NewsSPY 支持公共客户端动态登记、授权码和 S256 PKCE。客户端在授权和令牌请求中使用 MCP 地址作为 `resource`，随后通过 `Authorization: Bearer <access_token>` 请求 MCP。

| 权限 | 可读取的数据 |
| --- | --- |
| `news:read` | 新闻标题、摘要、媒体、发布时间和链接 |
| `events:read` | 事件进展、摘要和关联报道的标题、媒体、时间及链接 |

访问令牌最长有效一小时，刷新时轮换刷新令牌。授权最长有效 30 天，撤销后立即失效。自建客户端可查阅 [OAuth 服务端元数据](/.well-known/oauth-authorization-server)。

## MCP 工具

| 工具 | 功能 | 权限 |
| --- | --- | --- |
| `search_news` | 检索新闻，可按媒体筛选 | `news:read` |
| `get_news` | 按 ID 获取新闻详情 | `news:read` |
| `search_events` | 检索事件及其最新进展 | `events:read` |
| `get_event` | 按 ID 获取事件及关联报道 | `events:read` |

## 数据接口

直接使用 REST 的应用可通过服务端的 `NEWSSPY_OAUTH_CLIENTS` 预先登记客户端及其完整回调地址，按 [OAuth 服务端元数据](/.well-known/oauth-authorization-server) 发起授权。REST 访问令牌使用新闻与事件权限，供以下端点使用。

| 方法及路径 | 权限 | 返回内容 |
| --- | --- | --- |
| `GET /api/v1/news` | `news:read` | 新闻列表 |
| `GET /api/v1/news/:id` | `news:read` | 新闻详情 |
| `GET /api/v1/events` | `events:read` | 事件列表 |
| `GET /api/v1/events/:id` | `events:read` | 事件详情及关联报道 |

## 查询和分页

新闻按发布时间计，事件按最近实质进展时间计。窗口包含恰好七天的数据，时间以 UTC ISO 8601 返回。事件权限可读取近七天关联报道的引用信息。读取报道摘要需要新闻权限。

列表接受 `q`（空格分隔的词全部匹配）、`category`（`global`、`china`、`taiwan`、`finance`、`ai`）、`from`、`to`（含边界的 ISO 8601 时间）、`limit`（1 至 100，默认 30）和 `cursor`。新闻查询另支持 `media`。

结果包含 `items`、`nextCursor` 和 `asOf`。列表按时间倒序，同一时间按 ID 排序。保持查询条件，将 `nextCursor` 传给下一次查询的 `cursor`，直到为空。游标有效期 15 分钟。

HTTP 请求缺少有效令牌时返回 `401`。权限不足时，REST 返回 `403`，MCP 工具返回 `insufficient_scope`。详情超出七天窗口或不存在时返回 `not_found`，REST 对应 `404`。
