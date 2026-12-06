import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import {
  ensureFocusedAgent,
  FOCUSED_AGENT_PRESETS,
  listFocusedAgentPresets,
  renderFocusedAgentMarkdown,
  resolveWebmcpBin,
} from '../src/agy-focused-agent.mjs';
import * as providersIndex from '../src/providers/index.mjs';
import { describeGenerateDryRun, generate } from '../src/client.mjs';

const bin = fileURLToPath(new URL('../bin/webmcp-ai.mjs', import.meta.url));
const fakeBin = fileURLToPath(new URL('./fixtures/fake-ai-cli.mjs', import.meta.url));
chmodSync(fakeBin, 0o755);

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('re-exports focused agent helpers from src/providers/index.mjs', () => {
  assert.equal(providersIndex.FOCUSED_AGENT_PRESETS, FOCUSED_AGENT_PRESETS);
  assert.equal(providersIndex.listFocusedAgentPresets, listFocusedAgentPresets);
  assert.equal(providersIndex.renderFocusedAgentMarkdown, renderFocusedAgentMarkdown);
  assert.equal(providersIndex.ensureFocusedAgent, ensureFocusedAgent);
});

test('all 6 presets match exact tool, skill, and mcp definitions', () => {
  const presets = listFocusedAgentPresets();
  assert.deepEqual(
    presets.map((p) => p.name),
    ['studio-discover', 'studio-producer', 'fb-desktop', 'fb-mobile', 'bridge-raw', 'bridge-raw-media'],
  );

  assert.deepEqual(FOCUSED_AGENT_PRESETS['studio-discover'].tools, ['read_file', 'write_file', 'run_command', 'manage_task', 'search_web']);
  assert.deepEqual(FOCUSED_AGENT_PRESETS['studio-discover'].skills, ['webmcp', 'source-preflight', 'media-fetch', 'script-coverage-qa', 'webmcp-media-kit']);
  assert.equal(FOCUSED_AGENT_PRESETS['studio-discover'].mcp, 'webmcp');
  assert.match(FOCUSED_AGENT_PRESETS['studio-discover'].body, /staging-manifest\.json/);
  assert.match(FOCUSED_AGENT_PRESETS['studio-discover'].body, /checkpoint\.json/);

  assert.deepEqual(FOCUSED_AGENT_PRESETS['studio-producer'].tools, ['read_file', 'edit_file', 'write_file', 'run_command', 'manage_task', 'search_web']);
  assert.deepEqual(FOCUSED_AGENT_PRESETS['studio-producer'].skills, [
    'webmcp', 'media-fetch', 'source-preflight', 'webmcp-media-kit',
    'media-qa-gate', 'media-batch-ops', 'script-coverage-qa', 'subtitle-scan',
  ]);
  assert.equal(FOCUSED_AGENT_PRESETS['studio-producer'].mcp, 'webmcp');
  assert.match(FOCUSED_AGENT_PRESETS['studio-producer'].body, /Gate 1.*audio_post_qc/);
  assert.match(FOCUSED_AGENT_PRESETS['studio-producer'].body, /visual_qa_report\.json/);

  assert.deepEqual(FOCUSED_AGENT_PRESETS['fb-desktop'].tools, ['read_file', 'run_command', 'manage_task', 'edit_file', 'write_file']);
  assert.deepEqual(FOCUSED_AGENT_PRESETS['fb-desktop'].skills, ['webmcp', 'webmcp-vault', 'gyga-facebook', 'webmcp-fleet-window', 'cua-desktop-automation']);
  assert.equal(FOCUSED_AGENT_PRESETS['fb-desktop'].mcp, 'webmcp');

  assert.deepEqual(FOCUSED_AGENT_PRESETS['fb-mobile'].tools, ['read_file', 'run_command', 'manage_task']);
  assert.deepEqual(FOCUSED_AGENT_PRESETS['fb-mobile'].skills, ['webmcp-adb-automation', 'gyga-facebook', 'webmcp-vault', 'webmcp']);
  assert.equal(FOCUSED_AGENT_PRESETS['fb-mobile'].mcp, undefined);

  assert.deepEqual(FOCUSED_AGENT_PRESETS['bridge-raw'].tools, []);
  assert.equal(FOCUSED_AGENT_PRESETS['bridge-raw'].skills, undefined);
  assert.equal(FOCUSED_AGENT_PRESETS['bridge-raw'].mcp, undefined);

  assert.deepEqual(FOCUSED_AGENT_PRESETS['bridge-raw-media'].tools, ['read_file']);
  assert.equal(FOCUSED_AGENT_PRESETS['bridge-raw-media'].skills, undefined);
  assert.equal(FOCUSED_AGENT_PRESETS['bridge-raw-media'].mcp, undefined);
});

