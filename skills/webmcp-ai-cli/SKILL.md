---
name: webmcp-ai-cli
description: Inspect and invoke locally installed AGY, Claude Code, Codex, and OpenCode CLIs through the provider-neutral webmcp-ai command. Use when an agent needs to check provider availability, discover models, generate text or schema-constrained output, invoke ai.generate through the webmcp-tool-v1 JSON protocol, diagnose provider failures, or coordinate bounded CLI-agent work with machine-readable progress and independent acceptance.
disable-slash-command: true
user-invocable: false
---

# WebMCP AI CLI

Names: the published npm package is `@gyga-browser/webmcp-ai` and the executable
is `webmcp-ai`. The `-cli` suffix (this skill and the `webmcp-ai-cli/` directory)
is a repository convention only; nothing you run is named `webmcp-ai-cli`.

Providers vs. agent hosts are two different lists:

- **Providers** (what `webmcp-ai` invokes): `agy`, `claude`, `codex`,
  `opencode`. AGY and opencode are providers but are not install targets.
- **Agent hosts** (where `install:agent` copies this skill): `codex`, `gemini`,
  `claude`. Gemini is an install host but is not a provider.

Start with:

```bash
command -v webmcp-ai
webmcp-ai doctor --json
webmcp-ai providers list --json
```

Use the standalone `webmcp-ai` command for workflow and pipeline integration.
The optional `webmcp ai` umbrella bridge is intended for interactive use.

## CLI-agent orchestration

A Coordinator is a portable role held by the agent that owns task assignment,
worker lifecycle, decisions, and acceptance; it is not tied to Codex or any
other provider. Choose a native subagent or CLI worker by the capability and
visibility the task needs.

Coordination runtime routing is owned by the companion package
`@gyga-browser/webmcp-ai-orchestration`; install that package to obtain its
brief/runtime guides and `webmcp-ai-orchestration` CLI. The legacy
`webmcp-ai orchestration …` command is a lazy compatibility shim only and
requires the companion package. This core skill intentionally contains no
supervisor, journal, managed-host or orchestration reference copy.

Read the companion package guide before creating a Coordination. Adapter
maturity is honest and evidence-derived: alpha adapters are `fixture-only`,
which is **not** supported; fixture GREEN never promotes itself.

`webmcp-ai` remains the safe discovery and one-shot/review invocation surface. Without
`--stream`/`--events`, it buffers provider output until process exit and does
not expose a live supervision/control stream. With `--stream` (raw provider
bytes) and `--events` (one advisory JSON object per line), progress appears
live on stderr while stdout keeps one JSON envelope; both lanes are advisory
telemetry only, never control/approval/cancellation/acceptance signals.
On the Codex generate lane, `--events` activates native `--json` telemetry
(and on `exec resume` when proved by help); the final answer continues to come from
`--output-last-message`. The review lane never enables `--json`.
When supervision needs provider-native events or
controls, either own the selected installed CLI/server process directly and
use only its documented interface, or create a Coordination in the runtime.
Do not silently switch executable, provider, model, or session after failure.

## Generate

Prefer prompt files or JSON stdin so prompts do not enter shell history:

```bash
webmcp-ai generate \
  --provider claude \
  --model claude-sonnet-5-6 \
  --prompt-file ./prompt.md \
  --json
```

For structured output, pass a JSON Schema file with `--schema`. AGY (1.2.13+, pinned `1.6.4`)
supports it natively (`--output-format json --json-schema <file>`, or just
`--json-schema` on its stream-json lane for a prompt above 128 KiB); opencode
still does not expose structured output.

### Session Resume & Fork (`sessionAction`)

`generate` and `review` accept `--session-id <id>` with `--session-action <resume|fork>` (default: `resume`):
- `resume`: resumes the target session thread.
- `fork`: forks into an independent session on supported providers (`claude` via `--fork-session`, `opencode` via `--fork`). The resulting `generate` envelope carries `session: { id: <new_id>, resumable: true, forkedFrom: <source_id> }`.
- `sessionAction` requires `sessionId`; passing `sessionAction` without `sessionId` fails with typed `INVALID_INPUT`.
- On `agy` and `codex` (unproven within call budget), fork requests fail closed with typed `UNSUPPORTED_CAPABILITY` (never silently degrading to resume).
- `review` retains the frozen `{ id: null, resumable: false }` envelope.

