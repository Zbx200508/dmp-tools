# AI生成配置与后台执行

配置由AI写入工作目录，不要求用户编辑。每个配置为一种动作，版本固定为1；未知字段不能被当成新增功能。运行validate只做静态检查，不能代替平台发现和业务核对。

## 公共字段

```json
{
  "version": 1,
  "title": "本次任务的业务名称",
  "action": "discover",
  "account": {"label": "当前登录店铺全名", "memberId": "现场读取的数字ID", "shopId": "现场读取的数字ID"},
  "resolution": {
    "userIntent": "用户要求的原始业务口径",
    "formula": "使用业务名称描述的明确公式",
    "evidence": [{"source": "当前账号的发现结果文件绝对路径", "checkedAt": "现场时间", "summary": "已核对的标签/对象/参数"}]
  },
  "runtime": {"requestIntervalMs": 5000, "crowdIntervalMs": 15000},
  "discovery": {"kind": "shops"}
}
```

以上含解释文字的ID不是可执行值，由AI现场替换。在线动作必须有账号label、memberId和shopId。`runtime.entryUrl`可选，用于现场发现的新页面入口，只允许达摩盘HTTPS地址。间隔可调高，不能小于已验证的5秒请求/15秒包间隔。所有实际业务值由本次对话决定。

## discover：发现

- `kind=shops`：完整关注店铺列表；未命中还要查选择器，不能据此判定店铺不存在。
- `kind=crowds`：完整人群列表。
- `kind=tags, tagIds=["现场ID"]`：读取标签详情；无ID时先capture。
- `kind=categories, tagIds=["现场标签ID"], optionGroupId="现场选项组ID"`：输出类目父链。
- `kind=capture, captureSeconds=90`：等待AI或用户在新开页面操作搜索、选择、画像；采集当前会话的GET及画像/预估请求。上限600秒、500条；不记录认证URL/请求头。任务未结束前新开页面会保留，便于操作。

输出`discovery.json`。使用`catalog-search --source 文件 --query 标签词`定位候选；需要其他原始目录格式时AI直接读取/解析，不要求用户转换。

## create：创建

`items`为展开后的实际清单，笛卡尔积/配对/分批由AI根据需求在规划阶段展开。执行器不固定店铺、类目、标签数、时间或是否L5。

每项：

```json
{
  "key": "unique-item-001",
  "name": "本次命名规则生成的名称",
  "request": {
    "crowdName": "与name完全一致",
    "validDate": "现场选择的有效日期",
    "selectTagOptionSet": "替换为从当前页面查证的完整条件树对象"
  }
}
```

request中其他创建字段（如crowdNew、groupId、extra、pageDuration）由AI根据当前前端真实结构配置；不得从旧回执携带账号、旧日期或原条件。selectTagOptionSet不是字符串；上例仅说明位置。叶节点selects包含tagName/tagId/optionGroupId/values/names，保留平台需要的adapterType等结构。

执行顺序：读标签定义验证ID/名称/组 → 全量已有包列表 → 同名唯一且完整条件相同则复用 → 覆盖预估 → 创建前落盘sending → 创建 → 回读账号/名称/条件 → 最终列表核对。失败写回执，不自动重发结果不明的POST。

## portraits：画像

`items=[{key,id,name,dimensions:{业务维度},expectedTree:可选的预期条件树}]`。dimensions字段不能覆盖crowdId/crowdName/tagAnalysisByTagId/status等保留字段。

`tags=[{id,name,body:现场捕获的请求模板}]`。必须将body.crowdId设为`$CROWD_ID`，将内嵌目标人群节点**整体**替换成`$CROWD`。执行器用当前完整条件、名称、ID和storageType重建节点。模板内不能有其他历史人群ID、未解释的对比人群或用户没有要求的筛选。

建包时间与画像参数分别记录。每个成功标签立即保存；恢复时仅跳过请求内容一致的成功记录。空数组记empty，缺失/错误不补零。输出逐包JSON和`portrait-report.json`。

## report：合并

不需要浏览器或账号。`report`字段：

- `sources`：完整画像报告的绝对路径数组。
- `columnField`、`blockField`：逐包画像中的维度字段，如shopId、category；现场配置，不限定店铺/品类。
- `columns`：可选`[{value:维度值,name:列标题}]`，指定顺序；省略时按源数据顺序。
- `blocks`：可选分块值数组；省略时按源数据顺序。
- `sheets`：`[{name:表单名,tagIds:[本表单所需标签ID]}]`。

每个分块×列必须恰好对应一个完整画像；采用标签ID/选项组/分层值/选项ID作为合并键，缺失留空，零值保留。输出两表或多表XLSX，紧凑列宽、不冻结标题；每个分块左上角写分块名称。保存后重读逐格校验。原生Excel截图是可选人工验收，不属于本工具运行依赖。

## delete：按清单删除

必须记录`resolution.userAuthorization`（用户明确要求删除的范围/原话），items使用精确key/id/name，可附expectedTree。由AI从现场列表及历史回执确认清单；名称不同不能直接套别名删除，先核对并更新清单。

执行前全量列表，逐项读详情核对，保存删除前目标和非目标ID集合；原生前端删除操作每批最多25。删除不明停止；最终全量列表确认所有目标不存在、所有非目标ID仍在。

## 任务文件与恢复

start生成任务ID、冻结`plan.json`及哈希、status和worker日志。不得直接修改冻结配置再resume；要变更业务参数，AI基于清楚的新要求创建新任务，并先核对旧任务是否已执行。

pause在请求之间生效，进行中的远程操作不会被强杀。recover-lock仅清理属于该任务且进程已死亡的锁；它不解除不明写操作保护。恢复前先检查回执和平台实际结果。completed可能达到总量但仍在最终校验阶段，只有status=complete代表整轮完成。
