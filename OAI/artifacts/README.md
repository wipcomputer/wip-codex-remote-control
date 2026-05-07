# OpenAI Demo Artifacts

Put public-safe demo evidence here.

Current artifacts:

- `wip-remote-control-coherence-demo-2026-05-07.mp4`: screen recording of the WIP Remote Control Coherence demo.
- `wip-remote-control-coherence-demo-screenshot.png`: screenshot of the Codex TUI, desktop web client, and phone web client on the same thread.

Screenshot caption:

```text
Screenshot captured after the demo turn completed; one client had already disconnected, but the visible transcript shows bidirectional co-presence across TUI, desktop web, and phone.
```

Recommended artifacts:

- one screenshot showing Codex TUI and browser or phone on the same thread;
- one 20 to 30 second screen recording showing:
  - TUI sends a message and browser receives it;
  - browser or phone sends a message and TUI receives it;
  - both surfaces show the same thread id or title;
- optional screenshot showing two browsers attached to the same thread.

## Naming

Use stable, descriptive names:

```text
wip-remote-control-coherence-demo-YYYY-MM-DD.mp4
wip-remote-control-coherence-demo-screenshot.png
```

## Public-Safe Checklist

Before committing an artifact:

- no API keys, bearer tokens, pair codes, or QR secrets;
- no private repo names or paths that should not be public;
- no unreleased internal roadmap text;
- no private chat or personal notification content;
- no visible terminal command that includes credentials.

If an artifact needs redaction, save the redacted copy here and keep the raw capture outside the public repo.
