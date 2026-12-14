# 竞争态势商品选定与数据抓取

这条链路和“自定义人群圈包”分开管理，目标是围绕 `选定商品/店铺 -> 爬取竞争态势分析数据` 建立独立工程。

## 当前第一版范围

1. 结果页数据抓取
   - 页面：`#!/compete/compete-situation`
   - 抓取：
     - 基础控比
     - 经营指标
     - 推广指标
     - 流量指标
     - 付免结构
     - 投资结构
     - 客群图表 `moduleInstanceId=102/104`
     - benchmark shoplist
2. 页面上下文摘要
   - 当前分析模式
   - 当前激活页签
   - 本品 / 竞争商品对象
   - 可见分析周期与部分关键指标文案
3. 批量前置对象模式
   - 保留一条“商品清单 -> 前置处理 -> 抓取结果”的批量能力
   - 这部分仍复用既有执行器，但业务表达上不再混称为“竞争态势圈包”

## CLI

```bash
node ./src/cli.mjs competitive --config examples/dmp/competitive.example.json --dry-run
node ./src/cli.mjs competitive --config examples/dmp/competitive.example.json --cdp-url http://127.0.0.1:9222
node ./src/cli.mjs competitive-report --input reports/competitive/example.json --output reports/competitive/example.xlsx
```

## 配置说明

- `sourceFile`
  - 商品清单模板，至少要有 `item_id`
- `build.enabled`
  - 是否执行批量前置对象处理
- `capture.enabled`
  - 是否继续抓取 `compete-situation`
- `capture.sourceUrl`
  - 默认 `https://dmp.taobao.com/index_new.html#!/compete/compete-situation`
- `output.reportFile`
  - 综合 JSON 报告
- `output.xlsxFile`
  - 综合 Excel 结果

## 飞书工作流

第一版飞书入口：

1. `竞争态势数据抓取`
2. `上传竞争态势模版`
   - 上传 Excel
   - 系统生成执行预览
   - 确认后执行批量处理 + 抓取
3. `抓取当前竞争态势页`
   - 不做前置处理，直接抓当前页面

## 后续要补的前置演示

当前“结果页抓取”可独立推进，但如果要完整复刻业务真实操作，还需要补一次前置演示：

1. 从未选定对象开始
2. 点击右上角设置入口
3. 选择本品 / 竞品商品
4. 完成对象确认
5. 返回结果页

这段演示完成后，可以把“选定商品”步骤也正式灌入工程主链路。

## 当前限制

- 第一版抓取以“当前页面已能正常展示竞争态势数据”为前提
- 还没有把“从空白状态选定商品”的交互请求完全沉淀进工程
- 店铺分析和商品分析共用主框架，但当前优先验证商品分析
