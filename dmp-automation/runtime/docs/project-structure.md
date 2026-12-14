# 工程结构说明

## 目录分层

### `src/commands/dmp/`

放命令入口，只负责把 CLI 参数转给圈包流程或标签分析流程。

### `src/lib/dmp/`

放 DMP 核心能力，按职责分为：

- `audience/`
- `capture/`
- `config/`
- `execution/`
- `naming/`
- `parser/`
- `planning/`
- `report/`
- `tag-analysis/`
- `tag-catalog/`

其中 `tag-analysis/` 建议继续细分为：

- `perspective/`
- `portrait/`
- `reporting/`

### `src/commands/feishu/`

放飞书卡片确认流的启动入口。

### `src/lib/feishu/bot/`

放飞书卡片流的核心能力，当前包括：

- 消息意图识别
- 会话状态持久化
- 卡片构建
- 卡片回调处理
- `lark-cli` 消息发送与事件消费

### `examples/dmp/`

圈包流程和标签分析流程用的本地示例配置。

### `examples/feishu/`

飞书 bot 的本地示例配置。

### `docs/dmp/`

圈包流程设计、标签标准化、标签分析、浏览器捕获说明。

### `docs/feishu/`

飞书卡片确认流的接入说明。

## 管理原则

1. 圈包执行逻辑和标签分析逻辑都只放在 `src/lib/dmp/`，不要混入飞书交互代码。
2. 飞书卡片只负责“信息确认、预览、触发”，不要把 DMP 请求拼装逻辑复制一份过去。
3. 任何跨流程复用的能力，优先沉到公共层或 `src/lib/dmp/`，不要在两个流程里各写一份。
