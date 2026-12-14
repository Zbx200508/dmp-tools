# DMP 标签分析工作流

这个子系统和圈包创建主流程并列存在，目标是抓取 `#!/insight-new/perspective` 页面里的标签分析结果。

## 目录边界

- 命令入口：`src/commands/dmp/tag-analysis.mjs`
- 核心能力：`src/lib/dmp/tag-analysis/`
- 示例配置：`examples/dmp/tag-analysis.example.json`
- 输出报告：`reports/tag-analysis/*.json`

## 为什么单独拆

标签分析不是圈包创建的一个步骤，而是圈包创建后的后处理能力。

这样拆的好处是：

1. 圈包主流程继续只关心创建。
2. 标签分析可以独立重跑。
3. 后续要加画像抓取时，可以继续挂在同一子系统旁边，不污染 `run`。

## 当前实现范围

当前先实现 DMP 的核心页：

- `#!/insight-new/perspective`

抓取接口包括：

- `/api_2/analysis/insight/tag/list`
- `/api_2/category/tags`
- `/api_2/analysis/tag/{tagId}`

输出结构以 `crowd_id + 标签列表 + tagId -> request/response` 为主，方便后续做：

- 原始结果归档
- 标签分析二次清洗
- 画像抓取补充
- 结果比对

报表导出时，默认只保留“分析人群”本身的画像结果：

- 如果同一个 `tagId` 同时抓到了分析人群和对比人群两组请求
- Excel 导出优先保留 `request.bodyJson.crowdId === 当前分析 crowdId` 的那组
- 对比人群数据仍然保留在原始 JSON 报告里，不会从抓取层删除

## 示例命令

```bash
node ./src/cli.mjs tag-analysis --config examples/dmp/tag-analysis.example.json --dry-run
node ./src/cli.mjs tag-analysis --config examples/dmp/tag-analysis.example.json --cdp-url http://127.0.0.1:9222
```

## 配置来源

当前支持两种 crowd 目标来源：

1. 直接在配置里写 `crowdIds`
2. 直接在配置里写 `crowdNames`
3. 从已有执行报告里提取 `crowdId / crowdName`

推荐先复用圈包执行后生成的 `reports/latest-run.json`。

如果来源报告里已经有：

- `execution.finalVerification.found`
- `execution.verification.found`

这类“仅人群包名称数组”的结果，当前也可以直接作为分析目标来源。

也就是说，批量建包完成后：

- `全量获取画像` 可以直接吃“本次全部已完成人群包名称集合”
- `选择部分获取画像` 可以先从同一集合里筛选，再输出对应子集

两种模式最终都会导出 `1 份` 对应目标人群包数量的画像 Excel 集合。

如果这次批量分析有明确的核心品牌 / 业务目标，建议在批量建包配置里提前写：

```json
{
  "analysisContext": {
    "focalBrand": "Swisse",
    "objective": "优先围绕目标品牌做人群画像分析",
    "category": "鱼油/保健品",
    "keyQuestions": [
      "用户特征里最值得看的差异是什么",
      "品类特征里最能支撑结论的类目偏好是什么"
    ]
  }
}
```

这样上下文会沿着：

- 批量建包报告 `reports/latest-run.json`
- `tag-analysis` 执行结果 `reports/tag-analysis/latest.json`
- Excel 的 `说明` sheet

一路保留下来，方便后续在导出前先按“目标品牌 + 分析目的”统一视角。

### 建议写法

如果目标来自圈包主流程报告，优先同时配置：

- `sourceReportFile`
- `sourceReportCrowdPath`

例如当前示例里的：

```json
{
  "sourceReportFile": "../../reports/latest-run.json",
  "sourceReportCrowdPath": "plan.jobs"
}
```

这样即使来源报告还是 `dry_run`，里面只有 `crowdName`，执行期也可以再去 DMP 列表页按名称反查真实 `crowdId`。

### 运行时解析规则

`tag-analysis` 的目标解析分两步：

1. 本地先从配置/报告里收集候选目标
2. 执行时再通过 `crowds-new/list` 对缺失 `crowdId` 的目标按 `crowdName` 精确匹配

注意：

- 如果同名圈包在 DMP 里存在多条，当前会标记为重名冲突，不会盲抓
- 如果圈包数量很多，可以调大 `runtime.crowdListMaxPages`
- `--dry-run` 会显示候选目标，但不会连接浏览器做在线反查
- 如果某些自定义画像标签在页面里已勾选、但没有稳定出现在自动抓取流里，可以配置：
  - `runtime.supplementalCustomTags`
  - 每项至少提供 `tagId`
  - 当前代码级默认会补抓：`239569 = 大快消策略人群（老）`
  - 如果配置里再追加 `runtime.supplementalCustomTags`，会和默认值合并，不会把 `239569` 挤掉

## 后续迭代方向

后续建议沿这个边界继续扩：

1. `tag-analysis/perspective/`
   - 继续增强标签透视抓取
2. `tag-analysis/portrait/`
   - 新增圈包画像抓取
3. `tag-analysis/reporting/`
   - 新增面向业务的汇总导出
