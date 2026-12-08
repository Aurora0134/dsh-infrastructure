# Live subagent allowlist

The subagent model allowlist in settings is an authorization record per conversation: a conversation copies the list when it is created, and later edits only affect new conversations. This plugin makes the record follow the settings.

## What it does

- Add or remove selectable models, save, and open conversations use the new list on their next delegation.
- Turning model selection off takes effect immediately: open conversations fall back to the calling agent's own route.
- Subagent conversations are included, so nested delegation follows too.
- Resuming an older conversation catches it up.

## Usage

Install and enable; there is nothing to configure. The moment of effect is the moment you save the settings. No restart and no extra confirmation step.

Each affected conversation records the new authorization in its own log — the carrier the host already uses for this decision. The plugin keeps that carrier instead of rewriting the delegation tool or bypassing the authorization check.

## Limitations

- It relies on an internal projection fold that is not a public interface. If a DSH upgrade changes its shape, the plugin falls back to host behaviour (new conversations only) and says so in the host log; it does not silently change conversations.
- Conversations that are not loaded in memory are outside the scan; they catch up when resumed.
- Immediacy applies inside the process that runs this plugin. Another process without it reads the first recorded record.
- Edits that leave the folded list unchanged do not append new records, so repeated saves do not accumulate log entries.
