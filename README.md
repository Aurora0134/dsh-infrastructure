# dsh-network-recovery

Keeps a model request waiting through a network outage, then retries the same step as soon as the network returns. The turn stays open: no new message, no new turn, no lost tool results.

Status: project skeleton. The plugin row installs but has no behaviour yet.

## Install

```bash
dsh plugin install /absolute/path/to/dsh-network-recovery
```

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Master switch |
| `probeUrls` | `{}` | Provider to probe URL; without it only device signals decide |
| `probeTimeoutMs` | `15000` | One probe timeout |
| `maxOfflineWaitMs` | `21600000` | Longest single offline wait |
| `maxCongestedWaitMs` | `900000` | Longest wait when only the runtime's own transport is congested |
| `pollMaxMs` | `30000` | Probe backoff ceiling |

## License

MIT
