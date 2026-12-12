# DSH infrastructure tools

[简体中文](README.zh.md)

A DeepSeek Harness bundle that brings together focused enhancements for sessions, subagents, teams, and command execution.

## Install

In DeepSeek Harness 0.2.2-rc.5, open **Plugins → Add plugin → Install third-party plugin** and enter `@aurora0/dsh-infrastructure-optimization`. If you have a standalone release of any included enhancement, including session rollback or live subagent model choices, or an earlier merged bundle installed, disable the entire old bundle in **Plugins** before installing this bundle. The old configuration is unloaded only after the whole bundle is disabled. After installation, use this bundle’s details page to configure each setting.

## Modules

| Setting | What changes |
| --- | --- |
| Creator mode overlay | Adds a Creator toggle beside the session mode control. Turning it off hides the toggle without preventing existing Creator sessions from opening. |
| Subagent model switching | Adds model selection to continuable subagent composers; a new selection applies to the next request. |
| Direct command execution | Runs `bash` and `pwsh` with your OS account's permissions, without OS shell confinement. |
| Use the selected model for idle compaction | Uses a pending model selection when an idle session is compacted; compaction during a turn follows DSH's normal behavior. |
| Remove team members | Lets the team lead remove an idle teammate. |
| Session rollback | Rolls back to a selected user message, removes that message and later conversation, and restores supported file changes. |
| Live subagent model choice | Applies saved subagent model-selection settings to open conversations immediately, without creating a new session. |
| Network recovery | Keeps a model request waiting when the network or a gateway stops it being answered, and retries the same step once the connection returns. |

## Use

Open the bundle's settings to enable or disable each enhancement independently. The module descriptions above summarize the effect of enabling each setting.

Session rollback is available for an eligible open session with no active turn. File changes made through supported DSH file operations can be restored; changes made through shell commands or external applications are outside its recovery scope. After a rollback, work continues in a new session and the original session remains archived.

Network recovery applies when a request fails without an answer, or when a gateway in front of the provider answers 502, 503 or 504. The wait is bounded: six hours while the device has no routable network interface, fifteen minutes while it is online but the endpoint does not answer. Waiting does not consume the retry budget, and the step is resent as soon as the connection returns. While waiting, a status line above the composer reports the wait. A turn that already ended is not revived, and a wait does not survive a restart. This bundle configures no probe endpoint, so each retry is a real model request.

## Command execution and approvals

Direct commands can read or modify anything your OS account can access and do not use the OS shell sandbox. The default policy asks for approval for all commands in read-only sessions and for recognized risky commands in workspace-write sessions. It does not prompt in full-access sessions. A rejected or unavailable approval blocks that command. Pattern checks cannot recognize every potentially harmful command. Turn off **Direct command execution** when you need OS-enforced confinement. File tools and `run_code` keep their own permission behavior.

## License

[MIT](LICENSE).
