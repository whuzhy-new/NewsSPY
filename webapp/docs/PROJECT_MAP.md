# NewsSPY 项目地图

NewsSPY 4.0 用 React 和 Express 提供新闻工作台，Python 负责采集清洗，SQLite 分别保存新闻、事件和账号。线上由 Caddy 提供 HTTPS。3.0 归档与旧事件回退数据留在本地，不纳入代码仓库。

| 页面 | 当前职责 |
| --- | --- |
| `/` | 头条、焦点、即时新闻、五个栏目的焦点和即时。排版去重，保留被选事件的关联报道和独立图源 |
| `/global`、`/china`、`/taiwan`、`/finance`、`/ai` | 全球资讯、中国政治、台湾政治、中国财经、AI 动态。焦点和即时共用阅读组件。台湾和 AI 的话题 Tab 用栏目内固定与动态话题，焦点是同排第一个 Tab |
| `/events`、`/events?view=history`、`/events/:id` | 当前焦点、历史事件和事件详情。事件名称标识主题，进展标题解释最新实质变化。关联报道按原文时间排列，转载折成一条并保留各来源 |
| `/archive` | 全站新闻仓库。单框检索、独立高级搜索、视图切换、当前结果导出和筛选样本分析 |
| `/analytics` | 新闻趋势、覆盖、媒体、热点、相似报道和共现。统计口径只覆盖库内收录。首屏以近 24 小时为默认窗口 |
| `/news/:uid` | 标题、已有摘要、媒体原文、关联事件和百科检索。旧 ID 通过别名兼容 |
| `/open-platform`、`/open-platform/docs`、`/open-platform/grants` | 一次说明 Skill 和 MCP 的连接方式，OAuth 授权后只读查询近七天的新闻及事件，允许检索和筛选 |
| `/account`、`/admin`、`/admin/accounts` | 账号、管理员的采集/调度/资源编辑，以及账号管理。角色与 OAuth 授权单独校验 |

顶部使用统一品牌、可自定义导航和常驻搜索。空输入时，聚焦或悬停可见按当前事件排名每 5 秒轮播的推荐链接；点击搜索按钮或按 Enter 均进入新闻仓库。输入支持空格分词、引号短语和减号排除。高级搜索集中管理栏目、媒体、发布时间与分类状态。已选条件可移除，浏览器地址可复现选项。布局与间距以 `src/tokens.css` 为准。避免同款 Tab 嵌套和重复标签。完整 OPPO Sans 优先本地匹配，必要时在内容显示后下载。

## 数据从哪来

- `../main.py`、`../loaders/`、`../utils/` 是运行中的采集、翻译和分类逻辑。入口是 `server/crawler.py`。历史 Streamlit 和实验分别在 `../archive/streamlit-3.0/`、`../archive/experiments/`，栏目 CSV 不再供 4.0 读写。
- `../newslist/news.sqlite` 统一保存新闻，按规范 URL 或同媒体原始 ID 去重。稳定 UID、别名、栏目关联和分类状态是不同字段。多标签新闻在全站统计只算一次，来源的栏目名称不直接决定标签。
- `../newslist/events.sqlite` 保存事件及其报道、栏目关系和各作用域排名。旧 `../chat_result*.txt` 仅供没有独立事件库版本时回退。
- `../newslist/accounts.sqlite` 保存账号、会话和 OAuth 授权。线上数据和本地预览各自持有独立版本。CSV 资源保留媒体 Logo、翻译修订和提示词等配置。
- `server/crawler-schedule.mjs` 保存自动采集计划，支持固定间隔与北京时间分时段调度。管理员在「采集与服务」中调整日间时段、日间和其余时段间隔。计划在重启后恢复，繁忙时等待已有任务结束再执行一次到期任务，后续继续按固定时间点安排。
- `server/home.mjs`、`server/reading.mjs` 给首页和不同路由生成读模型。`shared/news-search.mjs` 和 `shared/reprints.mjs` 持有跨服务的检索、转载规则。文章详情、原文导出和分析下钻按需取完整记录。
- 首页的头条区和五个栏目并行读取，服务端按同一个快照分配事件，即时和焦点的去重范围在服务端确定。新页面的导航推荐由共用接口独立读取；事件详情其余报道、数读下钻与仓库续页沿用各自接口。旧入口仍可读取兼容快照。
- `src/App.tsx`、`src/context.tsx` 管路由和读取；`src/pages/` 是页面，`src/components/` 是编辑和阅读组件。OAuth、MCP 和公开 API 分别在 `server/open-platform.mjs`、`server/mcp.mjs`、`server/open-data.mjs`。

新增页面从 `App.tsx`、`TopNavigation.tsx` 和 `reading-scope.ts` 核对。改标签、时效或数据格式时同时检查共享分类、SQLite 持久层、页面和开放平台。验收时用合法的本地预览身份走真实入口，至少留一条能重现改动的用例或截图。

## 后续方向

- 开放平台第一期覆盖七天只读新闻、事件和筛选。扩展接口时沿用最小权限和统一的 MCP 连接说明。
- 固定与动态栏目话题已有入口。继续验收栏目特有话题与前端展示，参考 [栏目话题验收](section-topics-acceptance.md)。
- Breaking News 是待办。先明确发布判断、误报更正和入口，再决定是否进入首页。
- 云 Agent 是独立探索方向，另行确定产品范围、授权、沙箱和费用。当前编辑台以稳定阅读体验、可追溯来源与事件库为先。
