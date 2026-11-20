# NewsSPY

NewsSPY 是新闻编辑台。当前版本使用 React、Express 和 Python，入口与开发说明见 [webapp/README.md](webapp/README.md)，项目现状见 [webapp/docs/STATE.md](webapp/docs/STATE.md)。

## 本地启动

需要 Node.js 22.18 或更高版本。安装依赖后，按提示创建本地管理员，再启动应用：

```sh
npm --prefix webapp install
npm --prefix webapp run setup:crawler
npm --prefix webapp run account -- create-admin <用户名>
npm --prefix webapp run dev
```

访问 `http://127.0.0.1:3000`。新环境首次读取时初始化独立的空新闻库；已有新闻、事件或账号需要通过各自的安全备份恢复。AI 和采集配置参照 [webapp/.env.example](webapp/.env.example)。

## 数据与仓库

代码仓库存放应用、测试、文档和运行所需的静态资源。数据库、采集日志、环境变量、运行目录、旧事件摘要和历史归档留在各自环境，不提交到 Git。资源配置 CSV 是代码仓库中的初始配置；线上管理页修改的资源不会自动回写 Git，发布时须保留线上现有数据和配置。

本地迁移前的 Git 历史仅供本地追溯，可能包含敏感文件；不要向远端推送旧引用或使用 `git push --mirror`。日常维护使用当前 `main` 分支及 `origin`。

检查命令见 [项目开发规则](AGENTS.md)。本地和线上数据相互独立，部署和回滚步骤见 [运维手册](webapp/docs/OPERATIONS.md)。
