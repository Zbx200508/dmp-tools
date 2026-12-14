# 发布边界与来源

本版本把原 `dmp-automation` 与 `DMPItemAssets-0.4.0` 的单品资产流向能力合入同一个 skill。合并只统一入口和本地浏览器会话管理，不把两个模块的入参、数据口径或账号状态混为一谈。

## 已合入

- `scripts/dmp.mjs`、`scripts/lib/flow-runtime.mjs`：资产流向任务的读取、状态、暂停、恢复和 Excel 重建；来源是 DMPItemAssets 的商品流向 MCP 语义，改为同一 Node/CDP 运行时。
- `scripts/workflow.mjs`、`scripts/task.mjs`、`scripts/lib/build-runtime.mjs`：竞争态势、商品行为圈包的统一 prepare/execute、摘要保护、checkpoint 和建包防重发。
- `scripts/lib/browser.mjs`：本机 CDP 连接、已登录页面选择、账号范围校验和 DMP 请求安全策略。API 工作流优先复用已初始化的账号页面。
- `runtime/src/lib/dmp/competitive/`：竞争态势捕获、实际日期/商品过滤和 Excel/画像导出。
- `runtime/catalog/tags/`：原工具依赖的通用标签目录；不是用户会话或客户任务数据。

## 保留

`runtime/src`、原 CLI 命令、原 MCP server、标签目录和标签分析/画像、已有客群读取与复刻、万相、飞书组件均保留。`scripts/legacy.mjs` 提供原 CLI 的路径兼容转发；新入口不覆盖用户已有 MCP 设置。外部飞书或其他服务仍需要它们自己的配置和凭证。

## 不发布

不把开发机 Chrome profile、cookies、token、authorization、账号状态、`acceptance/`、runtime 下的历史报告/诊断截图、临时输入、用户 Excel、执行 receipt/checkpoint、DMPItemAssets 的 Python 虚拟环境或安装状态放入发布包。DMPItemAssets 的原始 zip 仅作为来源证据，最终 skill 不依赖其独立 MCP server。

## 发布后依赖

需要 Node.js 20+（随 Codex 的 bundled Node 也可用）、skill 内 `runtime/node_modules`、本机 Chrome CDP `127.0.0.1:9222` 和使用者已登录达摩盘。服务器部署时必须为每个账号建立独立的服务器浏览器会话和持久化运行目录；本机 CDP 地址不能被远程用户直接调用。中台 HTML 当前不是运行依赖，待中台接口和部署环境确定后再做适配层。
