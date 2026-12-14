# 来源、复用与发布边界

本版本从本地已验证的流程整理，不复制客户数据或整个原Skill运行时。

| 旧脚本 | 新模块 | 保留与改造 |
|---|---|---|
| start-chrome-visible.ps1 | scripts/start-chrome.ps1 | 独立profile、可见登录、复用9222；去除用户目录 |
| resolve-brand-shops / resolve-categories | lib/session、lib/actions discover | 完整分页、店铺来源、类目父链；不固定品牌和女装根 |
| build-shop-category-purchase / build-shirt-purchase | lib/actions create | 去重、预估、sending落盘、创建回读、最终列表；移除固定两标签/L5/90天限制及历史模板依赖 |
| export-purchase-portraits / export-shirt-portraits | lib/actions portraits、lib/plan | 逐标签保存、完整人群替换、请求一致才复用；不固定12标签和15包批次 |
| build-six-categories | lib/report | 保留复合键透视、空值/零值、分块排版；改用exceljs，不依赖托管artifact环境 |
| shirt-workflow | worker、cli、server | 持久化、后台进程、阶段状态；改为通用动作和本地实时窗口 |
| delete-tw / delete-wolf | lib/actions remove | 原生删除、账号/ID/名称核对、快照和非目标保护；去掉固定账号与175/18数量 |

旧文件保持原样，以便历史审计。新工具不包含画像试采文件、create-sample-receipt、店铺映射、用户画像或删除回执。首次模板从使用者当前账号现场发现。audit/status临时命令中的状态读取已沉淀为cli；跨历史项目“累计建包总数”的账目规则尚未整合为通用命令，不宣称本版覆盖全部旧项目审计。

Node/Playwright/ExcelJS依赖通过package-lock引用；不要打包Codex私有依赖目录、node_modules目录链接、原Skill的其他模块或供应商工具。源码未选定发布许可证，正式发布前由作者决定，并检查依赖许可义务。

发布应包含README、SKILL、references、scripts、ui、tests、package.json、package-lock、.gitignore；不包含installation.local.json、工作目录、浏览器profile、截图中的真实客户信息或日志。`.gitignore`不是脱敏工具，发布前仍须检查文件内容。
