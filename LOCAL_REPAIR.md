# 本机兼容修复记录

最新状态：已完成当前 0.2.2-rc.5 的逐目标适配，详见 `COMPATIBILITY-0.2.2-rc.5.md`。当前面板 65/65 就绪，72 个原始补丁已应用、3 个原生满足、7 个不适用；无待应用、未匹配或跳过。以下保留最初重装阶段的记录。

- 插件：dsh-purge 1.1.71，来自 `/Users/camen/Downloads/dsh-purge-master.zip`。
- 宿主：DeepSeek Harness 0.2.2-rc.5。
- 开发副本：`/Users/camen/camen/deepseek/dsh-purge`。
- 实际安装：`/Users/camen/.dsh/plugins/dsh-purge`，desktop profile 通过本地 link 引用；不是指向开发目录的悬空链接。

## 修复

1. 新宿主只注册 provider/model，不再把未注册的 `{{cwd}}` 加入 persona suffix；保留宿主的 `working-directory:current` 上下文。旧宿主注册 cwd 时仍兼容。
2. 补丁 40 兼容 0.2.2 的新返回结构：仅替换 complete preset 的 sections 选择，保留 tools 及 requiredContexts 过滤逻辑。旧版整块匹配遗漏了新结构，导致“清洗没有写进全部宿主，已取消重启”。
3. 重启 helper 在 Electron 下改用 `original-fs`：普通 fs 会把 `app.asar` 判为目录，原 helper 因而跳过归档切换，造成“重启了但仍加载旧包”。修复保持 helper 可独立复制到临时目录运行。
4. 未修改重启检查逻辑、未伪造已应用标记。

## 验证

```sh
DSH_TEST_ELECTRON='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  node --test /Users/camen/camen/deepseek/dsh-purge/test/*.test.js

ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' \
  --expose-internals \
  /Users/camen/camen/deepseek/dsh-purge/test/host-integration.mjs \
  '/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh-system-prompt/lib/index.js'
```

回归测试 15/15，通过，包括真实 Electron 子进程中的 ASAR 切换测试。真实宿主模块的 complete 开/关 × runtime context suppression 开/关，共 4 组 assembly/render 测试通过。测试只在临时目录处理宿主模块，不修改应用包。

## 部署进度

兼容代码已同步到实际安装目录。macOS 曾拒绝终端直接写应用包（EPERM）；随后经用户确认，通过应用自身完成补丁应用和重启。

- 2026-12-03 09:20（Asia/Shanghai）：重启日志确认原归档已移到 `/Applications/DeepSeek Harness.app/Contents/Resources/app.asar.bak`，应用从修复后的 app 目录启动。
- 宿主检查：`hostWritten=true`，补丁 40 为 `applied`，`pending=[]`，`sealed=false`。
- 应用界面显示“已完成”，不再出现“清洗没有写进全部宿主”。
- 独立会话“重装连通性测试”收到“重装验证通过”。
- 重启后，轨迹确认 bash 实际执行 `printf 'DSH_PURGE_TOOL_OK\n'`，结果为 `DSH_PURGE_TOOL_OK`；不是只检查模型的文字回复。
- 最初重装阶段曾有 16 项跳过、6 项不适用及 1 项未安装的 LIANGSHEN_IDENTITY_LINE；该历史状态已被后续完整适配结果取代。

备份位置：`/Users/camen/.dsh/profiles/desktop/.dsh-purge-reinstall-backup-20261203`；单文件修复前备份位于同目录的 `.dsh-purge-repair-backup-*` 和 `.dsh-purge-restart-backup-*`。原始 zip 保持不变。