For pure composition before browser/payment/publish actions, pass
`toolPolicy: "compose-only"` in JSON input or `--tool-policy compose-only`.
Compose-only uses a wrapper-owned empty workspace. Codex remains ephemeral and
read-only there; AGY receives a workspace-local deny-all `PreToolUse` hook.

AGY defaults to `agentMode: "plan"`. Use `agentMode: "accept-edits"` only when
the caller is a supervised executor with a pinned workspace, bounded timeout,
cancellation, and strict output/evidence validation. Pass it through JSON stdin
or `--agent-mode accept-edits`; never combine it with dangerous permission
bypass. opencode honors the same `plan`/`accept-edits` option (accept-edits adds
`--auto` plus a bash deny-list); Claude and Codex reject it.

Migration: prefer portable `taskIntent` (`compose|review|implement|plan`) with
`accessProfile` (`compose-only|review-readonly|bounded-edit|full`) over legacy
`agentMode`. Unknown intents fail with `TASK_INTENT_INVALID`;
intent/profile contradictions (including `implement` without
`bounded-edit`/`full`) fail with `TASK_INTENT_ACCESS_CONFLICT` before spawn.
`agentMode` remains for `generate` compatibility but is rejected
for `review`. `ai.review` (`webmcp-ai review`) accepts only `taskIntent: review`
(default) with `accessProfile: review-readonly` and returns
`schema: webmcp-ai-review-result/1` (`approve|request-changes|blocked|
indeterminate`; `severity: critical|high|medium|low`; findings carry
`id/severity/message/recommendation` with `file`/`line` optional only for
architectural findings; `blocked` requires `blockedReason`; `approve` rejects
`critical`/`high`/`medium`). `plan` needs a separate `webmcp-ai-plan-result/1`
contract and is uniformly rejected. No vNext intent selects native Plan mode
(OpenCode review/compose use `build` with generated read-only/deny-all
permissions). Claude review uses version-probed `dontAsk`, `Read,Glob,Grep`,
deny `Edit,Write,NotebookEdit`, `safe-mode`, `--no-chrome`,
`--no-session-persistence`, no MCP, no fallback to full, and native
`stream-json --verbose` only when events are requested in `generate`
(`review` disallows `--stream`/`--events`). Omitted review workspace defaults
to `cwd` read-only (prefer explicit; never written). Resumed reviews set
`resumed:true` and are not fresh final-auditor evidence. `review`/`plan`
accept only `review-readonly` (`review`+`compose-only` fails
`TASK_INTENT_ACCESS_CONFLICT` before any compose workspace is created; legacy
no-`taskIntent` `compose-only` is unchanged). `providers inspect
<id> --task-intent review` probes each provider's required CLI mapping via
installed version/help without model invocation — Claude the reviewer flags,
Codex `exec`/`--sandbox`/`read-only`/`--ephemeral`/`--ignore-user-config`/
`--ignore-rules`/`--skip-git-repo-check`/`--output-last-message`/`--color`
plus resume (`resume`/`-c`); its
resume sandbox mapping uses config key `sandbox_mode` and is tested separately,
opencode `run`/`--standalone`/`--format`/`--agent`/`--model` (v2-only: variant folded
as `model#variant`, no `--dir`; `mapping.profile` reports it; v1 is refused) with the wrapper
read-only config mapping — and reports
installed/authenticated/policy-supported/canary-proven/
task-ready without leaking paths/secrets. `task-ready` means only that the
wrapper mapping is installed and help-proven; it does not claim authentication
or canary acceptance, which remain separate null/false axes when unproven.
Managed or enterprise settings may
override command-line grants; reviewer flags are requested, not guaranteed.

Provider capability discovery: `providers list --json` (and the same
`capabilities` object echoed by `providers inspect`, `models inspect`,
`preflight`, and `doctor`) exposes `agentModes` plus a `taskIntents` entry for
every portable intent with `supported`, the accepted `accessProfile(s)`,
`probe`, and a typed `reason` when unsupported. `providers inspect <id>
--task-intent compose|implement|plan --json` reports that declaration without
spawning (`probe: declared`, exit 0); `--task-intent review` keeps the bounded
help probe above. `plan` is unsupported everywhere until a separate
`webmcp-ai-plan-result/1` contract exists. `tools describe` is protocol-level,
not a provider capability surface — route decisions belong to the `providers`
discovery.

