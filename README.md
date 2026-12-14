# 达摩盘工具集

一个安装入口、一个供 AI 读取的 Skill 入口，内部保留三组独立功能。它们共用本机 Chrome 中的达摩盘登录状态和浏览器任务锁，按各自的时间、行为、输入和结果格式执行。使用者只需描述要获取的数据；AI 根据 [功能与配置说明](references/modules.md)选择模块并补齐必要信息。

| 功能 | 做什么 | 详细说明 |
| --- | --- | --- |
| 人群建包与导包 `audience` | 按标签公式建人群包、导出已有包画像、合表、对象发现和授权删除 | [人群配置](references/plan.md)、[AI 调用](references/AI-DEPLOY.md) |
| 竞争态势与单品购买画像 `product` | 商品竞争态势数据、每个商品单独查询购买人群画像 | [商品工具](dmp-automation/README.md)、[工作流](dmp-automation/references/workflow.md) |
| 商品资产流向 `assets` | 资产概览、流入/流出渠道、双向具体竞品明细 | [资产工具](dmp-asset-flows/README.md)、[时间预检](dmp-asset-flows/TIME-PREFLIGHT.md) |

**两种“画像”不同。** 人群“导包”按人群包 ID 导出所选标签画像；“单品购买画像”按商品 ID 分别查询购买人群。资产流向也有具体竞品明细，但不等于竞争态势，且无需添加竞争态势关注商品。

## 第一次部署

支持 Windows 10/11、PowerShell 5.1+、Node.js 22+（含 npm）与 Google Chrome。克隆或下载完整仓库到固定目录；在仓库根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install.ps1
node scripts/dmp-tools.mjs audience demo --open
```

安装器按三份 `package-lock.json` 安装依赖，运行各模块离线检查，并在 Codex 的 skills 目录安装**一个** `$dmp-tools` 入口。已有同名统一入口会备份到 skills 目录之外。旧版 `$dmp-ai-workflow`、`$dmp-automation`、`$dmp-asset-flows` 不会被静默移动；升级用户确认旧任务已停止后，可在安装命令末尾加 `-ArchiveLegacySkills`，将三个旧入口备份到 skills 目录之外，避免 AI 同时看到多个入口。其他 AI 客户端读取根目录 [SKILL.md](SKILL.md)。完整安装与首次登录步骤见 [首次执行](references/first-run.md)。

本机缺少 npm 时应安装完整 Node.js；只有 Codex 自带的 `node.exe` 不足以执行首次安装。安装阶段不要求登录达摩盘；离线通过不代表某个账号有在线权限。使用者在专用 Chrome 登录和完成安全验证，AI 读取当前店铺后再执行。无需提供 Cookie、Token、技术 ID、额外 LLM Key、Python 或 Microsoft Excel。

## 使用者要提供什么

| 功能 | 最少需要提供 | 时间与行为 |
| --- | --- | --- |
| 人群建包 | 目标人群与条件、所需行为和时间、公式或业务规则、目标账号 | 时间由所用标签决定；AI 现场发现并核实标签。创建是平台写入操作，仅在用户要求建包时执行 |
| 人群导包 | 已有人群或新建包、需要的画像维度 | 画像标签的周期与建包周期分别记录 |
| 竞争态势 | 商品 ID/Excel、历史开始和结束日期或平台可用相对周期 | 历史分析期含首尾最多 **90 天**，需等长前置对比期；购买只筛选客群图表，不改变业务指标 |
| 单品购买画像 | 商品 ID/Excel、最近 7/15/30/90 天之一 | 行为固定**购买**；滚动周期最长 90 天，不能指定历史月份；逐商品查询 |
| 商品资产流向 | 商品 ID/Excel、截止日＋周期或完整固定区间 | 周期仅 **1/3/7/15/30 天**，没有购买等行为参数；AI 先按当前账号核实日期边界 |

竞争态势查询前，AI 需在“竞争态势探测”页面精确添加并核实关注商品；关注达到上限时，只按用户授权范围清理。资产流向无需关注商品。多个功能可以使用同一批商品，但时间和行为按模块分别记录，不能把一个历史月份套用到所有功能。

## 给 AI 的统一调用入口

AI 先读 [SKILL.md](SKILL.md) 与 [功能与配置说明](references/modules.md)。从仓库根目录使用同一个命令入口，后面选择业务模块：

```powershell
node scripts/dmp-tools.mjs audience session
node scripts/dmp-tools.mjs audience validate --plan "人群配置绝对路径.json"
node scripts/dmp-tools.mjs audience start --plan "人群配置绝对路径.json" --open

node scripts/dmp-tools.mjs product health --offline
node scripts/dmp-tools.mjs product prepare --request "竞争态势请求绝对路径.json" --plan "计划绝对路径.json"
node scripts/dmp-tools.mjs product execute --plan "计划绝对路径.json" --approval "prepare返回摘要"
node scripts/dmp-tools.mjs product portraits --request "单品画像请求绝对路径.json"

node scripts/dmp-tools.mjs assets preflight --begin-date 2026-11-01 --end-date 2026-11-30
node scripts/dmp-tools.mjs assets flows --request "资产流向请求绝对路径.json"
```

日期和路径只是示例。AI 应先判断时间是否支持，再生成配置和拉数；不支持时说明原因及可选区间，不能先试跑或静默改期。资产流向的 `preflight` 仅查日期配置，不查商品。三模块各自的恢复命令和完整 JSON 字段见 [功能与配置说明](references/modules.md)及对应子模块文档。

首次在线使用运行 `scripts/start-chrome.ps1`，连接本机 `127.0.0.1:9222`。三个模块复用同一个浏览器 profile 的登录状态，但可能打开不同页面；**同一时刻只执行一个在线任务**。登录账号每次核验，多个账号或账号切换时停止。共享的本地请求预算与风险冷却用于避免三模块互相绕过节流；平台验证、403/429、结构变化或结果不明时保留进度并报告。

## 结果与发布边界

人群模块保存后台状态、原始画像 JSON 和合表；商品模块保存竞争态势、逐单品画像的 JSON、回执和 Excel；资产模块保存概览、渠道、双向竞品明细、检查点及 Excel。成功、空结果、未找到、失败和时间未核实分别报告；不把失败补成 0。输出目录不得位于源码或 Skill 安装目录。

源码仓库不包含浏览器 profile、账号凭证、Cookie、Token、客户清单、真实响应和历史任务。三个模块的依赖与离线验证由安装器处理；在线小样本验证范围见各自说明。仓库未授予开源许可；使用或再分发请联系作者，第三方依赖按其各自许可使用。
