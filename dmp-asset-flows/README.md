# 达摩盘商品资产流向工具

在本仓库统一部署时，使用根目录 `scripts/install.ps1` 和 `$dmp-tools` Skill；本目录对应 `assets` 功能，仍可独立安装使用。统一入口不改变下述资产流向的时间、指标或恢复规则。

独立本地工具，输入商品 ID 或 Excel，采集**资产概览、流入／流出渠道、具体竞品双向明细**并导出 Excel。包含独立 CLI、Skill、安装器、锁定依赖、检查点与离线测试，不需要安装仓库中的其他工具。

AI 首先阅读 [SKILL.md](SKILL.md) 和 [时间预检规则](TIME-PREFLIGHT.md)。不支持的固定区间在创建任务和商品查询前直接返回原因与候选方案；不能靠空数据判断是否支持。

## 平台时间限制

- 单次周期只支持 **1／3／7／15／30 天**，包含截止日，最长单次 30 天。
- 截止日另有当前账号的可用范围，每次读取平台配置，不固定为最近 90 天。
- 固定起止区间可直接输入，由工具计算天数；20 天、31 天整月、连续 90 天等不能精确映射，返回 `TIME_REJECTED` 和完整候选区间，等待使用者重新选择。
- `preflight --offline` 只作本地校验，通过仍为 `TIME_UNVERIFIED`；在线预检仅读取日期配置，不查询商品。`flows` 自带同样校验，不能跳过。
- 开始日早于平台 `minDate` 时保守返回 `COVERAGE_BEFORE_MIN_UNVERIFIED`；这是工具当前限制，不能声称已证明平台无法查询更早覆盖期。

## 首次部署

支持 Windows 10/11、PowerShell 5.1+、Node.js 22+（包含 npm）和 Google Chrome。也可直接通过 Node.js CLI 运行；Windows 安装及浏览器启动脚本不适用于其他系统。

下载或克隆仓库，在 `dmp-asset-flows` 目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install.ps1
# 如需安装到 Codex skills，添加 -InstallSkill；已有同名版本会备份到 skills 之外
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install.ps1 -InstallSkill
```

其他 AI 客户端直接读取本目录 `SKILL.md`。从已安装 Skill 路径调用本目录脚本即可，无需依赖原仓库绝对路径。安装器会执行 `npm ci`、离线环境检查和测试；依赖为固定版本 `playwright-core`、`xlsx`，无需 Microsoft Excel、Python、额外 LLM Key 或第三方导出服务。

首次在线使用：

```powershell
powershell -NoProfile -File scripts/start-chrome.ps1
node scripts/cli.mjs health
```

在专用 Chrome 中由使用者登录目标达摩盘店铺。仅连接本机 `http://127.0.0.1:9222`，多个账号同时存在时停止；不复制其他账号登录状态。服务端远程托管会话不属于本版本。

## 使用者需要提供什么

| 内容 | 必填与默认 |
| --- | --- |
| 商品 | 必填：单个 ID、批量 ID，或含商品 ID 列的 Excel，三选一 |
| 时间 | 必填：截止日期＋周期，或完整固定起止区间；不可默认为今天或近30天 |
| 数据内容 | 可选，默认 `overview,channels,peers` 全部 |
| 资产筛选 | 可选，默认 `[0]` 总体；可指定 8001 V1浅种草、8002 V2深种草、8003 I首购、8004 E复购 |
| 指定表单 | 可选，默认全部含有效商品 ID 的表单 |
| 输出目录 | 可选，Excel 默认源文件旁、直接 ID 默认当前目录下的 `DMP拉数结果` |
| 商品名称、类目、原表排名 | 可选，用于保留来源与顺序 |

商品 ID 按文本处理，为首位非零的 8–20 位数字；输入顺序保留，去重并报告重复来源。Excel 推荐每行一个商品，使用 `商品ID / 商品名称 / 类目 / 原表排名` 等列。支持全部表单或指定表单；横向多 ID 区块会拒绝，需先规范化。超出 Excel 精确整数范围的数值 ID 会拒绝。单任务最多 1000 件，按单元串行请求，不向平台提交巨型批量请求。若要按类目逐类完成，将清单按类目分组后输入，工具逐品依序处理。

直接ID且当前工作目录位于安装目录内部时，默认改用用户主目录下的 `DMP拉数结果`，避免运行产物进入安装包；显式指定的输出目录仍不得位于安装目录内。

本工具没有购买／浏览／加购行为参数，也不创建人群、不添加关注。竞品筛选只应用于竞品接口；渠道仅查询两次，原样保留各资产指标列，不将同一响应重复贴成多个筛选结果。

## 命令