test('renderFocusedAgentMarkdown enforces YAML frontmatter contract and omits empty blocks', () => {
  const discoverMd = renderFocusedAgentMarkdown('studio-discover', { webmcpBin: '/usr/local/bin/webmcp' });
  assert.match(discoverMd, /^---\nname: studio-discover\n/);
  assert.match(discoverMd, /\nmainAgent: true\n/);
  assert.match(discoverMd, /\nsubagent: false\n/);
  assert.match(discoverMd, /\ninheritCustomizations: false\n/);
  assert.match(discoverMd, /\ninheritMcp: false\n/);
  assert.match(discoverMd, /\nexcludeDefaultComponents: true\n/);
  assert.match(discoverMd, /\ntools:\n  - read_file\n  - write_file\n/);
  assert.match(discoverMd, /\nskills:\n  - webmcp\n[\s\S]*  - media-fetch\n[\s\S]*  - webmcp-media-kit\n/);
  assert.match(discoverMd, /\nmcpServers:\n  webmcp:\n    command: "\/usr\/local\/bin\/webmcp"\n    args: \["mcp"\]\n---\n/);

  const producerMd = renderFocusedAgentMarkdown('studio-producer', { webmcpBin: '/usr/local/bin/webmcp' });
  assert.match(producerMd, /^---\nname: studio-producer\n/);
  assert.match(producerMd, /\nskills:\n  - webmcp\n[\s\S]*  - script-coverage-qa\n  - subtitle-scan\n/);
  assert.equal(producerMd.includes('transcript-fuse'), false);
  assert.equal(producerMd.includes('voice-selector'), false);
  assert.match(producerMd, /audio_post_qc/);

  const discoverNoBin = renderFocusedAgentMarkdown('studio-discover', { webmcpBin: '' });
  assert.equal(discoverNoBin.includes('mcpServers:'), false);

  const mobileMd = renderFocusedAgentMarkdown('fb-mobile', { webmcpBin: '/usr/local/bin/webmcp' });
  assert.equal(mobileMd.includes('mcpServers:'), false);
  assert.match(mobileMd, /\nskills:\n  - webmcp-adb-automation\n/);

  const rawMd = renderFocusedAgentMarkdown('bridge-raw', { webmcpBin: '/usr/local/bin/webmcp' });
  assert.match(rawMd, /\ntools: \[\]\n/);
  assert.equal(rawMd.includes('skills:'), false);
  assert.equal(rawMd.includes('mcpServers:'), false);

  const rawMediaMd = renderFocusedAgentMarkdown('bridge-raw-media');
  assert.match(rawMediaMd, /\ntools:\n  - read_file\n/);
  assert.equal(rawMediaMd.includes('skills:'), false);
  assert.equal(rawMediaMd.includes('mcpServers:'), false);
});

