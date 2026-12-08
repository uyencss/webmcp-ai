import { AiCliError } from './errors.mjs';

// Event-level progress lane (advisory-only telemetry, never control).
//
// Vocabulary follows the portable coordination contract owned by the companion
// orchestration package; the core wrapper keeps this event taxonomy advisory.
// queued → researching → editing → testing → verifying → completed, plus
// question | blocked | failed | cancelled. `working` is the fallback for
// provider activity with no machine-readable signal. `escalation` is reserved
// and not emitted by the v1 classifier.
//
// Grounded shapes (no quota spent): opencode `run --format json` emits one raw
// JSON event per line (session.created, message.part.updated/delta with
// part.type text|tool|..., permission.asked|replied, file.edited,
// session.diff, session.error, session.idle). Everything else is conservative
// text heuristics. A mislabel is harmless by contract: orchestrators must only
// observe these states, never gate/approve/kill on them.

export const EVENT_STATES = new Set([
  'queued',
  'planning',
  'researching',
  'editing',
  'testing',
  'verifying',
  'working',
  'question',
  'escalation',
  'blocked',
  'completed',
  'failed',
  'cancelled',
]);

const SUMMARY_MAX_LENGTH = 200;

function summarize(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > SUMMARY_MAX_LENGTH ? `${text.slice(0, SUMMARY_MAX_LENGTH)}…` : text;
}

function partText(part, event) {
  if (part && typeof part === 'object') {
    if (typeof part.text === 'string' && part.text.trim()) return part.text.trim();
    if (typeof part.reasoning === 'string' && part.reasoning.trim()) return part.reasoning.trim();
    if (typeof part.data?.text === 'string' && part.data.text.trim()) return part.data.text.trim();
    if (typeof part.data?.reasoning === 'string' && part.data.reasoning.trim()) return part.data.reasoning.trim();
  }
  if (event && typeof event === 'object') {
    if (typeof event.text === 'string' && event.text.trim()) return event.text.trim();
    if (typeof event.reasoning === 'string' && event.reasoning.trim()) return event.reasoning.trim();
  }
  return '';
}

function toolIdentity(part) {
  if (!part || typeof part !== 'object') return '';
  for (const key of ['tool', 'name', 'command', 'title']) {
    if (typeof part[key] === 'string' && part[key].trim()) return part[key].trim();
  }
  return '';
}

const TEST_TOOL_PATTERN = /(npm|pnpm|yarn|bun|node|vitest|jest|pytest|py.test|go) (test|run test)|--test\b|test\.mjs\b/i;
const PASS_PATTERN = /(\b\d+\s+(pass|passed|ok)\b|\bPASS\b|\bAll tests passed\b|\bok \d+)/i;
const QUESTION_PATTERN = /(permission|approv\w+|confirm\w*|need (your |more )?input|please (confirm|approve|provide|clarify|specify)).{0,80}[?？]\s*$|^(approve|allow|deny)[?？]?\s*$/i;

