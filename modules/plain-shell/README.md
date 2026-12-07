# dsh-plain-shell

DSH 插件（bundle）：把内置的受限 shell 执行器换成官方直连执行器——bash/pwsh 命令以全新非交互进程、当前用户权限直接执行，不再为 shell 命令写入低完整性标签或 ACL 授权痕迹；另配一道与会话模式联动的逐条审批闸，替代原操作系统级强制作为命令边界。

对应 kimi-code / zcode 的「无 OS 沙箱 + 审批式边界」路线，按 DSH 的组合方言与工具管线契约实现。

## 行为

- **执行器替换**：组合补丁插入 dsh-pwsh-local / dsh-bash-local，接管主域 shell 服务；原受限执行器迁入隔离旁路域仅供模式切换器读取。bash/pwsh 工具自动对接直连执行器；工具描述中的 Windows 沙箱条款与 sandbox_permissions 升权字段随执行器身份自动消失，无需模型面干预。
- **审批闸**：插件监听 tools/pre-execute，按会话文件策略模式决定：
  - danger-full-access：直接放行；
  - read-only：每条命令先问；
  - workspace-write：命中危险模式（递归删除、格式化、磁盘与引导变更等）先问，其余直接执行。
  「先问」返回 ask 决策，由 DSH 工具管线经 ctx.approval 弹出既有批准卡；用户拒绝或无可用应答通道即拒绝该调用（失败关闭）。
- **模式切换器无损**：permission 行（GUI 模式切换器的服务端）构造时要求 ctx.shell 为受限执行器。本 bundle 给 pwsh-sandbox、bash-sandbox、permission 三个基础行统一加上 shell: dsh-plain-shell-confining 的隔离标签：loader 的 provision 迁移逻辑把受限执行器的 shell 服务键原地迁入该旁路域，permission 服务在那里继续读到「会受限」的执行器身份；bash/pwsh 工具在主域对接新插入的直连执行器。不禁用任何基础行，增量应用时没有 dispose 竞态；受限执行器从不被执行调用，不产生任何 ACL 或完整性副作用。
- **文件工具不变**：write / edit 等继续按会话模式走进程内门禁（read-only 只读、workspace-write 限工作区）。
- **run_code 不变**：程序传输保持自身沙箱语义——workspace-write 下仍受限运行，其写入工作区时仍会留下 DSH 授权 ACE；需要完全无痕时改用 shell 工具执行等效命令，或将模式切到 danger-full-access。
- **提示词**：bash/pwsh 可见时追加一段引导（直连执行、遭拒后换路径、文件工具与 run_code 语义不变）；不可见时不占上下文。

## 配置

在 profile 的 cordis.patch.yml（或插件页）覆盖本行即可：

```yaml
- id: plain-shell-gate
  name: dsh-plain-shell
  config:
    gate: auto          # auto | ask-all | off
    dangerousPatterns:  # 省略用内置默认；给出则整体替换
      - '\brm\s+(-[a-z]*r|-[a-z]*f)'
```

## 回滚

在插件页禁用或移除本 bundle，重启后恢复内置受限执行器。历史遗留的授权 ACE 可用 DSH 的沙箱诊断技能清理。

## 验证

```
node --check index.js
```

安装后开新会话：bash/pwsh 工具不再带 sandbox_permissions 字段；workspace-write 下普通命令直接执行、危险命令弹批准卡；模式切换器照常可用。

## 已知边界

- run_code 的沙箱行为未变（见上）。
- 危险命令识别是静态正则，无法语义级判定；模式列表可整体替换。
- 审批策略为 never 的会话中 ask 会失败关闭；闸在 danger 模式本就放行，不受影响。

## 版本控制

本仓库为本地个人项目：仅本地 git 版本控制，不设远端。
