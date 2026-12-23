# Native AI CLI Invocation Matrix & Cheatsheet

Tài liệu chuẩn hóa cú pháp gọi **Native AI CLI** và **WebMCP AI CLI Wrapper** trên toàn cụm máy (ATLAS local và ORBIT / Mac M1 remote).
Mục tiêu: Cung cấp lệnh headless 1-shot đã được kiểm chứng cho mọi AI Agent/Coordinator, loại bỏ hoàn toàn nhu cầu phải chạy `--help` gây tốn token và lượt gọi tool.

---

## 1. Bảng Tổng Hợp Nhanh (At-a-Glance Matrix)

| Provider | Model Chủ Lực | CLI Binary | Cờ Headless Bắt Buộc | Input Prompt | Trích Xuất Kết Quả | Lưu Ý Sống Còn |
|---|---|---|---|---|---|---|
| **Codex CLI** | `gpt-6.1-sol`<br>`gpt-5.6-luna` | `codex` | `exec --sandbox read-only --ephemeral --skip-git-repo-check -c approval_policy=never` | Stdin + dấu `-` cuối lệnh | `--output-last-message <f.md>` (hoặc parse stream JSONL) | **BẮT BUỘC** `--skip-git-repo-check` trên Codex 0.155.0+. Thiếu `-` ở cuối sẽ bị treo prompt. |
| **Claude Code** | `claude-opus-5-6`<br>`claude-sonnet-5-6` | `claude` | `-p --output-format json --restricted` | `< prompt.txt` (stdin) | Thuộc tính `.result` trong stdout JSON | **BẮT BUỘC** `-p` để tránh mở UI TUI interactive. `--restricted` tắt tools can thiệp shell/code. Aliases: `opus`/`sonnet` và legacy `4.x` map về `5-6` (explicit `5-5` giữ nguyên); hỗ trợ thêm `fable` (`v2.1.332`). |
| **Claude Code (Remote M1)** | `claude-opus-5-6`<br>`claude-sonnet-5-6` | `claude` (remote) | Qua SSH worker: `WEBMCP_AI_CLAUDE_HOST=m1` | Stdin `< prompt.txt` (qua JSON payload) | Thuộc tính `.result` trong response JSON | **Fail-closed**: Không fallback về local; git fingerprint verification trước khi spawn; không chuyển giao credentials. |
| **OpenCode (v2)** | `opencode-go/deepseek-v4.1-flash`<br>`opencode-go/muse-spark-1.3-contributor` | `opencode` | `run --standalone` | Đối số chuỗi hoặc stdin `< prompt.txt` | Text trực tiếp trên stdout hoặc parse NDJSON | **KHÔNG** ép biến `OPENCODE_DB` sang file DB rỗng/chưa sync vì sẽ mất quyền subscription Go models. |
| **Antigravity** | `gemini-4-hydrogen-high`<br>`gemini-4-neon-high`<br>`claude-sonnet-5-6-medium`<br>`claude-opus-5-6-medium` | `agy` (hoặc wrapper) | `--agent-mode plan` (khi qua wrapper) | `-p "..."` hoặc stdin | `response.text` (hoặc brain artifact .md) | `agy 1.5.25` hỗ trợ `--effort low\|medium\|high\|xhigh\|max` và `-r`/`--resume` cho `--conversation`. Model kèm suffix tier (`gemini-4-*-{low,medium,high,xhigh}`, `claude-*-5-{5,6}-*`) không truyền `--effort`. **Dynamic model**: check `agy models` (wrapper tự validate). |
| **WebMCP AI** | Mọi model trên | `webmcp-ai` | `generate --json` | `--prompt "..."` hoặc `--prompt-file <path>` | Chuẩn JSON `{ ok: true, response: { text } }` | Wrapper thống nhất tự động cô lập workspace, chuẩn hóa mã lỗi `error.code`. |

---

## 2. Chi Tiết Từng Provider & Mẫu Lệnh 1-Shot

### A. Codex CLI (Native)
- **Đường dẫn binary**:
  - ATLAS: `/Users/ttcenter/.local/bin/codex` hoặc `/Applications/ChatGPT.app/Contents/Resources/codex`
  - ORBIT (Mac M1): `/Users/uyenuyen/.local/bin/codex` (truy cập qua SSH alias do operator tự khai báo, ví dụ `ssh mac-m1`; wrapper dùng alias khai báo `mac-pro14` cho host `m1`)
