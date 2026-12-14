# 飞书 Bot 接入说明

## 目标

这一版先把 3 条链路打通：

1. 飞书消息 -> 标签推荐卡片
2. 卡片点击 -> 标签确认 / 圈包解析
3. 飞书消息 -> 本地配置预览 / 执行现有 DMP 批量圈包链路

## 当前推荐架构

- 消息接收：`lark-cli event consume im.message.receive_v1 --as bot`
- 卡片发送：`lark-cli im +messages-send --as bot --msg-type interactive`
- 卡片回调：本地 HTTP 服务
- DMP 执行：复用现有 `node ./src/cli.mjs run --config ...`

这个组合的好处是：

- 不需要先把飞书消息事件暴露成公网 webhook
- 你现有的 `lark-cli` 配置可以直接复用
- DMP 圈包核心逻辑仍在当前仓库里统一维护

## 新版卡片回传交互模式

工程现已预留新版长连接模式，可切换为：

- `bot.messageSource = "channel_sdk"`
- `bot.interactionSource = "channel_sdk"`

这时项目会改用官方 `@larksuiteoapi/node-sdk` 的 `Channel` WebSocket 长连接来接：

- `im.message.receive_v1`
- `card.action.trigger`

需要提供：

```bash
export FEISHU_APP_ID="你的 app_id"
export FEISHU_APP_SECRET="你的 app_secret"
```

如果你希望直接把凭据写进工程里的本地配置文件，也可以把
`feishu.appId` 和 `feishu.appSecret` 写入 `examples/feishu/bot.config.local.json`。
后续其他人复用这个工程时，只需要替换成他们自己的应用凭据即可。

检查当前环境：

```bash
node ./src/cli.mjs lark-bot \
  --config examples/feishu/bot.config.example.json \
  --print-channel-env
```

## 本地配置文件

复制并修改：

```bash
cp examples/feishu/bot.config.example.json examples/feishu/bot.config.local.json
```

如果当前工程只在本地团队环境中使用，也可以直接把 `appId/appSecret`
写进 `examples/feishu/bot.config.local.json`，但共享给其他人前应先替换成对方自己的值。

关键字段：

- `bot.listenPort`
  - 本地回调监听端口
- `bot.callbackPath`
  - 飞书卡片回调路径
- `bot.eventPath`
  - 预留给未来 webhook 事件模式
- `dmp.catalogFile`
  - 标签标准库
- `dmp.defaultConfigPath`
  - 你想让 bot 可直接执行的默认配置文件
- `dmp.defaultCdpUrl`
  - 已登录淘宝 DMP 的 Chrome 调试地址

## 飞书开发者后台需要配置的内容

### 1. 机器人能力

确保应用已开启机器人能力，并允许机器人出现在你要测试的会话里。

### 2. 权限

至少需要：

- `im:message.p2p_msg:readonly`
- `im:message:send_as_bot`

如果后续要扩展上传附件、下载表格，再继续补对应文件权限。

### 3. 事件订阅

开启事件：

- `im.message.receive_v1`

当前默认模式下，消息事件由 `lark-cli event consume` 本地消费，不强依赖公网 webhook。

### 4. 卡片回调地址

卡片按钮点击需要一个公网可访问的回调 URL。

假设：

- 本地端口：`8787`
- 卡片路径：`/webhook/feishu/cards`
- 你的公网域名：`https://bot.example.com`

则在飞书后台填写：

```text
https://bot.example.com/webhook/feishu/cards
```

如果你后续切到纯 webhook 事件模式，再把事件地址指向：

```text
https://bot.example.com/webhook/feishu/events
```

### 5. 校验 Token

如果你在飞书后台填写了 callback token，把它放到环境变量：

```bash
export FEISHU_CALLBACK_TOKEN="your-token"
```

当前代码已支持 challenge 回包和可选 token 校验。

## 运行前置条件

### 1. Chrome 已登录 DMP

并已通过远程调试启动。现有仓库可直接复用：

```bash
./scripts/start-debug-chrome.sh
```

### 2. `lark-cli` 在当前环境可读到 app 配置

如果你看到：

```text
keychain Get failed: keychain not initialized
```

说明当前 sandbox 进程拿不到 macOS Keychain。需要在一个可访问钥匙串的终端中执行一次：

```bash
lark-cli config keychain-downgrade
```

做完后，当前自动化环境通常就能正常使用 bot 身份了。

## 本地验证

先不接飞书，直接预览卡片：

```bash
node ./src/cli.mjs lark-bot \
  --config examples/feishu/bot.config.example.json \
  --preview-message "解析圈包 保健品品类里的维生素关键词，近90天搜索"
```

预览执行配置卡片：

```bash
node ./src/cli.mjs lark-bot \
  --config examples/feishu/bot.config.example.json \
  --preview-message "执行配置 examples/dmp/job.local.demo.json"
```

## 正式启动

```bash
node ./src/cli.mjs lark-bot --config examples/feishu/bot.config.local.json
```

启动后会做两件事：

1. 在旧模式下：打开本地 HTTP 回调服务，并启动 `lark-cli event consume`
2. 在新版 `channel_sdk` 模式下：直接建立官方 SDK 长连接，同时接消息与卡片点击回传

## 当前支持的飞书消息格式

- `帮助`
- `推荐标签 同行宝贝 搜索 90天`
- `解析圈包 保健品品类里的维生素关键词，近90天搜索`
- `执行配置 examples/dmp/job.local.demo.json`

## 当前卡片流程补充

对于 `执行配置 ...` 这条批量建包链路，当前卡片流程已经扩展为：

1. `配置预览`
   - 展示商品数 / 人群包数 / 圈包逻辑
   - 展示 `分析目标`
   - 支持点击 `修改分析目标`
2. `执行完成`
   - 展示创建结果 / 校验结果
   - 展示可获取画像的人群包预览
   - 默认原则：
     - `全量获取画像` = 本次已完成人群包全部纳入
     - `选择部分获取画像` = 只纳入本次筛选命中的人群包
     - 两种模式最终都只输出 `1 份` 对应人群包数量的画像 Excel 集合
   - 支持：
     - `全量获取画像`
     - `选择部分获取画像`
     - `暂不获取画像`
3. `选择部分获取画像`
   - 通过文本轻量筛选
   - 当前支持：
     - `序号：1,3,5`
     - `关键词：Swisse`
     - `排除关键词：购买`
4. `画像整合完成`
   - 回传画像抓取结果卡片
   - 在支持文件发送的通道下，自动回传 `1 份画像 Excel 集合`
   - 这份集合里包含本次实际抓取到的全部目标人群包

这样可以把：

- 批量圈包执行
- 分析目标补充
- 画像批量抓取
- Excel 整合导出

尽量串成一条连续工作流。

## 当前版本边界

- 已支持：卡片式标签候选确认
- 已支持：配置文件驱动的现有批量圈包执行
- 已支持：本地会话状态持久化到 `state/lark-bot/`
- 暂未支持：飞书上传 Excel 后自动下载并直接执行
- 暂未支持：多条件交并差在卡片里逐步编辑
- 暂未支持：更多动态搜索标签 resolver 的逐类 UI 适配

## 下一步建议

优先继续做这 3 件事：

1. 把“飞书上传 Excel -> 下载附件 -> 生成临时 config -> 执行”接上
2. 把“多条件交 / 差”的每个条件块也做成单独卡片确认
3. 为常用标签库和历史命中率做人工确认反馈闭环
