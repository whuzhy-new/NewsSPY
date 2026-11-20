# NewsSPY Web App

将项目原有 Streamlit 界面迁移为 React + TypeScript Web App，使用 Express 读取统一 SQLite 新闻池，资源配置继续使用 CSV。开发及生产服务默认只监听本机 `127.0.0.1`。

现版采集仍使用仓库根目录的 `main.py`、`loaders/` 和 `utils/`。旧 Streamlit 页面与实验可在已有环境的 `archive/` 下查阅，历史总结可使用本地 `chat_result*.txt` 回退；这些归档与数据不纳入代码仓库。

## 启动

需要 Node.js 22.18+（测试使用 Node.js 25）。

```sh
cd webapp
npm install
npm run dev
```

访问 http://127.0.0.1:3000 。开发模式同时启动前端 3000 和 API 8000，Ctrl+C 会停止两个服务。

生产运行：

```sh
npm run build
npm start
```

生产模式由一个 Express 服务在 3000 端口同时提供页面、API、本地字体和资源。保留 `webapp` 与项目原数据目录的相对位置。

## 账号与登录

在 `webapp` 目录创建首位管理员。终端会提示输入并确认密码，密码输入时不回显。

```sh
npm run account -- create-admin <用户名>
```

刷新网页后登录。管理员可在「用户管理」创建和停用账号。读者可浏览、搜索、分析和导出新闻。数据编辑、采集和 AI 生成由管理员操作。「我的账号」支持修改密码和退出。修改密码或停用账号会撤销该账号的所有会话。

忘记密码时，可在服务器终端运行 `npm run account -- reset-password <用户名>`。迁移和备份时请包含 `newslist/accounts.sqlite`，并保护该文件的访问权限。若通过环境变量指定 `NEWSSPY_DATA_ROOT`，启动服务与运行账号命令时应使用同一个值。

HTTPS 部署时，在 `webapp/.env` 配置 `NEWSSPY_PUBLIC_ORIGIN=https://news.example.com`，替换为实际站点地址。反向代理应将该地址的请求转发到本机的应用端口。配置后浏览器只通过 HTTPS 发送登录 Cookie。

## 项目与运维

- [项目地图](docs/PROJECT_MAP.md)记录当前页面、路由与数据流。
- [现状](docs/STATE.md)记录线上版本、已知问题与验收。
- [采集与编辑规则](docs/SOURCES.md)记录当前来源入口、事件规则和验证方式。
- [运维手册](docs/OPERATIONS.md)与 [腾讯云运维 Skill](skills/newsspy-cloud-ops/SKILL.md)提供发布、诊断和回滚入口。

## 设计 token 与图标

集中定义在 `src/tokens.css`，组件样式在 `src/styles.css`。

| Token | 值 | 原设计来源 |
| --- | --- | --- |
| `--color-brand` | `#E54A42` | [旧版页面工具](../archive/streamlit-3.0/utils/page_utils.py)的头图、时钟与链接按钮 |
| `--color-background` / `--color-surface` | `#fff` / `#f9f9f9` | 原页面背景与新闻卡片 |
| 正文、辅助与弱化文字 | `#222` / `#555` / `#777` | 延续原文字层级，提高辅助文字在白底上的可读性 |
| `--radius-card` | `15px` | 原头图、网格、瀑布流卡片 |
| `--radius-md` / `--radius-pill` | `10px` / `20px` | 原 Logo 背板和链接按钮 |
| 间距尺度 | `5 / 10 / 15 / 20 / 30 / 40px` | 原 CSS 内边距、卡片行列间距与页脚 |
| 字体 | 完整 OPPOSans | 浏览器优先匹配本地，内容先用系统字体显示，缺失时加载 `public/fonts` 下保留完整字形的 WOFF2。安装 Python 的 fonttools、brotli 后，用 `python scripts/build-fonts.py` 更新 |
| 字号层级 | 页面 `34px`、分区 `22px`、卡片 `18px`、摘要 `14px`、时间 `12px` | 在原字体与视觉风格上整理阅读层级；手机页面标题 `28px` |
| 行高 | 标题 `1.35–1.6`、摘要 `1.85`、详情正文 `1.95` | 分离标题、扫读与长文阅读节奏；详情正文桌面 `17px`、手机 `16px` |
| 动效 | `0.3s ease` | 原卡片 hover 与摘要过渡；支持减少动态效果偏好 |

