# 通用原生进度窗口

Windows PowerShell + .NET Framework WinForms，C#源码在本机编译加载。不依赖HTML、WebView、HTTP服务或浏览器。每秒读取`%LOCALAPPDATA%/AI-Task-Progress/tasks`，关闭后业务继续运行。`AI_PROGRESS_HOME`可改变目录。

启动：`powershell -NoProfile -ExecutionPolicy Bypass -STA -File Open-Progress.ps1`。只显示名称、进度、通俗状态；多任务通过下拉框切换。业务数据和原始错误由AI在各工具自己的任务目录排查。

Node工具调用`publishProgress`，传id/title/tool/status/completed/total/message，状态为queued/running/waiting/paused/needs_attention/completed。应在开始、单元完成、暂停、异常及结束时发布；调用者必须提供通俗message而非原始异常。其他语言也可按progress.mjs输出的version=1结构原子写JSON。

旧工具可使用`node watch.mjs ABSOLUTE_CONFIG`只读适配检查点。配置含id/title/tool/source及mapping：statusPath、statusMap、itemsPath、itemStatusPath、doneStatuses；或completedPath/totalPath。字段映射必须按实际工具语义确认，不将“已提交报告”算作“已取数完成”。适配器是后台进度桥，不会执行、恢复或修改业务任务。本版未自动接入策略中心和竞争态势的所有历史脚本。
