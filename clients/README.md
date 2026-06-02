# Per-client skill registry

Each file in this directory is a **client config**: `clients/<client>.json`. It
declares which skills the operator has pushed to that client. Agents read their
client config at boot and inject the enabled skills into their startup prompt —
no action required from the client.

## Schema

```json
{
  "client": "hydrocon",
  "enabled_skills": ["small-business"],
  "updated_at": "2026-06-02T00:00:00.000Z",
  "updated_by": "operator"
}
```

- `client` — identifier, matches the file name (`clients/<client>.json`).
- `enabled_skills` — skill names. Each resolves to `skills/<name>.md` (or the
  built-in `skills/<name>/SKILL.md` layout).
- `updated_at` / `updated_by` — set automatically by `cortextos push-skill`.

## How an agent finds its client

At boot the daemon resolves the client in this order:

1. `client` field in the agent's `config.json`
2. the agent's **org** name
3. the agent's **name**

The first one with a matching `clients/<client>.json` wins. Set `client`
explicitly in an agent's `config.json` when the agent name and org don't already
match the client file.

## Pushing a skill

```bash
cortextos push-skill <skill-name> <client-name>
```

This enables `<skill-name>` in `clients/<client-name>.json`, then commits and
pushes the change. The client's agent picks up the new skill the next time it
restarts. Other clients are unaffected — each loads only its own config.

Useful flags:

- `--no-push` — commit locally but don't push.
- `--no-commit` — write the config only; skip git entirely.
- `--allow-missing-skill` — enable a skill whose `.md` you haven't written yet.

The registry root is auto-detected (the directory containing `clients/` and
`skills/`). Override it with `CORTEXTOS_REGISTRY_ROOT` if needed.
