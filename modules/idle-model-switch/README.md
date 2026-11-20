# Idle model switch

A model selected on an idle session takes effect in that session's next
compaction, not only in its next message.

## Why a plugin

DSH routes a compaction summary to the route that produced the latest assistant
message. A model selected while the session is idle is recorded but unused until
a request carries it, so a compaction started in between — `/compact` on a
finished session, for example — still runs on the previous model.

This plugin swaps the route of a compaction request for the unused selection
when the session is idle, so one switch is enough.

## Behaviour

- A compaction request from an idle session whose model selection has not been
  used yet runs on that selection.
- Compaction inside a turn keeps the route that produced the conversation: a
  step-boundary, model-switch, or context-overflow compaction runs while the
  agent is busy, and the newly selected model may not accept the history being
  summarized.
- A session with no unused selection is left untouched, including the case where
  the selection was changed back to the route the last request used.
- The recorded summary names the model that produced it.

## Limitations

- The switch reaches compaction requests only. Ordinary conversation requests
  already use a pending selection, so nothing changes there.
- Requires the `modelSelection` session projection published by the agent loop;
  without it the plugin does nothing.
