# 保留的原工具

runtime 是完整原程序的独立副本，src/scripts/docs 中原代码均保留；合并来源、保留范围和兼容改动见 [references/preservation-manifest.md](preservation-manifest.md)。升级已有安装时先在 skill 目录之外建立完整备份。

scripts/legacy.mjs 转发原 CLI 并自动将 cwd 设置为本 skill 的 runtime。参数用数组传递或逐项引用，不拼接用户文本为 shell 代码。先读 runtime/src/cli.mjs 及对应 runtime/docs 文档确认选项。

保留的 CLI 命令：doctor、capture-tags、normalize-tags、hydrate-tag-details、suggest-tags、resolve-query、read-crowd、plan、run、tag-analysis、tag-analysis-report、competitive、competitive-report、lark-bot。万相与历史人群复刻的源模块和原脚本也保留；不是全部都具有独立 CLI 命令，请按原文档调用。不能将 CLI run 当作所有模块的统一执行器。

原 doctor 只输出基本路径；完整新检查用 workflow.mjs health。旧文档的 /Users/... 和 D:/... 绝对路径只是作者环境，替换成本机已验证路径。标签目录在 runtime/catalog/tags/live-2026-06-02。配置中的输出建议绝对路径；新任务数据始终存储在 skill 外。

原 MCP server 仍在 runtime/src/mcp-server.mjs，保留八个工具，新副本兼容按行 JSON 和旧 Content-Length 输入并修正 URL 路径转换。skill 可直接调用 CLI，不要求注册 MCP。不覆盖用户原 MCP 配置。

Codex 负责本 skill 的语言理解，不要求配置额外 LLM API。原有 LLM、飞书等可选集成代码完整保留，其独立外部服务若用户明确使用，仍需用户自己的相应配置，不能宣称所有可选外部集成都无需凭证。

分发时不附带历史报告、浏览器 profile、请求 token 和客户任务配置。用于标签解析的必要通用标签定义随包保留。发现某模块依赖账户采集数据时，使用本人登录现场重新采集并保存在工作输出目录，不从旧账户复制会话。
