import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

import { AiCliError } from './errors.mjs';

export const AGENT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const YAML_TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const DEFAULT_BODY = 'Follow the user prompt strictly and concisely. Do not invoke unrelated workspace workflows.';
const RAW_BODY = 'Answer directly and concisely using only the provided input.';
const RUNBOOK_BODY = 'Follow the user prompt and referenced runbook strictly and concisely. Do not invoke unrelated workspace workflows.';

const freezePreset = (name, description, tools, skills, mcp, body = DEFAULT_BODY) => Object.freeze({
  name,
  description,
  tools: Object.freeze(tools),
  ...(skills ? { skills: Object.freeze(skills) } : {}),
  ...(mcp ? { mcp } : {}),
  body,
});

export const FOCUSED_AGENT_PRESETS = Object.freeze({
  'studio-discover': freezePreset(
    'studio-discover', 'Focused Studio discovery and preflight agent',
    ['read_file', 'write_file', 'run_command', 'manage_task', 'search_web'],
    ['webmcp', 'source-preflight', 'media-fetch', 'script-coverage-qa', 'webmcp-media-kit'], 'webmcp',
    [
      'Read context-bundle.md first (`profileId`, `maxEp`/`nextEpStart`, `usedSourceIds`, channel DNA, tracked sources/competitors).',
      'Use the 2-step competitor tracing workflow: browse competitor page/feed via `webmcp` MCP/CLI with channel `profileId` -> run `competitor_probe.py all --feed <runDir>/feed.json --id=<vid> --out-dir <runDir>` -> inspect `frame_*.jpg` via `read_file` to find Douyin/Bilibili origin under `NO_PROVENANCE_NO_VERIFIED_CLAIM`.',
      'Support new season, appending episodes starting `ep >= nextEpStart` without overwriting existing episodes, OR catalog-only updates (`sourceChannels`/`competitors`).',
      'Enforce Hook-First rule: `s[:45]` has no `Tập|Phần|Ep|Episode|Part|#01` prefix and zero CJK.',
      'Write ONLY to `<manifestPath>` (`staging-manifest.json`); never edit channel JSONs directly.',
      'On CAPTCHA or login wall, try `webmcp captcha` or write `checkpoint.json` (`reason`, `url`, `profileSlug`, `message`) and exit non-zero. Do not invoke unrelated workspace workflows.',
    ].join('\n'),
  ),
  'studio-producer': freezePreset(
    'studio-producer', 'Focused Studio media production and QA agent',
    ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task', 'search_web'],
    [
      'webmcp', 'media-fetch', 'source-preflight', 'webmcp-media-kit',
      'media-qa-gate', 'media-batch-ops', 'script-coverage-qa', 'subtitle-scan',
    ], 'webmcp',
    [
      'Follow Gate -1 (`project_profile --check-readiness`) -> Gate 0 (`media-fetch` + `unified_preflight.py`) -> Gate 0.5 (`qa_gate.py pre-render-check`) -> Gate 1 (`audio_post_qc`) -> Gate 2.5 (`qa_gate.py script-audit`) -> render (`run_lane.py` or `paced_batch_runner.py` with explicit `--tts`, `--device`, `--rebuild`) -> Gate 4 (`qa_gate.py verify --episode <ep> --visual-qa --visual-qa-mode <qaMode>`).',
      'MUST inspect `visual_qa_report.json` + `sheets/*.jpg` via `read_file`. Do not invoke unrelated workspace workflows.',
    ].join('\n'),
  ),
  'fb-desktop': freezePreset(
    'fb-desktop', 'Focused Facebook channel automation agent (desktop)',
    ['read_file', 'run_command', 'manage_task', 'edit_file', 'write_file'],
    ['webmcp', 'webmcp-vault', 'gyga-facebook', 'webmcp-fleet-window', 'cua-desktop-automation'], 'webmcp', RUNBOOK_BODY,
  ),
  'fb-mobile': freezePreset(
    'fb-mobile', 'Focused Facebook channel automation agent (mobile)',
    ['read_file', 'run_command', 'manage_task'],
    ['webmcp-adb-automation', 'gyga-facebook', 'webmcp-vault', 'webmcp'], null, RUNBOOK_BODY,
  ),
  'bridge-raw': freezePreset('bridge-raw', 'Minimal raw bridge agent', [], null, null, RAW_BODY),
  'bridge-raw-media': freezePreset('bridge-raw-media', 'Minimal raw bridge agent', ['read_file'], null, null, RAW_BODY),
});

function assertValidAgentName(name) {
  if (typeof name !== 'string' || !AGENT_NAME_PATTERN.test(name)) {
    throw new AiCliError('INVALID_INPUT', 'Focused agent name must match /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/', {
      exitCode: 2, details: { agent: name ?? null },
    });
  }
  return name;
}

