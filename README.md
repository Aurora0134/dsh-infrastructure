# dsh-network-recovery

A model request that fails because the device lost its network is kept waiting inside the agent loop instead of ending the turn. The network coming back retries the same step at once: no new message, no new turn, no lost tool results.

While the wait lasts, a status line above the composer says the task will continue on its own.

## What it owns

Two shapes of failure:

- **No answer** — the request never reached the provider, or it timed out.
- **Gateway** — a proxy or aggregator in front of the provider answered 502, 503 or 504, which means no working upstream saw the request. This is the shape most shared provider setups report an upstream outage as.

Every other failure — authentication, quota, rate limit, content policy, plain 4xx and 5xx — is handed back to the retry policy untouched.

Before waiting, the plugin checks whether the provider answers at all. If it does, the failure is the endpoint's, not the network's, and the retry policy keeps it. The check goes through the same `fetch` the model requests use, so it takes their route: system proxy, VPN, and all.

## How long it waits

| Verdict | Meaning | Limit |
| --- | --- | --- |
| Offline | The device has no routable interface | 6 hours |
| Congested | The device is online, the endpoint does not answer | 15 minutes |

The window is measured on the wall clock, so a sleeping device does not spend it. Checking backs off from one second to thirty. Waiting costs no retry attempt and no retry budget: when the network returns, the request is retried as if it had just been sent.

Without a probe URL the plugin waits by retrying: the next attempt is the only check it has, spaced by the same backoff. Each attempt is a real model request, so a long wait costs requests — configure a probe URL to make the check cheap.

## What it does not do

It does not revive a turn that already ended, and it does not resume a turn across a restart — DeepSeek Harness closes a dangling turn when the process comes back, and this plugin adds no path around that.

## Install

```bash
dsh plugin install /absolute/path/to/dsh-network-recovery
```

## Configuration

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Master switch |
| `probeUrls` | `{}` | Provider id to probe URL; the key `default` applies to every provider |
| `probeTimeoutMs` | `15000` | One check's timeout |
| `maxOfflineWaitMs` | `21600000` | Longest single offline wait |
| `maxCongestedWaitMs` | `900000` | Longest wait while only the route is congested |
| `pollBaseMs` | `1000` | First backoff step between checks |
| `pollMaxMs` | `30000` | Backoff ceiling |

```yaml
- id: network-recovery
  name: dsh-network-recovery
  config:
    probeUrls:
      default: https://api.deepseek.com
```

## License

MIT