When the caller depends on a constrained AGY custom agent, pass its discovered
name as `agent` in JSON input or via `--agent`. The AI CLI selects the agent but
does not install it or change machine-level permissions.

## OpenCode v2-only policy

Every opencode spawn detects the installed profile with one bounded
`<bin> --version` probe (no model). OpenCode is strictly v2-only: v2 (2.x) runs
`--standalone` (private server so the invocation env/config apply instead of the
shared background service), uses the spawn `cwd` as workspace (no `--dir`),
folds effort as `--model provider/model#variant`, and receives the v2 ordered
`permissions` config (`mcp.servers`/`plugins` emptied, updates disabled).
Legacy v1 (1.x) binaries and explicit `'v1'` overrides fail closed with typed
`PROVIDER_CAPABILITY_DRIFT` (`OpenCode v1 is not supported; v2 is required`)
before any argv or temp artifact exists. There is no credential sync or legacy DB path.
`--effort` without a model on v2 is `INVALID_INPUT`. No profile is guessed from help text.

## Full access (opt-in passthrough)

When the task needs the provider to run with full folder + tool access,
pass `--full` (or `accessProfile: "full"` in JSON / `tool-call` input):

```bash
webmcp-ai generate \
  --provider opencode \
  --prompt-file ./prompt.md \
  --workspace /abs/ws \
  --full \
  --json
```

`--full` is the only extra input required besides provider/prompt/workspace. No
`--allowed-write-root` or `--protected-path` is needed. `--full` is an explicit
provider workspace/tool access profile and does not place private keys,
credentials, bearer tokens, or machine identity into model context, child
authority env, or portable receipts. What it does is provider-specific (do not
promise unrestricted ambient access for non-OpenCode providers): OpenCode
(v2-only) is the only provider that keeps the ambient operator config, tools,
and MCP surface (all invocations select the accepted `opencode.db` via `OPENCODE_DB` without
fallback, migration, or copy of legacy databases; OpenCode additionally runs its
private server via `--standalone`); Codex uses the `workspace-write` sandbox instead of
`read-only` but keeps `--ephemeral --ignore-user-config --ignore-rules`, so it
does not inherit ambient user config/MCP (and explicit resume binds
`-c sandbox_mode="workspace-write"`, never claiming `danger-full-access`);
Claude drops the `--tools '' --safe-mode` text-only deny; AGY drops the forced
`--sandbox`. The receipt reports `capability.accessProfile: "full"` with
`fullPassthrough: true`.

Rules: never combine `--full` with `--tool-policy compose-only` (rejected as
`INVALID_INPUT`); `--full` counts as the user's explicit permission grant, so
the "no unsafe permissions" rule below is satisfied by the flag itself, not
bypassed. Without `--full`, every profile stays fail-closed as before.

Environment and output: `--full` passes the ambient environment through like
the native CLI (provider API keys included) except the authority boundary,
which never reaches the child: the entire `WEBMCP_*` namespace (signing,
permit, gateway, runner, vault, worker/callback/orchestration selectors)
plus `OPENCODE_SERVER_PASSWORD`, `VAULT_TOKEN`, and `VAULT_ADDR`.
Long generations can raise the output cap with `--max-output-bytes <n>`
(default 32MB, 128MB with `--full`).

Live progress: add `--stream` to forward raw provider stdout/stderr bytes live
to stderr as advisory output (stdout keeps exactly one JSON envelope or final
response text). Without `--stream`, output arrives only once at process exit.
Orchestrators that only capture stdout add `--stream-to stdout` (also applies
to `--events`): in `--json` mode the final envelope prints compact on its own
last line (parse the last line carrying an `ok` field); in text mode, the final
response text is separated by a leading newline so it cannot concatenate with
raw provider bytes. Default stderr target (`--stream-to stderr`) keeps live
bytes on stderr and final output on stdout. The protocol `tool-call` command
is JSON-over-stdio only and does not support `--stream` or `--stream-to`.

