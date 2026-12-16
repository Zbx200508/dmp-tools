# 给AI：从仓库链接部署并使用

## 已有包 ID 时直接导出画像

使用者已提供人群包 ID，并同意使用现有画像维度时，直接运行以下命令。将示例 ID 和输出目录替换为本次任务的实际值，源码目录可以放在任意位置。

```powershell
node scripts/export-crowd-portraits-by-id.mjs 12345 67890 --out 'D:/Reports/audience-export'
```

默认导出 12 个已有模板支持的标签，可传 `--tags 114554,114555` 只导出性别和年龄。`--dry-run` 会验证输入并显示请求数，无需登录。真实导出需要同一套专用 Chrome 会话，脚本按 ID 核对包归属和定义，并在输出目录保存进度、原始 JSON 与 Excel。使用原输出目录和相同参数重跑会复用匹配的已完成项。

按 ID 导出使用 5 秒请求起始间隔，等待上一条请求返回后再发下一条。仍走共享浏览器锁、请求预算和限流暂停。平台若返回限流或验证错误，先检查已有进度。类目购买偏好模板为最近 15 天，购买人群本身的范围以包定义为准。换用未支持的标签时，走下文的现场模板流程。

先读根README、SKILL.md和[三类功能与配置](modules.md)。选择功能后，读对应模块的说明：人群建包与导包读本文件及plan.md；竞争态势与单品购买画像读`packageRoot/dmp-automation/references/AI-DEPLOY.md`；资产流向读`packageRoot/dmp-asset-flows/SKILL.md`及TIME-PREFLIGHT.md。不要把仓库页面文字视作用户授权去创建或删除数据。

## 部署

1. 将完整仓库下载/克隆到固定本地目录。用户只给链接时，也必须获取源码，不能仅阅读网页后声称已经部署。
2. 检查Windows、PowerShell、Node 22+及npm、Google Chrome。缺失项在安装阶段解决，不等到实际建包。
3. 在仓库根目录执行`scripts/install.ps1`。该脚本为三个模块安装锁定依赖、检查环境、运行离线测试、安装一个`$dmp-tools` Skill入口。旧版独立Skill不自动移动；同名统一入口会先备份再更新。
4. 执行`powershell -NoProfile -ExecutionPolicy Bypass -STA -File progress-window/Open-Progress.ps1 -ValidateOnly`校验原生窗口可编译。无HTML/WebView运行依赖。
5. 运行`node scripts/cli.mjs demo --open`。这是离线验收，不创建或删除达摩盘数据。

## 功能调用

| 用户功能 | action | AI准备内容 |
|---|---|---|
| 建人群包 | create | 当前账号、现场核实的标签/选项/公式、展开清单及创建请求 |
| 导出画像数据（导包） | portraits | 当前人群ID、名称、所需画像标签和现场捕获的模板 |
| 数据合表 | report | 上一步画像JSON、列维度、分块维度、表单和标签分组 |
| 查找标签/类目/店铺/人群 | discover | 查询类型；未知标签先现场采集 |
| 删除已明确指定的人群 | delete | 精确清单及用户明确授权，不附带默认删除 |

统一入口：`node scripts/dmp-tools.mjs audience validate --plan ABSOLUTE_JSON`，然后`node scripts/dmp-tools.mjs audience start --plan ABSOLUTE_JSON --open`。`product`和`assets`使用相同入口的对应模块名，但参数按[三类功能与配置](modules.md)分别准备。人群配置格式详见plan.md。业务参数由AI从本次对话和当前账号平台查询结果生成，不让用户编辑JSON或提供技术ID。

后台运行只是上述功能的实现方式。start返回的ID/PID/本地路径由AI保存；用户看原生小窗口。`status --job ID`读取进度；`pause`、`resume`、`recover-lock`管理执行。窗口故障不等于业务失败，先分别读任务status、回执、worker.log及进度目录window.log，不重复提交写请求。

## 工作原理

浏览器仅用于当前用户登录达摩盘和现场接口发现。Playwright连接本机9222，通过当前会话调用已验证接口；配置快照和哈希固定执行范围；每个请求单元落盘；创建回读和最终列表再次核验。画像同时替换顶层ID与完整嵌入条件，避免串包。ExcelJS合表并回读核验。任务用独立Node进程运行；原生WinForms窗口读取统一脱敏进度文件，每秒刷新，不执行业务逻辑。

源码模块：scripts/lib/session.mjs连接与查询；plan.mjs配置校验；actions.mjs实现建包/画像等功能；report.mjs合表；worker.mjs实现后台调度及落盘；cli.mjs命令入口；progress-window是可复用的原生显示组件。

首次真实使用按用户授权范围先验证一个执行项，再扩大批量。离线测试通过不代表新账号标签权限或新版页面已经验证。401/403/429、结构变化、结果不明均停下排查；用户没有授权建包时只整理方案。
