# 给 AI 的部署与调用说明

仓库统一部署优先读根目录 `SKILL.md`、`references/modules.md`，并运行根目录 `scripts/install.ps1`。本文件随后提供 `product` 模块的参数和独立使用细节；根目录统一命令可用 `node scripts/dmp-tools.mjs product ...` 调用。

入口为同目录上级的 [SKILL.md](../SKILL.md)。先读本文件和 [工作流](workflow.md)，按用户本次选的模块读取对应参考资料。仓库根目录的 `SKILL.md`、`scripts/cli.mjs` 属于另一套通用人群建包工具，不用于本目录的商品数据任务。

## 部署

1. 确认 Windows、PowerShell、Chrome、Node.js 20+、npm 可用。不要假定 Codex 自带的 `node.exe` 同时带 npm；缺少 npm 时先安装完整 Node.js，再继续。
2. 在仓库 `dmp-automation/runtime` 执行 `npm ci --no-audit --no-fund`。运行 `dmp-automation/scripts/run.ps1 health --offline`，确认本地依赖和标签目录可用。离线阶段不登录达摩盘。
3. Codex 安装时，把**整个** `dmp-automation` 文件夹复制到目标 Codex skills 目录；包含 `runtime/node_modules`。如已有同名 Skill，先将其完整备份到 skills 目录之外，再更新。其他 AI 客户端按自身机制加载本目录 `SKILL.md`。
4. 安装后开启新会话再使用 `$dmp-automation`。首次在线任务运行 `scripts/start-chrome.ps1` 或复用已初始化的独立 Chrome CDP，使用者自行登录。运行不带 `--offline` 的 `health`，核实当前店铺和页面权限。

此工具没有固定客户路径或账号。`DMP拉数结果` 默认位于输入文件旁或当前工作目录；运行输出不得进入仓库或 Skill 安装目录。浏览器仅连接本机 `127.0.0.1:9222`。同一端口同一时间只运行一个在线任务。

## 用途与参数

| 模块 | AI 应从使用者取得 | 执行入口 |
| --- | --- | --- |
| 竞争态势 | Excel/商品 ID、历史开始和结束日期；购买客群图表默认包含，使用者可明确不要图表 | `prepare` → `execute`，`mode=competitive` |
| 单品购买画像 | Excel/商品 ID、最近 7/15/30/90 天之一；每个 ID 单独查询，行为只能为购买 | `portraits --request JSON`；不要调用建包代替 |
| 资产流向 | Excel/商品 ID、截止日期、1/3/7/15/30 天之一 | `flows`，状态用 `status/resume` |
| 商品行为圈包 | Excel/商品 ID、行为、最近 7/15/30/90 天之一 | `prepare` → `execute`，`mode=build`；仅使用者明确要建包时运行 |

竞争态势需要先在“竞争态势探测”页添加关注商品。添加时可选任意一个本店商品，把品类改为全部品类，再按目标商品 ID 精确搜索。只有确认关注成功后，才能在“竞争态势”页查询。关注上限、商品不在当前店铺可见范围、接口无数据是不同状态，分别记录。删除旧关注只按使用者授权操作。

## 时间预检，必须先于配置

- 竞争态势历史分析期为起止日期含首尾，最多 90 天。系统另取紧邻分析期之前等长的对比期，因此两期总跨度最多 180 天。结束日应早于北京时间今天；分析期及对比期要在当前账号页面可用日期中。若用户提出 91 天以上，立即说明不支持并询问可执行区间，不要先生成配置、启动任务或拆分后悄悄合并。
- 单品购买画像只能用滚动最近 7/15/30/90 天，最长 90 天。不接受历史起止日期、历史月份或 120 天等周期。明确告诉使用者画像与竞争态势的历史月份不是同一时间口径。
- 时间不是固定为 2026 年 11 月或最近 90 天。任务示例的日期不能当默认值。账号可用历史日期边界必须在线核验，不能根据本地校验通过就保证平台有结果。
- 竞争态势和单品购买画像客群行为固定为“购买”。竞争态势六类业务指标并不受行为筛选。不要把购买图表口径写成全部业务指标口径。

## 命令与结果核验

以已安装 Skill 目录为基准；以下命令在该目录执行：

```powershell
powershell -NoProfile -File scripts/run.ps1 health --offline
powershell -NoProfile -File scripts/run.ps1 health
powershell -NoProfile -File scripts/run.ps1 prepare --request "任务请求绝对路径.json" --plan "计划绝对路径.json"
powershell -NoProfile -File scripts/run.ps1 execute --plan "计划绝对路径.json" --approval "prepare 返回的摘要"
powershell -NoProfile -File scripts/run.ps1 flows --request "流向请求绝对路径.json"
powershell -NoProfile -File scripts/run.ps1 portraits --request "单品画像请求绝对路径.json"
```

配置示例见 [工作流](workflow.md)。`prepare` 读取本次请求、验证时间与行为、生成计划和预览；`execute` 使用该计划摘要执行，不向使用者索要二次签批。`portraits` 先校验周期与商品清单，然后对每个商品分别查询六项购买画像标签；逐项保存原始 JSON、检查点，最终导出 XLSX。同一任务中断后使用相同请求和 jobId 重启，会跳过已完成项。

先报告输出中每个商品的成功、空数据、未找到或失败状态。竞争态势校验实际请求的商品 ID、日期及前置对比期；画像校验每个请求只有一个商品 ID、行为=购买及选定相对周期。保存原始 JSON 和回执；导出表只写入成功且核验过的数据。不要将业务失败当作 0，也不要因一次失败自动切换账号或重发结果不明的建包请求。