Structured progress: add `--events` for one advisory JSON object per line on
stderr (`{"event":"webmcp-ai-event","seq":N,"state":"researching|editing|\
testing|verifying|working|question|...","summary":"...","provider":"..."}`),
starting with `queued` and ending with `completed|failed|blocked|cancelled`.
States are advisory telemetry only — observe them, never use them for control,
approval, cancellation, or acceptance (never gate, approve, or kill on
them); completion is decided by the final envelope plus independent
verification. `--stream` and `--events` combine freely.

## Choose the response interface

Use `generate` for one-shot generation. Use `tool-call` only when the caller
needs the protocol request ID for correlation.

- `generate --json`: require `ok: true`, then consume `response.text`.
- `tool-call --json`: require `ok: true`, then consume `output.text`.
- On failure, read `error.code`; do not parse diagnostics from stderr.

OpenCode native JSON failures are normalized without raw diagnostics: a native
`provider.no-route` becomes `PROVIDER_NO_ROUTE` with
`details.providerCode: "provider.no-route"`.

## Tool protocol

Inspect the tool contract before integrating it:

```bash
webmcp-ai tools describe --json
```

Invoke `ai.generate` through JSON stdin:

```bash
printf '%s' '{"protocol":"webmcp-tool-v1","requestId":"run-1@compose","tool":"ai.generate","input":{"provider":"codex","prompt":"Summarize the input"}}' \
  | webmcp-ai tool-call --json
```

Treat stdout as machine-readable output and stderr as diagnostics.

## SQLite database isolation and selection (OpenCode v2-only)

OpenCode invocations are strictly v2-only. Every WebMCP-managed OpenCode invocation
selects the accepted `opencode.db` in the effective data directory (`$XDG_DATA_HOME/opencode/`,
falling back to `~/.local/share/opencode/`); selection, fallback, migration, or copying of
legacy databases (including `opencode-cli.db`) is strictly prohibited. Legacy v1 binaries and
explicit `'v1'` overrides are refused before spawn with typed `PROVIDER_CAPABILITY_DRIFT`
(`OpenCode v1 is not supported; v2 is required`). There is no credential sync and no legacy DB path.

For OpenCode v2 an explicit `OPENCODE_DB` value is an operator override that must point
to the accepted `opencode.db`; a missing or empty database fails closed with `PROVIDER_STATE_UNINITIALIZED`
and is never silently replaced or fallen back to another database. Task JSON and model prompts
cannot select the database path.

V2 resolves contention architecturally through a background server that
serializes all writes. The wrapper sets `OPENCODE_DB` to the accepted `opencode.db`
on v2 and adds `--standalone` per spawn, so the private server starts with the invocation
env/config (wrapper `permissions`, empty MCP/plugins, no legacy DB sync) instead of
inheriting the shared background service.

## Native AI CLI Matrix & Cheatsheet

Bảng tra cứu cú pháp gọi 1-shot headless và quy tắc trích xuất cho các AI CLI trên toàn cụm máy (ATLAS & Mac M1). Mọi Agent có thể sao chép và thực thi ngay mà không cần gọi `--help`:

### 1. Bảng Tổng Hợp Nhanh

