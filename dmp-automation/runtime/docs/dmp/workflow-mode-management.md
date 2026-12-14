# 圈包模式工程管理约定

## 目标

为了方便后续维护，这个工程中的圈包能力不再按“零散功能”扩展，而是按明确的模式拆分。

当前固定区分为 3 种圈包模式：

- `natural_language`
- `template_batch`
- `copy_existing_crowd`

飞书卡片链路作为独立交互层，不与任一模式强耦合。

## 模式定义

## 1. `natural_language`

输入形态：

- 自然语言描述
- 业务场景描述
- 交并差逻辑描述

核心目标：

- 把自然语言尽量准确地映射到 DMP 标签
- 对动态标签补充必填条件
- 生成结构化逻辑树

建议模块边界：

- 解析：`src/lib/dmp/audience/`
- 标签推荐：`src/lib/dmp/tag-catalog/`
- 文档：`docs/dmp/common-custom-crowd-rules.md`

## 2. `template_batch`

输入形态：

- Excel / CSV
- 商品 ID
- 商品名称
- 预设行为组合

核心目标：

- 以批量任务为主
- 复用固定标签或固定逻辑模板
- 创建大批量规则相近的人群包

建议模块边界：

- 解析：`src/lib/dmp/parser/`
- 计划构建：`src/lib/dmp/planning/`
- 示例：`examples/dmp/job.template-*.json`

## 3. `copy_existing_crowd`

输入形态：

- 历史人群包 ID
- 替换参数
- 批量替换表

核心目标：

- 读取历史成功人群包逻辑
- 识别可替换条件
- 进行确认、替换、预览、执行

建议模块边界：

- 预留目录：`src/lib/dmp/crowd-copy/`
- 设计文档：`docs/dmp/copy-existing-crowd-workflow.md`
- 示例：`examples/dmp/job.copy-existing-*.json`

## 交互层边界

飞书卡片流只负责：

- 入口选择
- 候选确认
- 多轮补充输入
- 预览确认
- 执行结果回传

不在飞书层直接承载圈包逻辑细节实现。

对应目录：

- `src/commands/feishu/`
- `src/lib/feishu/bot/`

## 命名约定

为了避免后续文件难以辨认，新增文件建议统一加模式前缀。

配置文件：

- `examples/dmp/job.nl.*.json`
- `examples/dmp/job.template.*.json`
- `examples/dmp/job.copy-existing.*.json`

文档文件：

- `docs/dmp/natural-language-*.md`
- `docs/dmp/template-batch-*.md`
- `docs/dmp/copy-existing-*.md`

运行报告：

- `reports/nl-*`
- `reports/template-*`
- `reports/copy-existing-*`

## 代码组织原则

### 原则 1

模式私有逻辑尽量放到对应模式目录，不要继续塞进通用入口文件里。

### 原则 2

多模式复用能力放在公共层，例如：

- 浏览器会话
- 请求执行
- 标签目录
- 命名缩写
- 人群列表校验

### 原则 3

飞书卡片只保留“交互编排”，真正的业务逻辑解析放回 DMP 业务层。

## 当前建议的下一步目录演进

当 `copy_existing_crowd` 进入实现阶段时，建议新增：

- `src/lib/dmp/crowd-copy/fetch-source-crowd.mjs`
- `src/lib/dmp/crowd-copy/normalize-source-logic.mjs`
- `src/lib/dmp/crowd-copy/extract-replacement-slots.mjs`
- `src/lib/dmp/crowd-copy/apply-replacements.mjs`
- `src/lib/dmp/crowd-copy/build-copy-preview.mjs`

这样可以和现有：

- `src/lib/dmp/audience/`
- `src/lib/dmp/parser/`
- `src/lib/dmp/execution/`

形成比较清晰的三段式分工。