```powershell
# 读取商品输入；不连接平台
node scripts/cli.mjs inspect --input 'D:/work/items.xlsx'
# 固定区间预检；只读日期配置，不查商品
node scripts/cli.mjs preflight --begin-date 2026-11-01 --end-date 2026-11-30
# 不支持的20天：直接返回原因与候选区间，不连接平台
node scripts/cli.mjs preflight --begin-date 2026-11-01 --end-date 2026-11-20
# 开始采集，内部再次进行时间预检
node scripts/cli.mjs flows --request 'D:/work/request.json'
# 也可直接传参；仅当使用者明确要平台最新日时使用 latest
node scripts/cli.mjs flows --item-ids '123456789012,234567890123' --end-date latest --period 30 --output-dir 'D:/work/DMP拉数结果'
# 查询与恢复必须沿用原任务ID和原输出根目录
node scripts/cli.mjs list --output-dir 'D:/work/DMP拉数结果'
node scripts/cli.mjs status --job-id ID --output-dir 'D:/work/DMP拉数结果'
node scripts/cli.mjs pause --job-id ID --output-dir 'D:/work/DMP拉数结果'
node scripts/cli.mjs resume --job-id ID --output-dir 'D:/work/DMP拉数结果'
node scripts/cli.mjs rebuild --job-id ID --output-dir 'D:/work/DMP拉数结果'
```

以上 ID、日期、目录均为占位示例，不代表当前仍可查询。请求格式见 [JSON 示例](examples/request.json)，字段支持：

```json
{
  "itemIds": ["123456789012"],
  "beginDate": "2026-11-01",
  "endDate": "2026-11-30",
  "datasets": ["overview", "channels", "peers"],
  "statusIds": [0],
  "outputDir": "D:/work/DMP拉数结果"
}
```

`beginDate` 存在时可省略 `period`；同时填写时必须一致。Excel 用 `sourceFile` 替代 `itemIds`，可附 `sheets` 数组。明确截止今天可用 `endDate="today"`（北京时间）；明确要最新可用日用 `"latest"`，实际日期在预检后固定进任务。其余配置不用填登录凭证、店铺技术 ID 或内部摘要。

`--max-units N` 在完成 N 个单元后暂停，可用于小样本或分次执行。默认自动生成任务 ID；相同账号、商品、实际日期和配置会得到同一 ID，重复启动返回 `JOB_EXISTS`，应查询或恢复。终态、未通过时间校验和错误均返回结构化 JSON；暂停和时间拒绝返回非零退出码，不能把它们误报为无数据。

## 恢复、预算与输出

- 一次一个操作，8–11 秒请求间隔，与 `dmp-automation` 共享同端口的锁、预算及风险冷却。默认滚动24小时240次本地请求，`DMP_DAILY_REQUEST_BUDGET` 可显式配置整数1–1000；这不是平台配额，不应擅自提高或重置。
- 总体筛选、默认三种数据每商品5次数据请求：概览1次、渠道2次、竞品2次，另有日期检查。非总体竞品筛选会增加相应方向请求。预算耗尽保留检查点，待恢复条件满足再继续。
- 未登录、验证、403/429、账号变化、结构／分页变化、冷却或预算耗尽时暂停；普通业务失败单独记录。无无限重试。处理原因后 `resume`，成功单元不重做；失败／空数据可显式 `resume --retry-failed true` 最多重查一轮，保留首次记录。
- 恢复会检查输入文件摘要、任务配置摘要、账号和最新日期边界，不能沿用过期边界或混合账号结果。输入变化须重新读取核对。
- 商品任务数据必须在安装目录之外。Excel 被占用或导出失败时，关闭占用程序后 `rebuild`，仅使用保存的 JSON，不重新查询平台。

每任务包含 `job.json`、`input-snapshot.json`、脱敏原始请求与响应 `raw/`、`validation.json` 及 `商品资产流向.xlsx`。工作簿含商品概览、渠道、竞品流入、竞品流出、执行记录、口径说明和原始文件索引；保存后自动回读核对值与文本 ID。每个原始响应保留全部返回行和字段，超长 JSON 在 Excel 仅预览，完整值保留在 raw 文件。

区分 `SUCCESS / EMPTY / FAILED / PAUSED / PENDING` 及独立的 `exportStatus`。缺失保留为空，明确的0保留0，失败不补0。终态 `COMPLETED` 可以包含真实空结果，须读 counts；`COMPLETED_WITH_ERRORS` 表示有失败单元。

## 指标边界

这是商品资产流向，不是品牌整体资产、浏览购买转化率或订单流失。竞品接口没有独立品牌字段，保留完整名称；不能将标题推断当作官方品牌属性。首购复购详细定义须有官方依据，不自行解释为自然年新老客。

具体竞品为实际返回的排名范围，历史验证为同叶子类目；保留全部返回行但不保证全部流向。发现分页信号会暂停，避免把第一页当完整数据。不同商品、竞品与时间段人群可能重叠，不能加总为去重总人数；父子渠道不跨层相加，渠道不用于反算概览。

## 验证与发布

```powershell
node --test tests/*.test.mjs
powershell -NoProfile -File scripts/package.ps1 -OutputPath 'D:/releases/dmp-asset-flows-source.zip'
```

发布包采用明确的源码白名单，不含 node_modules、真实清单、响应、账号、Cookie或登录profile。安装后自行通过锁文件恢复依赖。离线测试覆盖时间拒绝不产生任务、最新日解析、日期边界、账号与配置变更、串行检查点恢复、结构与分页异常、限流暂停及Excel回读。在线小样本验证记录见 [验证说明](VALIDATION.md)。
