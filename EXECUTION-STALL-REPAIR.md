# “只确认执行 / 空白却显示完成”修复

日期：2026-12-03（Asia/Shanghai）。适用宿主：0.2.2-rc.5。

## 已确认的故障

原故障会话的最近响应包含 `reasoning`，没有 `text` 或 `tool-call`，流终止原因为 `stop`。宿主 `Agent.turn/step` 在没有工具调用时直接返回 `completed`，因此界面可以显示“已完成”，实际上没有交付正文或执行动作。此前的补丁计数和新会话连通性测试未覆盖这一情况。

这证明了本地漏检；模型为何返回空正文尚未确定，不能把补丁计数等同于模型一定完成任务。

## 本次修复

- 新增 `lib/completion-guard.js`，使用宿主原生 `session/event` 和 `agent/turn-stopping` 接口，不再追加权限或沙箱改动。
- 仅对正常 `stop` 结束的空正文，以及保守匹配的“好，执行”等短确认触发恢复。正常回答、明确受阻说明、工具调用、用户指定的短回复不触发。
- 在同一轮的 `next-step` 排队，最多恢复两次，没有空闲定时器，不抢用户新输入、不跨轮无限续跑。
- 恢复指令明确要求不要重复已成功操作；没有直接重放工具调用。
- 仍然无交付时抛出 `DSH_INCOMPLETE_RESPONSE`，由宿主显示错误，不再计作完成。旧自动续跑功能也识别此终止条件。
- 尊重用户停止、取消、显式不回复以及关闭自动重试的设置。

## 验证边界与结果

1. 34 项单元/回归测试通过，无跳过。
2. 实际安装宿主的 `turn()` 方法：空响应恢复、短确认恢复、连续失败有界停止、正常工具不重放，4 项通过。响应由测试桩提供，不消耗模型请求。
3. 实际 Cordis 和 SessionStore：真实事件投递、恢复消息排队及宿主消息格式校验通过。
4. 重启后的真实新会话：终端独占创建随机字符串文件，读取工具读回，最终正文与磁盘文件一致，恰好 2 个工具调用、2 个结果。
5. 原故障长会话的独立分支也完成同样验证；原会话保留。分支名：`长会话执行链诊断（原会话保留）`。未继续历史任务或连接其设备。

两次线上诊断均直接成功，没有触发恢复；恢复分支由上述确定性宿主测试验证。没有据此宣称所有模型行为或原历史任务已验证。

实际文件：
- `/private/tmp/dsh-completion-live-20261203-1014.txt`
- `/private/tmp/dsh-completion-long-20261203-1014.txt`

机器记录：`diagnostics/completion-repair-20261203.json`。不包含原会话正文、推理内容或凭据。

## 安装与回滚

安装目录：`/Users/camen/.dsh/plugins/dsh-purge`。

本次备份：`/Users/camen/.dsh/profiles/desktop/.dsh-purge-completion-backup-20261203T021308Z`，包含被替换文件和 manifest。宿主补丁仍是 65/65；本次是插件运行时修复，不靠新增计数表示成功。

验证命令：

```sh
DSH_TEST_ELECTRON='/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' node --test test/*.test.js
node test/completion-host-integration.mjs '/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh-agent-loop/lib/index.js'
ELECTRON_RUN_AS_NODE=1 '/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness' --expose-internals test/completion-events-integration.mjs '/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai/dsh-agent-loop/lib/index.js'
```