function classifyJsonEvent(event) {
  const type = typeof event?.type === 'string' ? event.type : '';
  const part = event?.part && typeof event.part === 'object' ? event.part : null;
  const partType = typeof part?.type === 'string' ? part.type : '';

  if (type === 'permission.asked' || type === 'permission.v2.asked') {
    const what = toolIdentity(event?.permission) || toolIdentity(part) || type;
    return { state: 'question', summary: summarize(`permission asked: ${what}`) };
  }
  if (type === 'permission.replied' || type === 'permission.v2.replied') {
    return { state: 'researching', summary: summarize('permission replied, resuming') };
  }
  if (type === 'file.edited' || type === 'session.diff') {
    return { state: 'editing', summary: summarize(event?.file || event?.path || type) };
  }
  if (type === 'session.error') {
    return { state: 'blocked', summary: summarize(event?.error || event?.message || type) };
  }
  // Grounded shape (opencode v2.0.19, canary 2026-09-29): a routing/provider
  // failure emits a top-level `{"type":"error","error":{"type":"provider.no-route",...}}`
  // line rather than `session.error`. Prefer the nested error message/type.
  if (type === 'error') {
    const nested = event?.error && typeof event.error === 'object' ? event.error : null;
    return { state: 'blocked', summary: summarize(nested?.message || nested?.type || event?.message || type) };
  }
  if (type === 'session.created' || type === 'session.idle') {
    return { state: 'researching', summary: summarize(event?.sessionID ? `session ${event.sessionID}` : type) };
  }
  if (type === 'step_start' || partType === 'step-start') {
    return { state: 'planning', summary: 'Đang bắt đầu bước xử lý...' };
  }
  if (type === 'step_finish' || partType === 'step-finish') {
    const reason = part?.reason || event?.reason || '';
    return { state: 'verifying', summary: reason ? `Hoàn tất bước (${reason})` : 'Hoàn tất bước xử lý' };
  }
  if (partType === 'tool' || type === 'tool_use' || type.includes('tool')) {
    const identity = toolIdentity(part) || toolIdentity(event) || summarize(JSON.stringify(event)).slice(0, 80);
    const cmd = part?.state?.input?.command || event?.input?.command || '';
    const desc = cmd ? (identity ? `${identity}: ${cmd}` : `Lệnh: ${cmd}`) : `tool: ${identity}`;
    if (TEST_TOOL_PATTERN.test(identity) || TEST_TOOL_PATTERN.test(cmd) || TEST_TOOL_PATTERN.test(JSON.stringify(event))) {
      return { state: 'testing', summary: summarize(`test tool: ${desc}`) };
    }
    return { state: 'editing', summary: summarize(desc) };
  }
  // Text lives in part.type for server events but in event.type for the
  // legacy `run --format json` text lines the provider parser already reads.
  if (partType === 'text' || partType === 'reasoning' || type === 'text' || type === 'reasoning') {
    return { state: 'researching', summary: summarize(partText(part, event)) };
  }
  // Fallback for a bare/unrecognized event that still carries a sessionID
  // (e.g. a lone `{sessionID}` heartbeat). Grounded real shapes from
  // `run --standalone --format json` (canary 2026-09-29 on opencode v2.0.19:
  // text/tool_use/step_start/step_finish/error) all carry `sessionID` too,
  // but they are classified by the specific branches above and never reach
  // here. `message.*` server-event types are excluded because their payload
  // lives in `part`, already handled above.
  if (event?.sessionID && !type.startsWith('message.')) {
    return { state: 'researching', summary: summarize(`session ${event.sessionID}`) };
  }
  if (type) {
    return { state: 'working', summary: summarize(`event ${type}`) };
  }
  return { state: 'working', summary: summarize(JSON.stringify(event)) };
}

export function classifyCodexEvent(event) {
  const type = typeof event?.type === 'string' ? event.type : '';
  if (type === 'thread.started') {
    return { state: 'researching', summary: summarize(event.thread_id ? `thread ${event.thread_id}` : 'thread started') };
  }
  if (type === 'turn.started') {
    return { state: 'working', summary: summarize('turn started') };
  }
  if (type === 'turn.completed') {
    return { state: 'verifying', summary: summarize('turn completed') };
  }
  if (type === 'turn.failed') {
    return { state: 'blocked', summary: summarize(event.error?.message || event.error || event.message || 'turn failed') };
  }
  const item = event?.item && typeof event.item === 'object' ? event.item : null;
  if (item || type.startsWith('item.')) {
    const itemObj = item || event;
    const itemType = typeof itemObj.type === 'string' ? itemObj.type : '';
    if (itemObj.status === 'failed' || itemObj.status === 'error' || itemType === 'error') {
      return { state: 'blocked', summary: summarize(itemObj.message || itemObj.error || itemObj.text || 'item failed') };
    }
    if (itemType === 'command_execution') {
      const command = typeof itemObj.command === 'string' ? itemObj.command : (typeof itemObj.cmd === 'string' ? itemObj.cmd : (typeof itemObj.text === 'string' ? itemObj.text : ''));
      if (TEST_TOOL_PATTERN.test(command)) {
        return { state: 'testing', summary: summarize(`command: ${command}`) };
      }
      return { state: 'editing', summary: summarize(`command: ${command}`) };
    }
    if (itemType === 'file_change') {
      const path = typeof itemObj.path === 'string' ? itemObj.path : (typeof itemObj.file === 'string' ? itemObj.file : 'file change');
      return { state: 'editing', summary: summarize(path) };
    }
    if (itemType === 'agent_message') {
      return { state: 'researching', summary: summarize(itemObj.text ?? '') };
    }
    if (itemType === 'reasoning') {
      return { state: 'researching', summary: summarize(itemObj.text ?? '') };
    }
    if (itemType === 'todo_list') {
      return { state: 'working', summary: summarize('todo list') };
    }
    if (itemType) {
      return { state: 'working', summary: summarize(`item ${itemType}`) };
    }
  }
  return classifyJsonEvent(event);
}

function classifyTextLine(line) {
  if (QUESTION_PATTERN.test(line)) {
    return { state: 'question', summary: summarize(line) };
  }
  if (TEST_TOOL_PATTERN.test(line)) {
    return { state: 'testing', summary: summarize(line) };
  }
  if (PASS_PATTERN.test(line)) {
    return { state: 'verifying', summary: summarize(line) };
  }
  if (/(^|\b)(edit|write|create|update|patch|appl(y|ied|ying))\b.{0,60}\b(file|path|to )\b/i.test(line)) {
    return { state: 'editing', summary: summarize(line) };
  }
  return { state: 'working', summary: summarize(line) };
}

