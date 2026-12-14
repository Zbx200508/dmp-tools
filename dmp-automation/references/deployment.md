# 安装与启动

目标是 Windows 的 Codex 本地 skill。将整个 dmp-automation 文件夹复制到用户的 Codex skills 目录，默认是 %USERPROFILE%\.codex\skills；设置了 CODEX_HOME 时使用其 skills 子目录。不能只复制 SKILL.md，runtime 和依赖也是必要内容。已有同名目录时按下述备份流程升级。

GitHub 源码包不包含 `node_modules`。先安装 Node.js 20+ 和 npm，在本目录 `runtime` 执行 `npm ci --no-audit --no-fund`，再复制整个文件夹，包含新生成的 `runtime/node_modules`。scripts/run.ps1 优先使用 PATH 中的 Node，其次使用 Codex 常见 bundled runtime；仅有 bundled Node 而没有 npm 时仍需安装完整 Node.js。无需另配 LLM API。

安装完整性先用 `scripts/run.ps1 health --offline` 检查；此命令只检查本地依赖和标签目录，不连接 Chrome 或达摩盘。执行线上任务前再用不带 `--offline` 的 health 核实登录账号。

安装后开启新对话并调用 $dmp-automation。如未发现，刷新 skills 或重新打开 Codex 后在新对话使用。不要承诺当前已开启对话会即时加载新技能。

升级已有同名 skill 时，先把旧目录完整备份到 skill 目录之外，再以发布包替换。备份完成并通过校验后才删除或替换旧目录；备份不放入 skills 发现目录，也不放进发布包。

运行 scripts/start-chrome.ps1 会在未检测到现有 CDP 时启动独立 Chrome profile；随后由用户打开 Chrome 并登录，不自动登录。也可使用 -PrintCmd 只打印 CMD 命令。程序不会修改默认 Chrome profile、虚拟网卡或代理。

Chrome 调试口 9222 关闭时，离线功能和 skill 安装仍可验证，线上抓取不可验证。普通 Chrome 登录与独立调试 profile 的登录互相独立，必须由使用者在对应浏览器登录具有权限的达摩盘店铺。

本发布包没有用户浏览器目录、诊断报告或旧任务结果。退出 Chrome 登录不会自动清除磁盘上的旧请求文件，因此分发时使用明确清单打包，而不是复制整个旧安装目录。