功能图标使用 `lucide-react`，通过命名 SVG 组件导入。[Lucide 官方用法](https://lucide.dev/guide/react/)。旧 AI 标题中的 emoji 和国旗在读取时去掉，不改写原文件；Logo 使用原媒体资源。桌面和移动端共用顶部导航，支持自定义排序。

栏目品牌字标使用 `public/brands` 的原有 SVG：红黑 N 标识、`#262626` NewsSPY 字标，以及 `#E54A42` 的圆角胶囊栏目名。原有字形轮廓与 Montserrat Medium 一致，图标高约504、主字标高286、胶囊高368、栏目大写字母高173，主字标与胶囊间隔79（均为SVG坐标单位）。新增 `ai.svg` 完整复用原图形与 NewsSPY 路径，只补充同字体的 AI 轮廓，并按原有128左右的侧边距调整胶囊宽度，圆角曲线保持不变。所有文字均已转路径，运行时无需安装字体；资源表也新增“AI 动态”。如需重新生成，使用 `python3 webapp/scripts/create-ai-brand.py --font /path/to/Montserrat-Medium.otf`，仅生成工具依赖 fontTools。

页面通过标题、分组与留白表达结构，移除英文副标签、重复日期、栏目内重复徽标和宣传性说明。保留筛选语义、历史总结与服务配置等必要信息。

## 数据与文件

- `../newslist/news.sqlite` 是新闻唯一持久数据源：`news` 存正文与原始来源 ID，`news_categories` 存多栏目关联，`news_aliases` 保留去重后的来源身份、旧详情链接和历史总结关联。
- 首次读取会初始化空的 SQLite 新闻库。恢复已有报道时使用 `news.sqlite` 的一致性备份。
- 入库按规范化 URL 或同一媒体原始 ID 去重。以往迁入的无效记录仍保存在 `invalid_news`，可供审计。
- 新闻有固定 `uid` 和 `categories` 数组。一条新闻可以出现在多个栏目，仓库、搜索和分析按唯一新闻计数；导出包含统一 ID、栏目和分类状态。旧详情地址和历史总结 ID 自动映射到统一 ID。
- 管理页编辑“统一新闻池”，可用栏目按钮手动多选；人工修改优先于正在执行的 AI 分类。改正文后会重新进入待分类。版本冲突返回 409，数据库事务确保失败不部分覆盖。
- 译名修订、Logo、SVG、AI 提示词继续读取 `../resources`。
- 保存资源前在 `.runtime/backups` 自动备份；恢复前再备份当前版本。保存使用临时文件原子替换，并验证读入版本，避免覆盖其他更新。
- `../newslist/events.sqlite` 保存独立事件、关联新闻 ID、全站排序和各栏目排序。首次生成前，各栏目仍可读取原有总结文件。
- 中文分析使用 Node 内建 `Intl.Segmenter` 和原中英文停用词表，分词边界与原 `jieba` 可能略有差异。趋势、主题、媒体、相似报道和网络遵循同一筛选时段，分词使用标题与摘要前 600 字。
- 外部新闻配图失效时显示媒体占位图；Logo 失效时显示媒体名称。

## AI 和采集配置

将 `.env.example` 复制为 `.env`，填写需要的服务配置。已有新闻和历史总结不依赖 AI 密钥。

```dotenv
DEEPSEEK_API_KEY=你的密钥
DEEPSEEK_MODEL=deepseek-flash
```

事件生成审阅最近 8 小时内所有尚未绑定、当前内容未审阅的新闻。输入体积达到请求预算时在同一轮内分段，后续请求可引用本轮已识别的事件。全部审阅后统一排序、保存。旧事件目录取近七天有实质进展的最多 200 条，优先保留焦点，只发送 ID、名称、进展标题和短摘要。同一事件续报追加新闻和栏目关联。确认有实质进展后，用支撑报道的发布时间刷新焦点时钟。排序每轮最多比较 250 个事件，全站最多展示 200 个焦点，48 小时无实质进展则转入历史。窗口内待排序的事件可按进展时间补入焦点。焦点和历史随滚动每次追加 20 条。

采集后和手动生成时，DeepSeek 在排序前复核近 72 小时有实质进展的最多 400 条事件，优先纳入本轮更新的事件，其余按进展时间从近到远补足。确认重复后选一个主事件，报道 ID 和栏目取并集，采用最新实质进展。重复记录标为 `archived`，原详情可跳到主事件。查重后用关联报道校对过长、相同或近似的事件名称和进展标题。即使没有待审新闻也会复核近期目录。仅修订标题时保留原进展时间和排序。归并、校对、排序与写入在同一轮完成，模型结果校验失败时保留上次保存的版本。

`POST /api/events/generate` 支持 SSE，生成时逐步显示思考和事件卡片，排序完成后切换为已保存的顺序。取消、断流或无效排序保留上次完整结果。默认使用 `deepseek-flash` 和 Low 思考。

台湾政治和 AI 动态的「最新资讯」提供固定和动态话题。固定入口由服务端配置，DeepSeek 将报道归入固定话题，并根据近七天的报道和事件发现动态话题。采集完成后更新，管理员也可在「采集与服务」手动更新。动态目录每六小时最多重新生成一次，已审阅的同版报道复用上次结果。话题保存在 `newslist/section-topics-*.json`，迁移时可随新闻库备份。

通过 OAuth 向 Agent 提供近七天的新闻和事件，参见[开放平台接入文档](docs/open-platform.md)。

采集环境：

```sh
npm run setup:crawler
```

该命令建立 `webapp/.venv` 并安装轻量采集依赖，有 `uv` 时优先使用。服务自动选择该虚拟环境，也可通过 `CRAWLER_PYTHON` 指定其他解释器。新闻翻译统一使用 DeepSeek，复用 `DEEPSEEK_API_KEY` 和 `DEEPSEEK_MODEL`，可通过 `DEEPSEEK_TRANSLATION_MODEL` 单独指定翻译模型，无需腾讯云 SDK 或凭据。新闻翻译继续关闭思考模式。

管理员可在「数据管理 → 采集与服务」开启定时采集，默认间隔 60 分钟，支持 1 至 1440 分钟。定时任务由服务端执行，采集或事件生成进行中会顺延；设置和下次运行时间保存在 `webapp/.runtime/crawler-schedule.json`。关闭时仍可手动采集。配置本机采集代理后，每轮开始时会验证出口已切换，无法切换时跳过本轮。

采集器不发送飞书 Webhook 通知。先采集、去重，再按每批最多 8 条、最多 3 批并行翻译，成功结果缓存在 `.runtime/translation-cache.sqlite`；修改翻译替换词典后，缓存结果仍会应用新词典。翻译失败会明确记录，新闻保留原文，并在下一次采集时补译。写入新闻前自动备份，再写入统一池，并批量调用 DeepSeek 做多标签分类。新新闻先以 pending 状态持久保留，分类成功后在同一事务内替换栏目关联；失败不丢新闻，下次采集或“重试分类”会继续处理。历史迁移过渡期保留旧栏目到分类成功；新新闻不按来源推断栏目。管理页与采集共用短写入锁；AI 回写检查 revision，避免覆盖处理期间的人工编辑。每次采集或重试前用 SQLite backup API 生成 `.runtime/pool-backups` 一致性备份。

统一池活跃来源以 `../main.py` 中的 `SOURCES` 为准，扩展来源见对应 loader 和只读探测结果。公开 RSS、官网 SSR、官方 API 和新闻 sitemap 替代失效接口、签名及过期令牌，统一验证 TLS 证书，连接/读取超时分别为 8/20 秒。Reuters 国际、科技、商业、市场、法律均使用 Google News 栏目公开索引，验证 Reuters 署名与来源域名，保留标题、发布时间和索引入口。AP 原站当前返回 403，使用逐条校验媒体署名及媒体域名的 Google News 公开索引：仅采集标题、真实发布时间和跳转链接，不补造摘要或图片。CNN 的公开摘要不可用时保留已验证的标题并打印提示。

来源验证不调用翻译、不写新闻或采集日志，仅输出健康报告：

```sh
.venv/bin/python server/crawler.py --probe
```

报告保存在 `.runtime/crawler-health.json`；实际采集结果记录在 `.runtime/crawler-last-run.json`。任意来源或翻译失败都会返回非零退出码，区分“无新增”与“采集失败”。完整流水线可用 `--limit 1` 每个来源最多追加一条验证。

## AI 动态来源接入

常规采集直接从 [AI News Digest](https://github.com/whuzhy-new/ai-news-digest/tree/cd1a7a4e29ab4b1f1c71b2626f5499a85c78cfb9/sources) 的 14 个非 X 来源采集。适配器 `../loaders/ai_digest.py` 通过这些入口读取标题、公开摘要、发布时间、配图和链接。

| 入口 | 来源 |
|---|---|
| RSS 或 Atom | GitHub Trending、The Verge、南华早报科技、MIT Technology Review、Reuters 科技（Google News） |
| JSON API | Hacker News、TechCrunch、量子位、钛媒体、36氪、爱范儿、华尔街见闻 AI |
| HTML | WIRED AI 栏目与文章头部公开元数据、品玩列表接口中的新闻卡片 |

每源最多收录近 7 天的 20 条新记录，GitHub Trending 使用榜单 RSS 的发布时间。Reuters 科技使用公开索引的标题、发布时间和索引入口。每个来源的结果独立记入采集进度和日志。

新稿进入统一新闻池，沿用原文链接和来源 ID 去重、DeepSeek 批量翻译和多标签分类。已有 GitHub CSV 导入记录留在库中。可以在「数据管理 → 采集与服务」执行统一采集，也可以在项目根目录验证指定来源：

```sh
webapp/.venv/bin/python webapp/server/crawler.py --probe --sources scmp_news reuters_news kr36_news
```

## 验证

```sh
npm test
npm run build
cd ..
webapp/.venv/bin/python -m unittest discover -s tests -v
```

测试在临时数据目录验证筛选、时间边界、CSV 编码、中文分析、排序、资源权限、自动备份、恢复与版本冲突，以及中文流分包、增量先于保存、断流、取消与生成锁释放，不修改项目新闻数据，也不调用外部 AI 或新闻采集。

浏览器检查覆盖桌面与 390px 手机布局、菜单导航、关键词/媒体/日期组合筛选、真实 CSV 下载、历史 AI 关联报道、交互图表、后台表单及取消编辑。测试截图与下载文件仅保存到忽略的 `.runtime`。

## 总结范围、新闻价值与事件图标

四个栏目的提示词采用统一的范围、排序、聚类、证据与写作规范，保留各自的选题重点，在后台“AI 提示词”中可编辑。生成请求的 `scope` 自动注明栏目、实际输入篇数、150篇上限、北京时间生成时刻、报道时间起止、媒体与篇数；`news` 只包含本次候选报道。它不等同于页面筛选结果，也不代表全网或“今日全部新闻”。发布时间与事件发生时间分别处理，不宣称读过未提供的全文。

先聚类，再按实际影响范围、后果重要性、实质新进展与相关性比较新闻价值，价值接近时再比较证据和时效；报道数、冲突热度和媒体名气不直接决定排序。重要单篇允许入选，最多15个事件且没有数量下限；空事件数组视为没有符合条件的事件，非法结构或完全无关ID仍视为失败。各栏目的数字口径、计划/事实、社交观点与不确定性均需保留。

事件新增 `lucide` 字段，值来自 `shared/event-icons.mjs` 的白名单。模型先输出图标名，再输出标题、摘要与新闻ID；前端使用静态导入的 `lucide-react` 组件渲染，流式阶段也支持。缺失、无效或旧总结中的图标名回退为 `Newspaper`，不执行模型生成的SVG或代码。历史文件在读取时兼容，不为增加图标而批量改写。


## 统一采集与栏目分类

流程为「全部来源 → 统一去重 → 翻译 → 待分类新闻池 → DeepSeek 多标签分类 → 栏目查询」。分类不接收媒体名称和旧栏目，只接收标题、摘要及批内短 ID，服务端严格校验条数、ID、栏目白名单与完整结束状态；只在整批校验成功后更新关联。`global` 有明确国际公共事务范围，不是所有新闻的兜底。允许空栏目数组，新闻仍留在仓库。

分类默认每批32条、最多3个并发请求，沿用服务端 DeepSeek 配置，思考保持关闭。可以用 `DEEPSEEK_CLASSIFICATION_MODEL` 单独指定分类模型。已有待分类新闻可直接重试分类。

```sh
# 项目根目录：初始化或升级 SQLite 新闻库，不联网
webapp/.venv/bin/python webapp/server/crawler.py --init-db
# 只重试待分类新闻
webapp/.venv/bin/python webapp/server/crawler.py --classify
# 先验证最近150条
webapp/.venv/bin/python webapp/server/crawler.py --classify --classification-limit 150
# 按来源做小批量流水线验证，来源不决定栏目
webapp/.venv/bin/python webapp/server/crawler.py --sources cls_telegraph kr36_news --limit 1
```

新闻池不再接受按栏目抓取。`POST /api/crawler/run` 使用 `{"action":"collect"}` 或 `{"action":"classify"}`，统一任务状态从 `/api/crawler/status` 读取。WebApp 采集完成后自动分类并更新统一事件库。事件生成只读取最近 8 小时内尚未绑定事件的新闻，有更新时再执行全站和各栏目排序。重试分类成功后也会更新事件库。

正在写入的 SQLite 数据库使用 Python `utils.news_pool.backup_database()` 或采集前自动备份生成一致性备份。
