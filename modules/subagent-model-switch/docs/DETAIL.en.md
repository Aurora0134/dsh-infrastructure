# Subagent model switch

This plugin gives a subagent conversation the same model selector as the main session in its composer: grouped providers, fuzzy search, and reasoning-effort levels included.

## What it does

- **Switch the model inside a subagent conversation**: open a subagent conversation and its composer shows the familiar model selector. The choice is recorded on that subagent conversation alone and applies from its next model request.
- **Immediate reflection**: after a successful switch the selector shows the new choice at once, without a refresh.
- **Main sessions untouched**: the plugin is fully transparent to the main session's selector; everything looks and behaves as before.

## How to use

No configuration is needed after installation. Open any subagent conversation and pick a model from the selector at the lower left of the composer.

## Limits

- A switch applies from the next model request; a turn already in progress is not interrupted.
- While the conversation is in use (for example during a running turn), a switch is refused with an in-use notice; try again later.
- Subagents have no /model command; only you can switch a subagent's model from the interface, never the subagent itself.
- The switch does not write the global default model: new sessions keep their configured default.
