# DSH infrastructure tools

[简体中文](README.zh.md)

A DeepSeek Harness bundle with five independent enhancements for sessions and command execution.

## Install

In DeepSeek Harness 0.2.2-rc.5, open **Plugins → Add plugin → Install third-party plugin** and enter `@aurora0/dsh-infrastructure-optimization`. If you have any standalone predecessor or the earlier merged bundle installed, disable each old bundle in **Plugins** before installing this one. Disable the entire bundle so its configuration is unloaded. Use the bundle's detail page to change individual settings. All five are on by default.

| Setting | What changes |
| --- | --- |
| Creator mode overlay | Adds a Creator toggle alongside the session mode control. Turning it off removes the overlay while keeping existing Creator sessions openable. |
| Subagent model switching | Adds model selection to the composer of continuable subagents. A new selection applies to the next request; turning the feature off does not clear saved selections. |
| Direct command execution | Runs `bash` and `pwsh` at your user privileges without the OS shell sandbox. Turning it off restores DSH's native command confinement and escalation controls. |
| Use the selected model for idle compaction | Uses a pending model selection for an idle session's compaction. Compaction during a turn uses DSH's normal route. |
| Remove team members | Lets the team lead remove an idle teammate. Turning the feature off stops new removals and retains previous removals. |

## Command execution and approvals

Direct commands can read or modify anything your OS account can access. The default policy asks for approval for all commands in read-only sessions and for recognized risky commands in workspace-write sessions. It does not prompt in full-access sessions. A rejected or unavailable approval blocks that command. Pattern checks cannot recognize every potentially harmful command. Turn off **Direct command execution** when you need OS-enforced confinement. File tools and `run_code` keep their own permission behavior.

## License

[MIT](LICENSE). The Git history includes the five standalone predecessors.