export function classifyAgyEvent(event) {
  const kind = typeof event?.event === 'string' ? event.event : '';
  if (kind === 'init') {
    return { state: 'researching', summary: summarize(event.conversation_id ? `conversation ${event.conversation_id}` : 'session initialized') };
  }
  if (kind === 'step_update') {
    if (event.tool_info && typeof event.tool_info === 'object') {
      const name = event.tool_info.name || event.tool_info.tool || 'tool';
      const cmd = event.tool_info.parameters?.command || event.tool_info.command || '';
      const desc = cmd ? `${name}: ${cmd}` : `tool: ${name}`;
      return { state: TEST_TOOL_PATTERN.test(desc) ? 'testing' : 'editing', summary: summarize(desc) };
    }
    if (event.subagent_info && typeof event.subagent_info === 'object') {
      return { state: 'researching', summary: summarize(event.subagent_info.role || event.subagent_info.conversation_id || 'subagent') };
    }
    const stepType = typeof event.step_type === 'string' ? event.step_type.toLowerCase() : '';
    if (/plan/.test(stepType)) return { state: 'planning', summary: summarize(event.step_type) };
    if (/think|reason|text|message|response/.test(stepType)) {
      return { state: 'researching', summary: summarize(event.text || event.step_type) };
    }
    return { state: 'working', summary: summarize(event.step_type || `step ${event.step ?? ''}`.trim()) };
  }
  if (kind === 'result') {
    const res = event.result && typeof event.result === 'object' ? event.result : null;
    if (res?.status === 'SUCCESS' && !res?.finished_reason) {
      return { state: 'verifying', summary: 'turn completed' };
    }
    return { state: 'blocked', summary: summarize(res?.finished_reason || res?.status || 'result failed') };
  }
  return classifyJsonEvent(event);
}

export function classifyClaudeEvent(event) {
  const type = typeof event?.type === 'string' ? event.type : '';
  if (type === 'system') {
    return { state: 'researching', summary: summarize(event.session_id ? `session ${event.session_id}` : (event.subtype || 'system')) };
  }
  if (type === 'assistant' && Array.isArray(event.message?.content)) {
    const toolBlock = event.message.content.find((b) => b && b.type === 'tool_use');
    if (toolBlock) {
      const name = toolBlock.name || 'tool';
      const cmd = toolBlock.input?.command || '';
      const desc = cmd ? `${name}: ${cmd}` : `tool: ${name}`;
      return { state: TEST_TOOL_PATTERN.test(desc) ? 'testing' : 'editing', summary: summarize(desc) };
    }
    const textBlock = event.message.content.find((b) => b && (b.type === 'text' || b.type === 'thinking'));
    if (textBlock) {
      return { state: 'researching', summary: summarize(textBlock.text || textBlock.thinking || 'assistant') };
    }
    return { state: 'working', summary: 'assistant' };
  }
  if (type === 'user' && Array.isArray(event.message?.content)) {
    return { state: 'working', summary: 'tool result' };
  }
  if (type === 'result') {
    if (event.is_error === true) {
      return { state: 'blocked', summary: summarize(event.subtype || 'result error') };
    }
    return { state: 'verifying', summary: summarize(event.subtype || 'turn completed') };
  }
  return classifyJsonEvent(event);
}

export function classifyProviderLine(provider, line) {
  const text = String(line ?? '').trim();
  if (!text) return null;
  let parsed = null;
  if (text.startsWith('{')) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (parsed && typeof parsed === 'object') {
    if (provider === 'codex') return classifyCodexEvent(parsed);
    if (provider === 'agy') return classifyAgyEvent(parsed);
    if (provider === 'claude') return classifyClaudeEvent(parsed);
    return classifyJsonEvent(parsed);
  }
  return classifyTextLine(text);
}

// Split raw byte chunks into complete lines. Chunks may cut mid-line and may
// use \r\n; empty lines are dropped. Flush at process end for the tail.
export function createLineSplitter(onLine) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += String(chunk ?? '');
      const parts = buffer.split('\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        const line = part.replace(/\r$/, '').trim();
        if (line) onLine(line);
      }
    },
    flush() {
      const line = buffer.replace(/\r$/, '').trim();
      buffer = '';
      if (line) onLine(line);
    },
  };
}

// Map a thrown/returned run outcome to a terminal advisory state.
export function terminalStateForError(error) {
  if (error instanceof AiCliError) {
    if (error.code === 'PROVIDER_ABORTED') return 'cancelled';
    if (error.code === 'PROVIDER_TIMEOUT' || error.code === 'PROVIDER_OUTPUT_LIMIT') return 'blocked';
  }
  return 'failed';
}