| Provider | Model Chủ Lực | CLI Command (Headless 1-Shot) | Input Prompt | Trích Xuất Kết Quả | Lưu Ý Sống Còn |
|---|---|---|---|---|---|
| **Codex** | `gpt-6.1-sol`<br>`gpt-5.6-luna` | `codex exec --model <m> --sandbox read-only --ephemeral --skip-git-repo-check -c model_reasoning_effort=high -c approval_policy=never --output-last-message <f.md> - < <prompt>` | Stdin + `-` | File `<f.md>` (văn bản sạch) | **BẮT BUỘC** `--skip-git-repo-check` trên Codex 0.155.0+. Thiếu `-` ở cuối sẽ bị treo prompt. |
| **Claude** | `claude-opus-5-6`<br>`claude-sonnet-5-6` | `claude -p --model <m> --effort high --output-format json --restricted < <prompt> > out.json` | Stdin `< prompt` | JSON `.result` | **BẮT BUỘC** `-p` để tránh interactive TUI. `--restricted` tắt tools can thiệp shell/code. **`webmcp-ai`** tự map alias `opus`/`sonnet` và legacy `4.x` về `claude-opus-5-6` / `claude-sonnet-5-6` (explicit `5.5` vẫn giữ nguyên). Trên **raw `claude` CLI `2.1.332`**, alias trần `opus`/`sonnet` vẫn trỏ về `5-5` nên phải truyền tường minh `claude-opus-5-6`/`claude-sonnet-5-6`; cảnh báo stderr `[claude-code:unrecognized_model]` phía client là vô hại, backend vẫn thực thi đúng `5-6` (kiểm chứng qua JSON `.modelUsage`). Hỗ trợ thêm `fable`. |
| **OpenCode** | `opencode-go/muse-ember-1.1`<br>`opencode-go/deepseek-v4.1-flash`<br>`opencode/deepseek-v4.1-flash-free`<br>`opencode/glm-5.3-flash-free`<br>`opencode/muse-spark-1.3` | `opencode run --standalone --format json --agent plan --model <m> < <prompt> > out.json` | Stdin `< prompt` hoặc đối số chuỗi | Stdout text hoặc JSON | Dùng `--agent-mode plan` / `review` với model `opencode/*-free` (không dùng `--tool-policy compose-only` vì `opencode.ai/zen` từ chối payload rỗng tools). Dùng `opencode-go/*` cho gói Go hoặc `9router/*` khi fallback DO. |
| **AGY** | `gemini-4-hydrogen-high`<br>`gemini-4-neon-high`<br>`gemini-4-carbon-high`<br>`gemini-4-argon-high`<br>`gemini-helium-high`<br>`claude-sonnet-5-6-medium`<br>`claude-opus-5-6-high` | `node "$AI_CLI" generate --provider agy --model <m> --prompt "..." --json` | `--prompt` hoặc stdin | JSON `response.text` | AGY `1.6.4` hỗ trợ `--effort low\|medium\|high\|xhigh\|max`. Model kèm suffix tier (`gemini-4-{hydrogen,neon,carbon,argon}-{low,medium,high,xhigh}`, `gemini-helium-{low,medium,high,xhigh}`, `claude-opus-5-{5,6}-high`, `claude-sonnet-5-{5,6}-medium`) chọn mức suy luận qua tên model và không nhận `--effort`. |
| **WebMCP AI** | Mọi model trên | `node "$AI_CLI" generate --provider <p> --model <m> --prompt-file <f> --json` | `--prompt-file` | JSON `response.text` | Wrapper thống nhất tự động cô lập workspace, chuẩn hóa `error.code` (không sync credentials — installer không login/copy auth). |

### 2. Mẫu Lệnh Headless 1-Shot Chi Tiết

#### A. Codex CLI (Native)
```bash
# Model: gpt-6.1-sol (primary reviewer/reasoner) hoặc gpt-5.6-luna (orchestrator)
codex exec \
  --model gpt-6.1-sol \
  --sandbox read-only \
  --ephemeral \
  --skip-git-repo-check \
  -c model_reasoning_effort=high \
  -c approval_policy=never \
  --output-last-message "/path/to/response.md" \
  - < "/path/to/prompt.txt" > /path/to/events.jsonl 2> /path/to/stderr.log
```
- Phản hồi hoàn chỉnh được ghi vào `--output-last-message`; stdout chứa stream JSONL.

#### B. Claude Code CLI (Native, v2.1.332)
```bash
# Model: claude-opus-5-6 (alias opus), claude-sonnet-5-6 (alias sonnet), hoặc alias fable (explicit 5.5 vẫn giữ nguyên)
claude -p \
  --model claude-opus-5-6 \
  --effort high \
  --output-format json \
  --restricted \
  < "/path/to/prompt.txt" > "/path/to/out.json" 2> "/path/to/stderr.log"
```
- Đọc nội dung phản hồi tại thuộc tính `.result` trong JSON; kiểm tra `.is_error` (wrapper `parseOutput` tự fail nếu `is_error: true`).
- Wrapper review lane dùng `--permission-mode dontAsk --tools Read,Glob,Grep --disallowedTools Edit,Write,NotebookEdit --safe-mode --no-chrome --disable-slash-commands --permission-prompts none --no-session-persistence`.

