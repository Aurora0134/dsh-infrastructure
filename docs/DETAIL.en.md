# Live subagent model selection

The selectable models under Settings → Subagents → Model selection are an authorization record per conversation: a new conversation copies the settings of that moment, a subagent conversation copies the record of its parent, and nothing is written when the parent has no record. This plugin makes the record follow the settings.

## What it does

- Add or remove models and save; open conversations then use the new list on their next delegation, with no new conversation needed.
- After model selection is turned on, conversations that never had a record receive the current list too.
- Turning model selection off takes effect immediately and behaves as if the feature had never been on: a subagent may only reuse the calling agent's own route, and naming any other model is refused.
- Subagent conversations are included, so nested delegation follows too.
- A resumed conversation catches up if the settings changed.

## Usage

Install and enable; there is nothing to configure. Saving the settings applies them at once: no conversation restart and no extra confirmation.

Each affected conversation records the new authorization in its own log — the carrier the host already uses for this decision. The plugin keeps that carrier instead of rewriting the delegation tool or bypassing the authorization check.

## Limitations

- It relies on an internal projection fold that is not a public interface. If a DSH upgrade changes its shape, the plugin falls back to host behaviour (new conversations only) and says so in the host log; it does not silently change conversations.
- The takeover covers the current projection unit only. If the host releases and rebuilds that unit, the next settings save or new agent takes it over again; until then the host rule applies.
- Conversations that are not loaded in memory are outside the scan; they catch up when resumed.
- The folded value is persisted with the conversation in the host projection cache, so a process restoring from that cache sees the value folded at that time. A process without this plugin that has no usable cache row refolds from the beginning, which yields the first authorization record.
- Edits that leave the folded list unchanged do not append new records, so repeated saves do not accumulate log entries.
- Disabling or removing the plugin only returns the fold rule to the host; the authorizations it wrote stay in the conversation log, and a refold from the log follows the first record again.
