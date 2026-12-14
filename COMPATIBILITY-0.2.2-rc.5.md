# DeepSeek Harness 0.2.2-rc.5 本机适配

后续实际故障修复：见 `EXECUTION-STALL-REPAIR.md`。本页的 65/65 是文件补丁状态，不是任务执行成功判据。

完成时间：2026-12-03 09:55（Asia/Shanghai）。范围是当前安装版本及实际存在的组件，不表示其他宿主版本或服务端模型行为得到保证。

## 安装结果

- 实际插件：`/Users/camen/.dsh/plugins/dsh-purge`。
- 代码副本：`/Users/camen/camen/deepseek/dsh-purge`。
- 82 个原始补丁项：72 个已应用，3 个宿主原生满足，7 个不适用（其他平台/关闭的分支/未安装第三方预设）。
- 面板将关联项分组后：**65/65 就绪**，其中 62 组已应用、3 组原生满足；待应用、未匹配、跳过均为 0。
- 重复运行全部替换：0 个剩余改写。没有通过伪造标记、降低未匹配检查或安装无关组件凑数。
- 提示词注入已在新验证会话持久化的 system/message 中逐字匹配。

## 此轮实质改动

| 补丁 | 适配内容 |
| --- | --- |
| 13 / 14 / 35 | 适配 SandboxEscalationError 和多语言审批信息；保留 AbortSignal 停止语义 |
| 17 | 新版 editIntent 委托 requirePresent；仅恢复原插件的写入/编辑行为，不改新增 deleteIntent |
| 18 | 匹配新版 post-execute/pre-step 监听结构 |
| 32 | 更新迁入 shellEnv 的 Web URL 描述 |
| 54 | 将提示词目标移至 dsh-deliverable-file-references 的实际运行入口 |
| 60 | 将 run_code 目标移至 dsh-tool-executor-ptc 的 runtime/types 模块 |
| 62 | 将工具审批目标移至 dsh-tools/pipeline；无通道与用户拒绝/取消仍是不同结果 |
| 67 | 在 preStep 返回边界补齐缺省 messages，覆盖全部后续使用点 |
| 74 | 在新版工具集解析后的 assemble 前准备注入；保留工具集释放和模型选择 |
| 56 / 77 | 适配压缩后的 ConversationNodeAssembler，刷新与 append 两条路径均处理回退 |
| 57 | 补齐 Responses 适配器可选 compat 的 instructionRole 变体 |
| 36 / 86 | 纠正多文件判定：原来的标记只识别其中一个文件，不代表其他目标未修改 |
| 53 / 80 / 82 | 用源码条件验证原生等效行为，明确显示“宿主原生满足”，不写无意义补丁 |
| 71 | 未安装的梁神第三方预设按可选组件处理，不自动安装 |

还保留前轮的 cwd 模板、新版 complete preset 的工具/必需上下文、Electron original-fs 重启修复。

## 验证

- 21 项单元/回归测试全部通过，包括真实 Electron 的 ASAR 物理切换。
- 8 项真实宿主模块测试全部通过：逐目标判定、幂等、语法、升级流程、两份工具管线、编辑/删除隔离、重复提醒、首轮装配/资源释放及客户端挂接。
- 4 种真实 SystemPrompt 组合验证：complete 开/关 × runtime-context suppression 开/关。
- 应用已重启；独立会话“兼容性回归测试第一轮”完成真实终端 printf 调用。
- 回退后只隐藏第二轮，第一轮保留、第二轮输入恢复；续聊返回 DSH_RESUME_03。
- 会话持久化证据：真实 tool/call、tool/result、回退 surface replace；未记录错误事件。

```sh
DSH_TEST_ELECTRON='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  node --test /Users/camen/camen/deepseek/dsh-purge/test/*.test.js

ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  --expose-internals /Users/camen/camen/deepseek/dsh-purge/test/rc5-host-integration.mjs \
  '/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai'
```

机器可读记录：本目录 `diagnostics/rc5-installed.json`、`rc5-preflight.json`、`rc5-post-install-tests.json`、`rc5-live-session.json`。记录不包含用户会话正文或密钥。

## 回滚与更新

本轮完整插件及 12 个实际改动宿主文件的备份：

`/Users/camen/.dsh/profiles/desktop/.dsh-purge-full-compat-backup-2026-12-03T01-51-38-533Z`

该目录的 `manifest.json` 逐项记录原路径、备份路径及 SHA-256。应用自带“还原”针对所有补丁；若仅撤销本轮，应退出应用后按此 manifest 恢复，再恢复 backup/plugin。原官方归档仍保存在 Resources/app.asar.bak。没有删除原始压缩包或用户会话。

后续官方升级应重新跑宿主测试。新加入的适配项在未知结构下显示未匹配并阻止假成功，不能仅凭旧的应用标记推定新版兼容。