#### C. OpenCode CLI v2 (Native)
```bash
# Free Zen models: opencode/deepseek-v4.1-flash-free (nhận #high), opencode/glm-5.3-flash-free (không #effort), opencode/muse-spark-1.3
# 9Router DO fallback: 9router/deepseek-v4.1-flash, 9router/glm-5.3-flash
# Cách 1 (chuỗi prompt):
opencode run --standalone --model opencode/deepseek-v4.1-flash-free#high "Nội dung prompt"

# Cách 2 (nhận prompt từ file):
opencode run --standalone --format json --agent plan --model opencode/glm-5.3-flash-free \
  < "/path/to/prompt.txt" > "/path/to/out.json" 2> "/path/to/stderr.log"
```
- Tránh ghi đè `OPENCODE_DB` thủ công; OpenCode v2 quản lý credential trong `opencode.db`. Lưu ý các model `opencode/*-free` yêu cầu tối thiểu tool read-only (`--agent-mode plan` / `review`); tránh `--tool-policy compose-only` (trả `provider.free-limit`).

#### D. WebMCP AI CLI Wrapper (Thống Nhất Đa Provider)
```bash
# DeepSeek v4.1 Flash Free & GLM 5.3 Flash Free (bắt buộc --agent-mode plan hoặc review):
node "$AI_CLI" generate --provider opencode --model opencode/deepseek-v4.1-flash-free --effort high --prompt-file "/path/prompt.txt" --workspace "$PWD" --agent-mode plan --json
node "$AI_CLI" generate --provider opencode --model opencode/glm-5.3-flash-free --prompt-file "/path/prompt.txt" --workspace "$PWD" --agent-mode plan --json

# 9Router DeepSeek v4.1 Flash / GLM 5.3 Flash (hỗ trợ cả compose-only):
node "$AI_CLI" generate --provider opencode --model 9router/deepseek-v4.1-flash --prompt-file "/path/prompt.txt" --tool-policy compose-only --json

# Codex gpt-6.1-sol:
node "$AI_CLI" generate --provider codex --model gpt-6.1-sol --effort high --prompt-file "/path/prompt.txt" --json

# Gemini 4 Hydrogen (AGY — suffix tier thay cho --effort):
node "$AI_CLI" generate --provider agy --model gemini-4-hydrogen-high --prompt-file "/path/prompt.txt" --json

# Claude Sonnet 5.6 / Opus 5.6 (hoặc 5.5) qua AGY (dùng suffix mức suy luận, không kèm --effort qua Bridge):
node "$AI_CLI" generate --provider agy --model claude-sonnet-5-6-medium --prompt-file "/path/prompt.txt" --json
node "$AI_CLI" generate --provider agy --model claude-opus-5-6-high --prompt-file "/path/prompt.txt" --json
```

### 3. Preflight & Fallback Rules Cho Agent
1. **Kiểm tra Quota**: `node $VIBE_CODE/.agents/skills/ai-cli-usage/scripts/get-quotas.mjs --all --json`
2. **Kiểm tra Availability của Dynamic Models (AGY Claude 5.5/5.6)**:
   - Chạy `node "$AI_CLI" models list --provider agy --json` hoặc `agy models` để kiểm tra các model Claude 5.5/5.6 có trong danh sách khả dụng hiện thời không.
   - Nếu backend trả thiếu `claude-sonnet-5-6` / `claude-opus-5-6` (hoặc `5-5`), fallback sang `gemini-4-hydrogen-high` hoặc Claude Code Native (`claude-sonnet-5-6`).
3. **Fallback khi hết Quota**:
   - Codex ATLAS 5h = 0% $\rightarrow$ Route sang Mac M1 (SSH alias do operator tự khai báo, ví dụ `ssh mac-m1 'codex exec ...'` — khác với alias `mac-pro14` mà wrapper dùng cho host `m1`) hoặc đổi Reviewer L2 sang Claude Opus 5.6 / DeepSeek v4.1 Flash.
   - Claude Weekly < 20% $\rightarrow$ Ưu tiên AGY Claude / Gemini Flash để bảo vệ quota Claude Code CLI.