test('resolveWebmcpBin supports WEBMCP_BIN, PATH lookup, and empty miss', () => {
  assert.equal(resolveWebmcpBin({ WEBMCP_BIN: '/opt/webmcp' }), '/opt/webmcp');

  const binDir = makeTempDir('webmcp-bin-path-');
  const emptyHome = makeTempDir('webmcp-empty-home-');
  try {
    const fakeWebmcp = join(binDir, 'webmcp');
    writeFileSync(fakeWebmcp, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    assert.equal(resolveWebmcpBin({ HOME: emptyHome, PATH: binDir }), fakeWebmcp);
    assert.equal(resolveWebmcpBin({ HOME: emptyHome, PATH: '' }), '');
  } finally {
    rmSync(binDir, { recursive: true, force: true });
    rmSync(emptyHome, { recursive: true, force: true });
  }
});

test('ensureFocusedAgent writes atomically with 0o600, is idempotent, and honors force', () => {
  const agentsDir = makeTempDir('webmcp-agents-dir-');
  try {
    const first = ensureFocusedAgent('fb-desktop', { agentsDir, webmcpBin: '/bin/webmcp' });
    assert.equal(first.ok, true);
    assert.equal(first.name, 'fb-desktop');
    assert.equal(first.filePath, join(agentsDir, 'fb-desktop.md'));
    assert.equal(first.changed, true);
    assert.equal(first.preset, true);
    assert.equal(statSync(first.filePath).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(agentsDir), ['fb-desktop.md']);

    const second = ensureFocusedAgent('fb-desktop', { agentsDir, webmcpBin: '/bin/webmcp' });
    assert.equal(second.changed, false);

    const forced = ensureFocusedAgent('fb-desktop', { agentsDir, webmcpBin: '/bin/webmcp', force: true });
    assert.equal(forced.changed, true);

    const custom = ensureFocusedAgent({ name: 'custom-one', tools: ['read_file'] }, { agentsDir });
    assert.equal(custom.changed, true);
    assert.equal(custom.preset, false);
  } finally {
    rmSync(agentsDir, { recursive: true, force: true });
  }
});

test('ensureFocusedAgent and renderFocusedAgentMarkdown reject invalid names and unknown presets', () => {
  for (const bad of ['../escape', '', 'bad/slash', 'space name', 'unknown-preset']) {
    assert.throws(() => ensureFocusedAgent(bad), (err) => err.code === 'INVALID_INPUT');
  }
  assert.throws(() => renderFocusedAgentMarkdown(null), (err) => err.code === 'INVALID_INPUT');
  assert.throws(() => renderFocusedAgentMarkdown({ name: '../bad' }), (err) => err.code === 'INVALID_INPUT');
});

test('agy supports agentMode auto with --full, rejects auto in bounded mode, and uses stream-json when eventsRequested', () => {
  const workspace = makeTempDir('webmcp-agy-auto-');
  try {
    assert.throws(
      () => describeGenerateDryRun({
        provider: 'agy',
        prompt: 'auto bounded probe',
        agentMode: 'auto',
        agent: 'studio-discover',
        workspace,
      }),
      (err) => err.code === 'INVALID_INPUT' && /--full/.test(err.message),
    );

    const dry = describeGenerateDryRun({
      provider: 'agy',
      prompt: 'auto mode probe',
      agentMode: 'auto',
      agent: 'studio-discover',
      accessProfile: 'full',
      workspace,
    });
    const modeIndex = dry.args.indexOf('--mode');
    assert.ok(modeIndex >= 0);
    assert.equal(dry.args[modeIndex + 1], 'auto');
    const agentIndex = dry.args.indexOf('--agent');
    assert.ok(agentIndex >= 0);
    assert.equal(dry.args[agentIndex + 1], 'studio-discover');

    const streamInv = providersIndex.getProvider('agy').buildInvocation({
      prompt: 'small prompt',
      timeoutMs: 1000,
      accessProfile: 'full',
      agentMode: 'auto',
      agent: 'studio-discover',
      eventsRequested: true,
    });
    assert.deepEqual(streamInv.args.slice(0, 4), ['--input-format', 'stream-json', '--output-format', 'stream-json']);
    assert.ok(streamInv.stdin && streamInv.stdin.includes('"small prompt"'));
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('client.generate auto-hydrates focused agent preset in Node host before stripping WEBMCP_* env', async () => {
  const agentsDir = makeTempDir('webmcp-agy-hydrate-');
  const workspace = makeTempDir('webmcp-agy-ws-');
  try {
    // Dry-run must NOT write agent markdown.
    describeGenerateDryRun({
      provider: 'agy',
      prompt: 'dry run probe',
      agent: 'studio-discover',
      agentMode: 'auto',
      accessProfile: 'full',
      workspace,
      env: { ...process.env, WEBMCP_AGY_AGENTS_DIR: agentsDir },
    });
    assert.equal(existsSync(join(agentsDir, 'studio-discover.md')), false);

    // Non-dry-run generate() hydrates preset in Node host before spawning agy.
    const result = await generate({
      provider: 'agy',
      prompt: 'discover probe',
      agent: 'studio-discover',
      agentMode: 'auto',
      accessProfile: 'full',
      workspace,
      env: {
        ...process.env,
        AGY_BIN: fakeBin,
        FAKE_PROVIDER: 'agy',
        WEBMCP_BIN: '/opt/custom/webmcp',
        WEBMCP_AGY_AGENTS_DIR: agentsDir,
      },
    });
    assert.equal(result.ok, true);
    const mdPath = join(agentsDir, 'studio-discover.md');
    assert.equal(existsSync(mdPath), true);
    const content = readFileSync(mdPath, 'utf8');
    assert.match(content, /name: studio-discover/);
    assert.match(content, /command: "\/opt\/custom\/webmcp"/);
  } finally {
    rmSync(agentsDir, { recursive: true, force: true });
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('CLI agents presets and agents ensure commands work in JSON and text modes', () => {
  const agentsDir = makeTempDir('webmcp-cli-agents-');
  try {
    const presetsJson = spawnSync(process.execPath, [bin, 'agents', 'presets', '--json'], { encoding: 'utf8' });
    assert.equal(presetsJson.status, 0, presetsJson.stderr);
    const presetsPayload = JSON.parse(presetsJson.stdout);
    assert.equal(presetsPayload.ok, true);
    assert.equal(presetsPayload.presets.length, 6);

    const presetsText = spawnSync(process.execPath, [bin, 'agents', 'presets'], { encoding: 'utf8' });
    assert.equal(presetsText.status, 0, presetsText.stderr);
    assert.match(presetsText.stdout, /studio-discover\t/);

    const ensureFirst = spawnSync(
      process.execPath,
      [bin, 'agents', 'ensure', 'studio-producer', '--agents-dir', agentsDir, '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(ensureFirst.status, 0, ensureFirst.stderr);
    const firstPayload = JSON.parse(ensureFirst.stdout);
    assert.equal(firstPayload.ok, true);
    assert.equal(firstPayload.name, 'studio-producer');
    assert.equal(firstPayload.changed, true);
    assert.equal(existsSync(firstPayload.filePath), true);

    const ensureSecond = spawnSync(
      process.execPath,
      [bin, 'agents', 'ensure', 'studio-producer', '--agents-dir', agentsDir],
      { encoding: 'utf8' },
    );
    assert.equal(ensureSecond.status, 0, ensureSecond.stderr);
    assert.match(ensureSecond.stdout, /^studio-producer\t.*\tunchanged\n$/);

    const ensureForce = spawnSync(
      process.execPath,
      [bin, 'agents', 'ensure', 'studio-producer', '--agents-dir', agentsDir, '--force', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(ensureForce.status, 0, ensureForce.stderr);
    assert.equal(JSON.parse(ensureForce.stdout).changed, true);

    const missingName = spawnSync(process.execPath, [bin, 'agents', 'ensure', '--json'], { encoding: 'utf8' });
    assert.equal(missingName.status, 2);
    assert.equal(JSON.parse(missingName.stdout).error.code, 'USAGE_ERROR');

    const badName = spawnSync(process.execPath, [bin, 'agents', 'ensure', '../bad', '--json'], { encoding: 'utf8' });
    assert.equal(badName.status, 2);
    assert.equal(JSON.parse(badName.stdout).error.code, 'INVALID_INPUT');
  } finally {
    rmSync(agentsDir, { recursive: true, force: true });
  }
});

test('agy-focused-agent edge branches: stale rewrite, env.HOME isolation, YAML injection defense, and atomic tmp cleanup', async () => {
  assert.equal(typeof resolveWebmcpBin(null), 'string');
  const customMd = renderFocusedAgentMarkdown(
    { name: 'custom-bare', description: 'Line1\ninjected: true', tools: null, skills: null, body: null },
    { webmcpBin: '' },
  );
  assert.match(customMd, /name: custom-bare/);
  assert.match(customMd, /description: "Line1 injected: true"/);
  assert.match(customMd, /tools: \[\]/);
  assert.equal(customMd.includes('skills:'), false);
  assert.equal(customMd.includes('mcpServers:'), false);
  assert.throws(
    () => renderFocusedAgentMarkdown({ name: 'bad-tool', tools: ['read_file\ninjected: true'] }),
    (err) => err.code === 'INVALID_INPUT',
  );

  const isolatedHome = makeTempDir('webmcp-home-isolated-');
  const agentsDir = makeTempDir('webmcp-edge-agents-');
  const workspace = makeTempDir('webmcp-edge-ws-');
  try {
    // env.HOME isolation when WEBMCP_AGY_AGENTS_DIR is unset
    const homeHydrated = ensureFocusedAgent('bridge-raw', { env: { HOME: isolatedHome } });
    assert.equal(homeHydrated.filePath, join(isolatedHome, '.gemini', 'config', 'agents', 'bridge-raw.md'));
    assert.equal(existsSync(homeHydrated.filePath), true);

    // Stale existing file rewrites without force
    const target = join(agentsDir, 'bridge-raw.md');
    writeFileSync(target, 'stale content\n', { mode: 0o600 });
    const rewritten = ensureFocusedAgent('bridge-raw', { env: { ...process.env, WEBMCP_AGY_AGENTS_DIR: agentsDir } });
    assert.equal(rewritten.changed, true);
    assert.match(readFileSync(target, 'utf8'), /name: bridge-raw/);

    // Atomic rename failure inside writable dir (target is a directory) cleans up .tmp file
    const dirTarget = join(agentsDir, 'bridge-raw-media.md');
    mkdirSync(dirTarget);
    assert.throws(() => ensureFocusedAgent('bridge-raw-media', { agentsDir }));
    assert.deepEqual(readdirSync(agentsDir).filter((f) => f.endsWith('.tmp')), []);

    // client.generate() cleans up policyWorkspace/invocation if ensureFocusedAgent throws
    await assert.rejects(
      generate({
        provider: 'agy',
        prompt: 'cleanup check',
        agent: 'bridge-raw-media',
        accessProfile: 'full',
        workspace,
        env: { ...process.env, AGY_BIN: fakeBin, FAKE_PROVIDER: 'agy', WEBMCP_AGY_AGENTS_DIR: agentsDir },
      }),
    );
  } finally {
    rmSync(isolatedHome, { recursive: true, force: true });
    rmSync(agentsDir, { recursive: true, force: true });
    rmSync(workspace, { recursive: true, force: true });
  }
});