- **Mẫu lệnh Headless 1-Shot**:
  ```bash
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
- **Quy tắc trích xuất & Telemetry / Fork (R5)**:
  - Nội dung phản hồi hoàn chỉnh của model được lưu trực tiếp vào file chỉ định tại `--output-last-message`.
  - Cờ `--json` xuất native stream telemetry JSONL (`thread.started`, `turn.started`, `item.completed`, `turn.completed`).
  - Lệnh fork session: `codex exec fork [OPTIONS] <SESSION_ID> -`.
  - Stdout in stream telemetry JSONL; stderr chứa log chẩn đoán.

---

### B. Claude Code CLI (Native)
- **Đường dẫn binary**:
  - `/Users/ttcenter/.local/bin/claude` (Claude Code CLI v2.1.332)
- **Mẫu lệnh Headless 1-Shot**:
  ```bash
  claude -p \
    --model claude-opus-5-6 \
    --effort high \
    --output-format json \
    --restricted \
    < "/path/to/prompt.txt" > "/path/to/out.json" 2> "/path/to/stderr.log"
  ```
- **Quy tắc trích xuất & Review Guards**:
  - Đọc trường `.result` từ file `out.json`.
  - Nếu `is_error: true`, đọc mã lỗi tại `.subtype` (wrapper `parseOutput` tự chuyển thành `PROVIDER_EXIT_ERROR`).
  - Wrapper review lane (`webmcp-ai review`) dùng: `--permission-mode dontAsk --tools Read,Glob,Grep --disallowedTools Edit,Write,NotebookEdit --safe-mode --no-chrome --disable-slash-commands --permission-prompts none --no-session-persistence`.
- **Session Fork (R5)**:
  - `claude --resume <SESSION_ID> --fork-session` phân nhánh session mới, output mang `session_id` mới.
- **Remote Claude qua SSH (Mac M1 host `m1`)**:
  - Truy cập qua SSH alias: `mac-pro14` (`WEBMCP_AI_CLAUDE_HOST=m1`).
  - Worker script: `/Users/ttcenter/.webmcp-ai/claude-remote-worker.mjs` trên host M1.
  - Fail-closed: Thất bại SSH/network trả lỗi `CLAUDE_REMOTE_UNREACHABLE`, không fallback về local binary; workspace được kiểm chứng git fingerprint byte-for-byte trước khi spawn.

---

### B2. Antigravity CLI (`agy` Native, v1.5.25)
- **Đường dẫn binary**: `/Users/ttcenter/.local/bin/agy`
- **Các cập nhật chính trên `1.5.25`**:
  - `--effort <low|medium|high|xhigh|max>` (hỗ trợ thêm `xhigh`).
  - `--mode <accept-edits|auto|plan>`, `-r`/`--resume` làm alias cho `--conversation`, và lệnh con `agy usage --json`.
  - Print-mode có thêm trường `finished_reason` (`print_timeout`, `interrupted`, `error`) trong kết quả JSON/`stream-json`, mã thoát `3` kèm dòng `AGY_ERROR: {...}` trên stderr khi hết `--print-timeout` hoặc gặp lỗi cascade/quota (`RESOURCE_EXHAUSTED`).

---

### C. OpenCode CLI v2 (Native)
- **Đường dẫn binary**:
  - `/Users/ttcenter/.opencode/bin/opencode` (OpenCode v2.0.12+)
- **Model độc quyền**:
  - DeepSeek: `opencode-go/deepseek-v4.1-flash` (BẮT BUỘC dùng v4.1, TUYỆT ĐỐI CẤM model `deepseek-v4-flash` cũ).
  - Muse: `opencode-go/muse-spark-1.3-contributor` (hỗ trợ `--effort xhigh`).
  - 9Router: `9router/deepseek-v4.1-flash`.
- **Mẫu lệnh 1-Shot**:
  ```bash
  # Cách 1: Truyền prompt inline trực tiếp
  opencode run --standalone --model opencode-go/deepseek-v4.1-flash "Nội dung prompt ở đây"

  # Cách 2: Nhận prompt từ file qua format JSON
  opencode run --standalone --format json --agent plan --model opencode-go/deepseek-v4.1-flash \
    < "/path/to/prompt.txt" > "/path/to/out.json" 2> "/path/to/stderr.log"
  ```
- **Lưu ý Database & Subscription**:
  - OpenCode v2 quản lý subscription và credentials trong bảng `credential` của database `~/.local/share/opencode/opencode.db`.
  - Khi chạy native, luôn để CLI tự kết nối database mặc định, không override biến `OPENCODE_DB` trừ khi đã đồng bộ bảng `credential`.
- **Session Fork (R5)**:
  - `opencode run --standalone --session <SESSION_ID> --fork` phân nhánh session mới, output mang `sessionID` mới.

---

### D. WebMCP AI CLI Wrapper (Khuyên Dùng Cho Workflow Tự Động)
- **Đường dẫn binary**:
  - `/Users/ttcenter/Desktop/VIBE_CODE/webmcp-automation-kit/packages/webmcp-ai-cli/bin/webmcp-ai.mjs`
  - Hoặc alias toàn cục: `webmcp-ai`
- **Mẫu lệnh 1-Shot & Session Fork**:
  ```bash
  # 1. Gọi DeepSeek qua OpenCode:
  node "$AI_CLI" generate \
    --provider opencode \
    --model opencode-go/deepseek-v4.1-flash \
    --prompt-file "/path/to/prompt.txt" \
    --workspace "$PWD" \
    --agent-mode plan \
    --json > out.json

  # 2. Fork một session hiện có trên Claude:
  node "$AI_CLI" generate \
    --provider claude \
    --session-id "source-session-id" \
    --session-action fork \
    --prompt "Tiếp tục công việc trên nhánh mới" \
    --json > out.json

  # 3. Gọi Codex qua wrapper:
  node "$AI_CLI" generate \
    --provider codex \
    --model gpt-6.1-sol \
    --effort high \
    --prompt-file "/path/to/prompt.txt" \
    --json > out.json

  # 4. Gọi Gemini 4 Hydrogen qua AGY (model kèm suffix tier không truyền --effort):
  node "$AI_CLI" generate \
    --provider agy \
    --model gemini-4-hydrogen-high \
    --prompt-file "/path/to/prompt.txt" \
    --json > out.json

  # 5. Gọi Claude Sonnet 5.6 / Opus 5.6 (hoặc 5.5) qua AGY (tự động check availability):
  node "$AI_CLI" generate \
    --provider agy \
    --model claude-sonnet-5-6-medium \
    --prompt-file "/path/to/prompt.txt" \
    --json > out.json
  ```
- **Quy tắc trích xuất**:
  - Kiểm tra `ok: true` $\rightarrow$ lấy nội dung tại `response.text`.
  - Nếu fork thành công, `session` chứa `{ id, resumable: true, forkedFrom }`.
  - Nếu `ok: false` $\rightarrow$ đọc mã lỗi tại `error.code` (ví dụ: `PROVIDER_AUTH_FAILED`, `PROVIDER_NO_ROUTE`, `RATE_LIMIT_EXCEEDED`, `MODEL_UNAVAILABLE`, `UNSUPPORTED_CAPABILITY`).

---

## 3. Checklist Preflight Cho Agent Trước Khi Dispatch Lệnh
1. **Kiểm tra Quota**:
   - `node /Users/ttcenter/Desktop/VIBE_CODE/.agents/skills/ai-cli-usage/scripts/get-quotas.mjs --all --json`
2. **Kiểm tra Dynamic Models (AGY Claude 5.5/5.6)**:
   - Trước khi dispatch `claude-sonnet-5-6` / `claude-opus-5-6` (hoặc `5-5`), verify availability bằng `webmcp-ai models list --provider agy` hoặc `agy models`. Model có thể tạm thời không khả dụng tùy backend Google/Antigravity.
3. **Quy tắc Fallback Model**:
   - Codex 5h window = 0% $\rightarrow$ Route sang Mac M1 (SSH alias do operator tự khai báo, ví dụ `ssh mac-m1`; wrapper dùng alias khai báo `mac-pro14` cho host `m1`) hoặc chuyển Reviewer L2 sang Claude Opus 5.6 / DeepSeek v4.1 Flash.
   - Claude Weekly < 20% $\rightarrow$ Ưu tiên dùng AGY Claude hoặc AGY Gemini Flash để bảo vệ hạn ngạch Claude Code CLI.
4. **Lineage Honesty**:
   - Ghi nhận đúng provider và model trong nhật ký / ledger; không ngụy tạo model hoặc đổi tên route.