function resolvePresetOrSpec(nameOrSpec) {
  if (typeof nameOrSpec === 'string') {
    const preset = FOCUSED_AGENT_PRESETS[assertValidAgentName(nameOrSpec)];
    if (!preset) {
      throw new AiCliError('INVALID_INPUT', `Unknown focused agent preset: ${nameOrSpec}`, {
        exitCode: 2, details: { agent: nameOrSpec, knownPresets: Object.keys(FOCUSED_AGENT_PRESETS) },
      });
    }
    return preset;
  }
  if (!nameOrSpec || typeof nameOrSpec !== 'object' || Array.isArray(nameOrSpec)) {
    throw new AiCliError('INVALID_INPUT', 'Focused agent spec must be a preset name or object', { exitCode: 2 });
  }
  assertValidAgentName(nameOrSpec.name);
  return nameOrSpec;
}

function sanitizeYamlTokens(values, label) {
  if (!Array.isArray(values)) return [];
  return values.map((raw) => {
    const token = String(raw ?? '').trim();
    if (!YAML_TOKEN_PATTERN.test(token)) {
      throw new AiCliError('INVALID_INPUT', `Invalid ${label} entry in focused agent spec`, { exitCode: 2 });
    }
    return token;
  });
}

const formatYamlList = (key, items) => (
  items.length === 0 ? [`${key}: []`] : [`${key}:`, ...items.map((item) => `  - ${item}`)]
);

export function listFocusedAgentPresets() {
  return Object.values(FOCUSED_AGENT_PRESETS).map((preset) => ({
    name: preset.name,
    description: preset.description,
    tools: [...preset.tools],
    ...(preset.skills ? { skills: [...preset.skills] } : {}),
    ...(preset.mcp ? { mcp: preset.mcp } : {}),
  }));
}

export function resolveWebmcpBin(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  const override = typeof safeEnv.WEBMCP_BIN === 'string' ? safeEnv.WEBMCP_BIN.trim() : '';
  if (override) return override;
  const home = safeEnv.HOME || homedir();
  const candidates = [
    join(home, '.local', 'bin', 'webmcp'), '/opt/homebrew/bin/webmcp', '/usr/local/bin/webmcp',
    ...String(safeEnv.PATH || '').split(delimiter).filter(Boolean).map((dir) => join(dir, 'webmcp')),
  ];
  for (const candidate of candidates) {
    try { accessSync(candidate, constants.X_OK); return candidate; } catch {}
  }
  return '';
}

export function renderFocusedAgentMarkdown(specOrName, opts = {}) {
  const spec = resolvePresetOrSpec(specOrName);
  const name = spec.name;
  const description = String(spec.description || `Focused agent ${name}`).replace(/[\r\n\0]+/g, ' ').trim();
  const tools = sanitizeYamlTokens(spec.tools, 'tool');
  const skills = sanitizeYamlTokens(spec.skills, 'skill');
  const webmcpBin = opts.webmcpBin !== undefined ? String(opts.webmcpBin || '').trim() : resolveWebmcpBin(opts.env);

  const lines = [
    '---', `name: ${name}`, `description: ${JSON.stringify(description)}`,
    'mainAgent: true', 'subagent: false', 'inheritCustomizations: false', 'inheritMcp: false', 'excludeDefaultComponents: true',
    ...formatYamlList('tools', tools),
  ];
  if (skills.length > 0) lines.push(...formatYamlList('skills', skills));
  if (spec.mcp === 'webmcp' && webmcpBin) {
    lines.push('mcpServers:', '  webmcp:', `    command: ${JSON.stringify(webmcpBin)}`, '    args: ["mcp"]');
  }
  lines.push('---', String(spec.body || DEFAULT_BODY).replace(/\0/g, '').trim());
  return `${lines.join('\n')}\n`;
}

export function ensureFocusedAgent(nameOrSpec, { agentsDir, webmcpBin, force = false, env } = {}) {
  const spec = resolvePresetOrSpec(nameOrSpec);
  const name = spec.name;
  const activeEnv = env || process.env;
  const resolvedDir = agentsDir || activeEnv.WEBMCP_AGY_AGENTS_DIR || join(activeEnv.HOME || homedir(), '.gemini', 'config', 'agents');
  const filePath = join(resolvedDir, `${name}.md`);
  const markdown = renderFocusedAgentMarkdown(spec, { webmcpBin, env: activeEnv });

  if (!force && existsSync(filePath)) {
    try {
      if (readFileSync(filePath, 'utf8') === markdown) {
        return { ok: true, name, filePath, changed: false, preset: Object.hasOwn(FOCUSED_AGENT_PRESETS, name) };
      }
    } catch {}
  }
  mkdirSync(resolvedDir, { recursive: true, mode: 0o700 });
  const tmpPath = join(resolvedDir, `.${name}.${process.pid}.${Date.now().toString(36)}.tmp`);
  try {
    writeFileSync(tmpPath, markdown, { mode: 0o600 });
    renameSync(tmpPath, filePath);
  } catch (error) {
    try { rmSync(tmpPath, { force: true }); } catch {}
    throw error;
  }
  return { ok: true, name, filePath, changed: true, preset: Object.hasOwn(FOCUSED_AGENT_PRESETS, name) };
}
