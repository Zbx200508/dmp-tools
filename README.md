# 达摩盘工具集

本仓库有三套独立工具，请按任务选择：

商品资产流向使用独立的 [dmp-asset-flows](dmp-asset-flows/README.md)，包含概览、渠道、具体竞品双向明细、安装器和恢复工具。AI 遇到固定区间应先读 [时间预检规则](dmp-asset-flows/TIME-PREFLIGHT.md)：不支持时先解释并给候选配置，不用商品空结果判断日期是否支持。

| 工具 | 用途 | 阅读与部署入口 |
| --- | --- | --- |
| 根目录 `dmp-ai-workflow` | 人群建包、已有包画像导出、合表、对象发现与授权删除 | 下文及根目录 [SKILL.md](SKILL.md) |
| [`dmp-asset-flows`](dmp-asset-flows/README.md) | 商品资产概览、渠道及竞品流入／流出明细 | [独立工具说明](dmp-asset-flows/README.md)、[独立 Skill](dmp-asset-flows/SKILL.md) |
| [`dmp-automation`](dmp-automation/README.md) | 商品竞争态势、单品购买画像、商品资产流向及商品行为圈包 | [商品工具说明](dmp-automation/README.md)、[商品工具 Skill](dmp-automation/SKILL.md)、[给 AI 的部署说明](dmp-automation/references/AI-DEPLOY.md) |

若要拉商品竞争态势或单品购买画像，告诉 AI 阅读 `dmp-automation` 目录。资产流向优先使用 `dmp-asset-flows`，原 `dmp-automation flows` 保留兼容且仅含概览与渠道。三套工具分别安装，根目录安装器不会自动安装另外两套工具。时间限制必须在配置和拉数前解释并核实。

## 根目录工具：人群建包与画像导出

给使用者和AI共同使用的本地工具。使用者描述业务目标，AI现场查询标签、类目和店铺ID，配置人群公式与参数，然后调用工具执行。

## 有什么功能

- **建包**：按用户指定的标签、参数和交并排除公式，批量创建人群包；预估覆盖、检查重名、回读条件并验证最终结果。
- **导包（画像数据导出）**：读取已有包或新建包的所需画像标签，逐项保存原始JSON。本版“导包”不是导出个人会员明细或平台未授权的用户ID。
- **数据合表**：根据本次维度，将画像整理成XLSX；缺失与零值分开处理，保存后回读核验。
- 辅助功能：查找标签/类目/店铺/已有包；按明确授权清单删除人群。

后台运行、断点恢复、日志和原生进度窗口是这些功能的实现机制，不是独立业务功能。账号、店铺、类目、标签、公式、时间、金额、批次数量均由本次对话配置，不固定客户数据。

## 第一次从链接部署

把仓库链接交给AI并说：

> 请先阅读README、SKILL.md和references/AI-DEPLOY.md，把这个工具部署到我的电脑，完成安装和离线验收。之后我会告诉你本次建包或导出画像的需求。

使用能读文件、运行本地命令并操作浏览器的AI客户端。当前支持Windows 10/11、PowerShell 5.1以上。先安装Node.js 22+（含npm）和Google Chrome，再下载/克隆完整仓库到固定目录。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/install.ps1
node scripts/cli.mjs demo --open
```

安装器通过package-lock安装playwright-core和exceljs，执行环境检查和离线测试，并安装Codex Skill入口。已有同名Skill时先备份再更新，不覆盖原dmp-automation。其他AI客户端须自行加载SKILL.md。完整步骤见[首次执行](references/first-run.md)。

不需要Python、Microsoft Excel、Docker或额外LLM Key。原生进度小窗口使用Windows自带的.NET Framework WinForms和PowerShell，不依赖HTML、浏览器页面或HTTP服务；登录达摩盘仍然需要Chrome。Git可选，也可以下载ZIP。安装前解决依赖，不能等到正式任务才补装。

## 实际使用

告诉AI：需要哪个账号、哪些业务对象、建什么人群或导出哪些画像；AI仅追问仍缺失且影响结果的口径。用户负责登录和安全验证，不需要提供技术ID或编辑JSON。

AI按“账号识别→需求整理→现场发现标签和对象→配置公式→执行→结果核验”完成任务。标签或页面找不到时，按[发现与异常处理](references/discovery.md)调查，再请求最少的用户线索，不猜ID或复用其他账号会话。

## 给AI的调用入口

先读[SKILL.md](SKILL.md)和[AI部署与调用说明](references/AI-DEPLOY.md)，配置结构见[plan.md](references/plan.md)。

```powershell
powershell -NoProfile -File scripts/start-chrome.ps1
node scripts/cli.mjs session
node scripts/cli.mjs validate --plan "任务配置绝对路径.json"
node scripts/cli.mjs start --plan "任务配置绝对路径.json" --open
node scripts/cli.mjs status --job 任务ID
node scripts/cli.mjs pause --job 任务ID
node scripts/cli.mjs resume --job 任务ID --open
node scripts/cli.mjs monitor
```

任务配置中的action使用create（建包）、portraits（导出画像）、report（合表）、discover（查询发现）或delete（授权删除）。每份配置一种动作，AI根据上一步回执组织后续动作。导出或合表不隐含建包/删除许可。

脚本通过独立Node进程执行，逐项落盘。关掉窗口不影响业务。用户只看进度；卡住时告诉AI检查，AI自己读取status、worker.log和回执。创建或删除结果不明时先核对平台，禁止直接重发。

## 原理与目录

- scripts/lib/session.mjs：连接本机Chrome 9222、账号核验和接口访问。
- scripts/lib/plan.mjs：配置校验、完整条件比对及画像人群绑定。
- scripts/lib/actions.mjs：建包、画像导出、对象发现和授权删除。
- scripts/lib/report.mjs：画像透视合并和XLSX核验。
- scripts/worker.mjs、cli.mjs：实现后台调度、状态持久化和命令入口。
- progress-window：原生显示及通用进度协议，见[组件说明](progress-window/README.md)。可供其他工具适配，不自动代表其他业务工具已接入。

数据默认在用户目录DMP-AI-Workspace；窗口读取本机AI-Task-Progress目录。工作数据、登录profile、Cookie、Token、真实清单与回执不得上传。配置DMP_WORKSPACE或AI_PROGRESS_HOME可改变本地保存位置。

## 验证与边界

本版11项离线测试通过，原生窗口C#编译检查通过；没有用通用版新增真实建包/导出/删除操作。首次在线使用需在用户授权范围先验证一个单元，再扩大批量。平台权限和页面变化必须现场处理。工具不包含自动登录、验证码处理、云端托管或服务器多租户。竞争态势由独立的 [商品工具](dmp-automation/README.md)提供，不属于根目录工具的业务范围。

```powershell
node --test tests/*.test.mjs
powershell -NoProfile -ExecutionPolicy Bypass -STA -File progress-window/Open-Progress.ps1 -ValidateOnly
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package.ps1 -OutputPath "源码包绝对路径.zip"
```

发布包只含源码、锁文件、说明和脱敏测试。未授予开源许可，使用或再分发请联系作者；第三方依赖遵循各自许可。