4. **Lineage Honesty**: Ghi đúng provider/model vào ledger; không ngụy tạo tên route.

## Provider install plan/apply

Use `webmcp-ai providers install` to plan, inspect, or apply pinned provider installations:

```bash
webmcp-ai providers install --plan --json
webmcp-ai providers install --read-back --json
webmcp-ai providers install --apply [--execute] [--receipt <path>] --json
webmcp-ai providers install --host orbit --plan --json
```

- **Version pins**: pinned to active runtime measurements (Claude `2.1.332`, OpenCode `2.6.7`, Codex `0.160.0`, AGY `1.6.4`). Missing pins fail with `PROVIDER_PIN_MISSING`.
- **ORBIT host**: host-scoped plan and read-only inspection only (`authorized: false`). Apply requires explicit owner authorization per host and throws `HOST_SCOPE_NOT_AUTHORIZED` (M3 not authorized).
- **Separation of concerns**: 5 separate layers (binary, model, auth, canary, skill). Installer never performs login, credential extraction, or auth copy. Receipts record package, version, and action; `auth` (`not-assessed`) and `canary` (`not-run`) remain strictly separated from installation receipts.

## Remote Claude transport (opt-in ssh)

Status: `declared; live canary pending`

Opt in to remote Claude Code execution over SSH to avoid local developer machine quota exhaustion:

```bash
WEBMCP_AI_CLAUDE_HOST=m1 webmcp-ai generate \
  --provider claude \
  --prompt-file ./prompt.md \
  --workspace "$PWD" \
  --json
```

- **Host selector**: `WEBMCP_AI_CLAUDE_HOST=m1` routes execution to the declared `m1` host (`mac-pro14` via SSH). Unset or `local` defaults to local Claude. Unknown hosts fail closed with `CLAUDE_REMOTE_CONFIG_INVALID`.
- **Operator overrides**: `WEBMCP_AI_CLAUDE_SSH_ALIAS`, `WEBMCP_AI_CLAUDE_REMOTE_BIN`, `WEBMCP_AI_CLAUDE_REMOTE_WORKER`, `WEBMCP_AI_CLAUDE_REMOTE_WORKSPACE`, `WEBMCP_AI_CLAUDE_REMOTE_MAP`.
- **Fail-closed semantics**: Remote unreachable fails closed with `CLAUDE_REMOTE_UNREACHABLE` (`exitCode: 2`); never falls back silently to local Claude binary. Version drift from `2.1.332` raises `CLAUDE_REMOTE_VERSION_DRIFT`. Disallowed flags raise `CLAUDE_REMOTE_WORKER_ERROR`.
- **Workspace mapping & fingerprint verification**: Local workspaces map via longest-prefix matching. On `review` and `implement`, git fingerprints (`HEAD`, tree, status, diff, untracked digest) must match byte-for-byte; divergence fails closed with `CLAUDE_REMOTE_WORKSPACE_MISMATCH` and the remote model is never spawned. `compose` runs in an isolated remote temp directory.
- **No credential transfer**: Authentication stays local to the remote machine; tokens, passwords, and Vault secrets are never transferred over SSH.

## Safety

- Do not use implicit `--continue` or "last session" behavior.
- Resume only an explicit session ID owned by the current task. Codex
  explicit resume binds the sandbox mode via `-c sandbox_mode="read-only|workspace-write"`
  and omits unsupported resume flags (`--sandbox`, `--color`), never claiming
  `danger-full-access`.
- Treat provider streams as telemetry, not as control channels; steer, gate, or
  interrupt only through a documented provider seam.
- A worker completion claim is not acceptance. Verify the exact write-set,
  diff, tests, and output contract independently.
- Do not enable unsafe provider permissions unless the user explicitly requires them.
- Use `toolPolicy: "compose-only"` for pure composition stages that must not
  inherit task MCP/browser bridges or writable project data.
- Use `--json` for automation and branch on stable `error.code` values.
- Override provider executables only with `AGY_BIN`, `CLAUDE_BIN`, `CODEX_BIN`,
  or `OPENCODE_BIN`.
- Override the OpenCode database only with `OPENCODE_DB`; all invocations use
  the accepted `opencode.db` (never falling back to or copying `opencode-cli.db`;
  v1 is refused).
