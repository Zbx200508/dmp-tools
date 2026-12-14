---
name: dmp-asset-flows
description: 查询达摩盘商品资产流向，支持商品ID或Excel、概览、渠道及具体竞品双向明细；执行前核对固定区间和平台日期边界。
---

# 商品资产流向

在本仓库的统一入口中，本目录是 `assets` 模块；使用根目录 `$dmp-tools` Skill 和 `node scripts/dmp-tools.mjs assets ...` 路由。原独立安装与命令仍可用，业务时间与状态规则以本目录说明为准。

使用本目录独立的 `scripts/cli.mjs`，无需安装 dmp-automation 或人群建包工具。首次部署先读 [README.md](README.md)，执行 `scripts/install.ps1`；只有用户明确要建包、画像或竞争态势时才路由其他工具。本工具不创建人群、不添加关注、不更改账号。

## 时间先于任务

必须先读 [TIME-PREFLIGHT.md](TIME-PREFLIGHT.md)。固定区间按首尾包含计算，只支持 1／3／7／15／30 天。20、31、90 天等不支持时，直接说明无法精确满足，列出完整候选区间与覆盖差异，等待用户选择；不创建任务、不调用商品接口来试错。

`preflight --begin-date START --end-date END` 会先离线校验周期，再只读当前账号日期配置。`--offline` 仅作本地检查，通过仍是 TIME_UNVERIFIED。配置读取失败、未登录或验证表示尚未核实，不是无数据。日期边界每次读取，不复用历史例子。早于最早边界的覆盖期返回 COVERAGE_BEFORE_MIN_UNVERIFIED：这是当前工具保守限制，平台是否可提供更早覆盖期尚未验证。

只说近N天时补问截止日期；周期缺失时补问，不默认30天。用户明确说截止今天可用 `endDate=today`；明确要平台最新日可用 `endDate=latest`，解析后的实际日期固定进任务。不给其他模块的日期套用本模块。原要求可执行时直接继续，只有改变业务口径才等待用户选择。

## 输入与执行

所需业务输入只有商品（ID／批量ID／Excel）和时间。资产筛选默认 `[0]`，两个方向与三类数据默认全部采集。本模块没有购买等行为参数。需要选择分层排名时可用 8001–8004；渠道不会套用竞品筛选，只按返回的指标列导出。

参数已有答案就复用，只补问缺失口径。Excel 默认读取全部有效表单，保留商品ID文本、顺序、类目、原排名和来源；重复报告并去重。横向多区块须先规范化。先 `inspect` 读取全部商品再采集，不重复询问文件名、输出路径或执行许可。

```powershell
node scripts/cli.mjs health --offline
node scripts/cli.mjs inspect --input '商品表绝对路径.xlsx'
node scripts/cli.mjs preflight --begin-date YYYY-MM-DD --end-date YYYY-MM-DD
node scripts/cli.mjs flows --request '请求绝对路径.json'
node scripts/cli.mjs status --job-id ID --output-dir '原输出根目录'
node scripts/cli.mjs pause --job-id ID --output-dir '原输出根目录'
node scripts/cli.mjs resume --job-id ID --output-dir '原输出根目录'
node scripts/cli.mjs rebuild --job-id ID --output-dir '原输出根目录'
```

在线只连接 `http://127.0.0.1:9222` 的已登录店铺。先 `health` 核对账号，无会话时运行 `scripts/start-chrome.ps1` 并请用户登录；不同账号同时存在时停止。与 dmp-automation 共享CDP锁、预算和冷却，一次一个操作；8–11秒间隔，不并发。默认滚动24小时240次本地预算，不代表平台配额，不擅自扩大。

`flows` 返回最终摘要，执行中逐单元输出JSON进度；`--max-units N` 可在完成N个单元后暂停。可在本机后台进程执行并监控日志，但必须读到终态，不把进程启动当成完成。商品顺序沿用输入，按类目依次处理时先把清单按首次类目顺序分组，组内保持原排名。

## 恢复与结果

默认Excel来源文件旁、直接ID当前目录下的DMP拉数结果，安装目录禁止存运行产物。job.json、input-snapshot.json、脱敏raw响应与Excel一并保留。自动任务ID按账号、商品、实际日期和配置摘要生成，同请求重复启动返回JOB_EXISTS，应查询／恢复原任务，不能改ID重复抓。

登录、验证、403/429、冷却、预算耗尽、账号变化、结构或分页变化时暂停。处理原因后恢复原ID与原输出根，成功单元不重做；恢复先重新检查输入、账号和当前日期边界。失败／空结果只有明确需要时使用 `resume --retry-failed true` 最多重查一轮，首次记录保留，不无限重试。

区分SUCCESS、EMPTY、FAILED、PAUSED以及独立的exportStatus。导出失败关闭占用Excel后rebuild，无需再访问平台。报告各类数量与文件路径，不能把失败补0。Excel保存后已回读校验，额外核对用户商品、实际日期和数据种类是否覆盖。

这是商品维度；竞品接口没有独立品牌字段，保留完整名称，不能称品牌整体资产。竞品是实际返回的排名范围，不保证全部流向。不同商品、竞品或期间UV不能累加为去重总人数；父子渠道不重复求和，渠道不用于反算概览。首购／复购仅保留平台标签，详细口径须官方依据。原始响应保留全部字段；表格的超长JSON仅作预览，完整值看raw。
