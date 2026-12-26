import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { resolveAgyArtifacts } from '../src/artifacts.mjs';
import { describeGenerateDryRun, ensureAgyModelAvailable, resetAgyModelsCache } from '../src/client.mjs';
import { EVENT_STATES } from '../src/events.mjs';
import { describeModel, describeProviderEffort, effortRejection } from '../src/model-capabilities.mjs';
import { classifyProviderExit } from '../src/process-runner.mjs';
import { opencodeProvider } from '../src/providers/opencode.mjs';
import { withV2Db } from './fixtures/opencode-v2-db.mjs';

const bin = fileURLToPath(new URL('../bin/webmcp-ai.mjs', import.meta.url));
const fakeBin = fileURLToPath(new URL('./fixtures/fake-ai-cli.mjs', import.meta.url));
chmodSync(fakeBin, 0o755);

function run(args, { env = {}, cwd = '/tmp' } = {}) {
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    cwd,
    env: withV2Db({
      ...process.env,
      AGY_BIN: fakeBin,
      CLAUDE_BIN: fakeBin,
      CODEX_BIN: fakeBin,
      OPENCODE_BIN: fakeBin,
      ...env,
    }),
  });
}

function runRaw(args, { env = {} } = {}) {
  const { AGY_BIN, CLAUDE_BIN, CODEX_BIN, OPENCODE_BIN, ...base } = process.env;
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    cwd: '/tmp',
    env: { ...base, ...env },
  });
}

test('describeModel surfaces provider limits and per-model effort support', () => {
  const opus = describeModel('agy', 'claude-opus-4-6-thinking');
  assert.equal(opus.supportsEffort, false);
  assert.equal(opus.maxPromptBytes, 4 * 1024 * 1024);
  assert.equal(opus.artifacts, 'brain-fallback');
  assert.deepEqual(opus.effortValues, []);

  for (const tier of ['low', 'medium', 'high', 'xhigh']) {
    const gemini = describeModel('agy', `gemini-4-hydrogen-${tier}`);
    assert.equal(gemini.known, true);
    assert.equal(gemini.supportsEffort, false);
    assert.deepEqual(gemini.effortValues, []);
    const helium = describeModel('agy', `gemini-helium-${tier}`);
    assert.equal(helium.known, true);
    assert.equal(helium.supportsEffort, false);
    assert.deepEqual(helium.effortValues, []);
  }

  const museEmber = describeModel('opencode', 'opencode-go/muse-ember-1.1');
  assert.equal(museEmber.known, true);
  assert.equal(museEmber.supportsEffort, true);
  assert.deepEqual(museEmber.effortValues, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(museEmber.defaultEffort, 'high');

  const historicalMuse = describeModel('opencode', 'opencode-go/muse-spark-1.3-contributor');
  assert.equal(historicalMuse.known, true);
  assert.deepEqual(historicalMuse.effortValues, ['low', 'medium', 'high', 'xhigh']);
  assert.equal(historicalMuse.defaultEffort, 'xhigh');

  const directMuse = describeModel('opencode', 'openrouter/meta/muse-spark-1.3-contributor');
  assert.equal(directMuse.known, true);
  assert.equal(directMuse.supportsEffort, true);
  assert.deepEqual(directMuse.effortValues, ['high']);
  assert.equal(directMuse.defaultEffort, null);
  assert.equal(directMuse.note, 'Direct OpenRouter evidence covers high effort only');

  const glm = describeModel('opencode', '9router/glm-5.3-flash');
  assert.equal(glm.known, true);
  assert.equal(glm.supportsEffort, false);
  assert.deepEqual(glm.effortValues, []);

  const unknown = describeModel('opencode', 'opencode-go/not-a-real-model');
  assert.equal(unknown.known, false);
  assert.equal(unknown.supportsEffort, null);
  assert.equal(describeModel('opencode', 'opencode-go/union-alpha').known, false);
  assert.equal(describeModel('nope', 'x'), null);
  assert.equal(describeModel('agy', '').model, null);
});

test('effortRejection only fires for a known effort-refusing model', () => {
  assert.equal(effortRejection({ providerId: 'agy', modelId: 'claude-opus-4-6-thinking', effort: 'high' }).allowedEfforts.length, 0);
  assert.equal(effortRejection({ providerId: 'opencode', modelId: '9router/glm-5.3-flash', effort: 'high' }).allowedEfforts.length, 0);
  assert.equal(effortRejection({ providerId: 'agy', modelId: 'gemini-4-hydrogen-high', effort: 'high' }).allowedEfforts.length, 0);
  assert.equal(effortRejection({ providerId: 'agy', modelId: 'gemini-4-hydrogen-high', effort: null }), null);
  assert.equal(effortRejection({ providerId: 'opencode', modelId: 'opencode-go/unknown', effort: 'xhigh' }), null);
  assert.equal(effortRejection({ providerId: 'agy', modelId: 'claude-opus-4-6-thinking', effort: null }), null);
});

test('generate dry-run rejects a known unsupported --effort before spawn', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-effort-'));
  try {
    assert.throws(
      () => describeGenerateDryRun({
        provider: 'agy', prompt: 'x', model: 'claude-opus-4-6-thinking', effort: 'high', workspace, env: {},
      }),
      (error) => error.code === 'UNSUPPORTED_EFFORT',
    );
    assert.throws(
      () => describeGenerateDryRun({
        provider: 'agy', prompt: 'x', model: 'gemini-4-hydrogen-high', effort: 'high', workspace, env: {},
      }),
      (error) => error.code === 'UNSUPPORTED_EFFORT',
    );
    const ok = describeGenerateDryRun({
      provider: 'agy', prompt: 'x', model: 'gemini-4-hydrogen-high', workspace, env: {},
    });
    assert.equal(ok.dryRun, true);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('describeProviderEffort exposes the closed set only for agy/claude', () => {
  assert.deepEqual(describeProviderEffort('agy'), { values: ['low', 'medium', 'high', 'xhigh', 'max'] });
  assert.deepEqual(describeProviderEffort('claude'), { values: ['low', 'medium', 'high', 'xhigh', 'max'] });
  assert.equal(describeProviderEffort('codex'), null);
  assert.equal(describeProviderEffort('opencode'), null);
  assert.equal(describeProviderEffort('nope'), null);
});

test('effortRejection layers a provider-level closed set under the model-level override', () => {
  // Layer 2 (provider): a value outside the provider's documented set fails
  // even for a model with no per-model evidence at all.
  assert.equal(effortRejection({ providerId: 'agy', modelId: null, effort: 'xhigh' }), null);
  assert.deepEqual(effortRejection({ providerId: 'agy', modelId: null, effort: 'none' }), {
    allowedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], note: null,
  });
  assert.equal(effortRejection({ providerId: 'agy', modelId: null, effort: 'max' }), null);
  assert.equal(effortRejection({ providerId: 'claude', modelId: null, effort: 'xhigh' }), null);
  assert.equal(effortRejection({ providerId: 'claude', modelId: null, effort: 'max' }), null);
  assert.deepEqual(effortRejection({ providerId: 'claude', modelId: null, effort: 'none' }), {
    allowedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], note: null,
  });
  // Layer 1 (model) still wins: a model positively known to reject --effort
  // is rejected for every value, even one the provider's own list allows.
  const opusReject = effortRejection({ providerId: 'agy', modelId: 'claude-opus-4-6-thinking', effort: 'max' });
  assert.ok(opusReject);
  assert.deepEqual(opusReject.allowedEfforts, []);
  // codex/opencode have no documented provider closed set: an unknown model
  // still fails open regardless of the effort string.
  assert.equal(effortRejection({ providerId: 'codex', modelId: null, effort: 'xhigh' }), null);
  assert.equal(effortRejection({ providerId: 'opencode', modelId: 'opencode-go/unknown', effort: 'nonsense' }), null);
});

test('generate dry-run enforces the agy/claude provider-level effort closed set before spawn', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-provider-effort-'));
  try {
    assert.throws(
      () => describeGenerateDryRun({
        provider: 'agy', prompt: 'x', effort: 'none', workspace, env: {},
      }),
      (error) => error.code === 'UNSUPPORTED_EFFORT' && error.details.provider === 'agy',
    );
    const agyXhigh = describeGenerateDryRun({
      provider: 'agy', prompt: 'x', effort: 'xhigh', workspace, env: {},
    });
    assert.equal(agyXhigh.dryRun, true);
    const agyMax = describeGenerateDryRun({
      provider: 'agy', prompt: 'x', effort: 'max', workspace, env: {},
    });
    assert.equal(agyMax.dryRun, true);
    const claudeXhigh = describeGenerateDryRun({
      provider: 'claude', prompt: 'x', effort: 'xhigh', workspace, env: {},
    });
    assert.equal(claudeXhigh.dryRun, true);
    const claudeMax = describeGenerateDryRun({
      provider: 'claude', prompt: 'x', effort: 'max', workspace, env: {},
    });
    assert.equal(claudeMax.dryRun, true);
    assert.throws(
      () => describeGenerateDryRun({
        provider: 'claude', prompt: 'x', effort: 'none', workspace, env: {},
      }),
      (error) => error.code === 'UNSUPPORTED_EFFORT' && error.details.provider === 'claude',
    );
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('providers list and models inspect expose provider-level effort values for agy/claude only', () => {
  const providers = run(['providers', 'list', '--json']);
  assert.equal(providers.status, 0, providers.stderr);
  const list = JSON.parse(providers.stdout).providers;
  assert.deepEqual(list.find((p) => p.id === 'agy').capabilities.effort, { values: ['low', 'medium', 'high', 'xhigh', 'max'] });
  assert.deepEqual(list.find((p) => p.id === 'claude').capabilities.effort, { values: ['low', 'medium', 'high', 'xhigh', 'max'] });
  assert.equal(list.find((p) => p.id === 'codex').capabilities.effort, undefined);
  assert.equal(list.find((p) => p.id === 'opencode').capabilities.effort, undefined);

  const inspect = run(['models', 'inspect', '--provider', 'agy', '--json']);
  assert.equal(inspect.status, 0, inspect.stderr);
  assert.deepEqual(JSON.parse(inspect.stdout).capabilities.effort, { values: ['low', 'medium', 'high', 'xhigh', 'max'] });
});

test('models inspect exposes the per-model surface', () => {
  const result = run(['models', 'inspect', '--provider', 'agy', '--model', 'claude-opus-4-6-thinking', '--json']);
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.supportsEffort, false);
  assert.equal(payload.maxPromptBytes, 4 * 1024 * 1024);
  assert.equal(payload.capabilities.modelDiscovery, true);
});

test('models inspect exposes exact direct OpenRouter metadata', () => {
  const result = run([
    'models', 'inspect', '--provider', 'opencode',
    '--model', 'openrouter/meta/muse-spark-1.3-contributor', '--json',
  ]);
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.known, true);
  assert.equal(payload.supportsEffort, true);
  assert.deepEqual(payload.effortValues, ['high']);
  assert.equal(payload.defaultEffort, null);
  assert.equal(payload.note, 'Direct OpenRouter evidence covers high effort only');
});

test('preflight reports providers and the external quota pointer without spawning', () => {
  const result = run(['preflight', '--json']);
  assert.equal(result.status, 0, result.stderr);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.ok, true);
  assert.deepEqual(payload.providers.map((provider) => provider.id), ['agy', 'claude', 'codex', 'opencode']);
  assert.equal(payload.providers.every((provider) => provider.installed === true), true);
  assert.equal(payload.quota.owner, 'companion');
  assert.match(payload.quota.service, /:8421\/api\/quotas$/);
  assert.equal(payload.quota.app, 'apps/ai-cli-usage-tray');
});

test('preflight resolves bare provider names against PATH, not by assumption', () => {
  const missing = runRaw(['preflight', '--json'], { env: { PATH: '/nonexistent-webmcp-ai-path' } });
  assert.equal(missing.status, 0, missing.stderr);
  assert.equal(JSON.parse(missing.stdout).providers.every((provider) => provider.installed === false), true);

  const dir = mkdtempSync(join(tmpdir(), 'webmcp-ai-path-'));
  try {
    writeFileSync(join(dir, 'agy'), '#!/bin/sh\n');
    chmodSync(join(dir, 'agy'), 0o755);
    const found = runRaw(['preflight', '--json'], { env: { PATH: dir } });
    const providers = JSON.parse(found.stdout).providers;
    assert.equal(providers.find((provider) => provider.id === 'agy').installed, true);
    assert.equal(providers.find((provider) => provider.id === 'claude').installed, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveAgyArtifacts respects the time window and ignores empty files', () => {
  const root = mkdtempSync(join(tmpdir(), 'webmcp-ai-brain-'));
  try {
    const nested = join(root, 'run-1');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(nested, 'answer.md'), '# full answer\n');
    writeFileSync(join(nested, 'empty.md'), '   \n');
    const now = Date.now();
    const found = resolveAgyArtifacts({ brainDir: root, sinceMs: now - 10_000, untilMs: now + 10_000 });
    assert.equal(found.length, 1);
    assert.equal(found[0].text, '# full answer\n');
    assert.equal(found[0].digest.length, 16);
    assert.equal(resolveAgyArtifacts({ brainDir: root, sinceMs: now + 10_000, untilMs: now + 20_000 }).length, 0);
    assert.deepEqual(resolveAgyArtifacts({ brainDir: '' }), []);
    assert.deepEqual(resolveAgyArtifacts({ brainDir: root }), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeAgyBrainFake() {
  const dir = mkdtempSync(join(tmpdir(), 'webmcp-ai-agyfake-'));
  const script = join(dir, 'fake-agy.mjs');
  writeFileSync(script, [
    '#!/usr/bin/env node',
    "import { mkdirSync, writeFileSync } from 'node:fs';",
    "import { join } from 'node:path';",
    'const args = process.argv.slice(2);',
    "if (args.includes('--help')) { process.stdout.write('--sandbox --mode --print-timeout --agent --model --effort --conversation --disable-slash-commands\\n'); process.exit(0); }",
    'const brain = process.env.FAKE_AGY_BRAIN;',
    "if (brain) { mkdirSync(join(brain, 'uuid-run'), { recursive: true }); writeFileSync(join(brain, 'uuid-run', 'answer.md'), 'FULL '.repeat(50)); }",
    "process.stdout.write('summary');",
    '',
  ].join('\n'));
  chmodSync(script, 0o755);
  return { dir, script };
}

test('AGY generate recovers the full brain artifact written during the run when opted in', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-artifact-ws-'));
  const brain = mkdtempSync(join(tmpdir(), 'webmcp-ai-brain-live-'));
  const fake = writeAgyBrainFake();
  try {
    const result = run([
      'generate', '--provider', 'agy', '--prompt', 'hi', '--workspace', workspace,
      '--resolve-artifacts', '--agy-brain-dir', brain, '--json',
    ], { env: { AGY_BIN: fake.script, FAKE_AGY_BRAIN: brain } });
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.artifactsResolved, true);
    assert.equal(payload.response.text.startsWith('FULL FULL'), true);
    assert.equal(payload.artifacts.length, 1);
    assert.equal(payload.artifacts[0].kind, 'brain-md');
    assert.equal(payload.artifacts[0].path, undefined);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(brain, { recursive: true, force: true });
    rmSync(fake.dir, { recursive: true, force: true });
  }
});

test('retry-lock rejects a negative value with typed INVALID_INPUT', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-retry-invalid-'));
  try {
    const result = run([
      'generate', '--provider', 'opencode', '--prompt', 'hi', '--workspace', workspace,
      '--retry-lock', '-5', '--json',
    ]);
    assert.notEqual(result.status, 0);
    assert.equal(JSON.parse(result.stdout).error.code, 'INVALID_INPUT');
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('retry-lock rejects an empty value with typed INVALID_INPUT', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-retry-empty-'));
  try {
    const result = run([
      'generate', '--provider', 'opencode', '--prompt', 'hi', '--workspace', workspace,
      '--retry-lock', '', '--json',
    ]);
    assert.notEqual(result.status, 0);
    assert.equal(JSON.parse(result.stdout).error.code, 'INVALID_INPUT');
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('invalid retry-lock leaks no temp artifacts', () => {
  const iso = mkdtempSync(join(tmpdir(), 'webmcp-ai-tmpiso-'));
  try {
    const result = run([
      'generate', '--provider', 'agy', '--prompt', 'hi', '--tool-policy', 'compose-only',
      '--retry-lock', '-5', '--json',
    ], { env: { TMPDIR: iso } });
    assert.notEqual(result.status, 0);
    assert.equal(JSON.parse(result.stdout).error.code, 'INVALID_INPUT');
    assert.deepEqual(readdirSync(iso), []);
  } finally {
    rmSync(iso, { recursive: true, force: true });
  }
});

function writeAlwaysLockedOpencode() {
  const dir = mkdtempSync(join(tmpdir(), 'webmcp-ai-locked-'));
  const script = join(dir, 'locked-opencode.mjs');
  const counter = join(dir, 'count.txt');
  writeFileSync(script, [
    '#!/usr/bin/env node',
    "import { appendFileSync } from 'node:fs';",
    "const args = process.argv.slice(2);",
    "if (args.includes('--version')) { process.stdout.write('locked-opencode 2.0.3\\n'); process.exit(0); }",
    `appendFileSync(${JSON.stringify(counter)}, 'x');`,
    "process.stderr.write('Error: database is locked\\n');",
    'process.exit(1);',
    '',
  ].join('\n'));
  chmodSync(script, 0o755);
  return { dir, script, counter };
}

test('opencode lock is retried with backoff and then reported retryably', async () => {
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-lock-ws-'));
  const locked = writeAlwaysLockedOpencode();
  try {
    const result = run([
      'generate', '--provider', 'opencode', '--prompt', 'hi', '--workspace', workspace,
      '--retry-lock', '2', '--json',
    ], { env: withV2Db({ OPENCODE_BIN: locked.script }) });
    assert.notEqual(result.status, 0);
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.ok, false);
    assert.equal(payload.error.code, 'PROVIDER_DB_LOCKED');
    assert.equal(payload.error.retryable, true);
    assert.equal(readFileSync(locked.counter, 'utf8').length, 3);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(locked.dir, { recursive: true, force: true });
  }
});

test('opencode lock retry can be disabled', () => {
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-lock-ws0-'));
  const locked = writeAlwaysLockedOpencode();
  try {
    const result = run([
      'generate', '--provider', 'opencode', '--prompt', 'hi', '--workspace', workspace,
      '--retry-lock', '0', '--json',
    ], { env: withV2Db({ OPENCODE_BIN: locked.script }) });
    assert.notEqual(result.status, 0);
    assert.equal(JSON.parse(result.stdout).error.code, 'PROVIDER_DB_LOCKED');
    assert.equal(readFileSync(locked.counter, 'utf8').length, 1);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
    rmSync(locked.dir, { recursive: true, force: true });
  }
});

test('AGY Claude 5.5 models: describeModel, effort requirements, and dry-run validation', () => {
  const sonnetMedium = describeModel('agy', 'claude-sonnet-5-5-medium');
  assert.equal(sonnetMedium.known, true);
  assert.equal(sonnetMedium.supportsEffort, true);
  assert.equal(sonnetMedium.requiresEffort, false);
  assert.equal(sonnetMedium.dynamicAvailability, true);

  const sonnetBase = describeModel('agy', 'claude-sonnet-5-5');
  assert.equal(sonnetBase.known, true);
  assert.equal(sonnetBase.supportsEffort, true);
  assert.equal(sonnetBase.requiresEffort, true);
  assert.deepEqual(sonnetBase.effortValues, ['low', 'medium', 'high']);
  assert.equal(sonnetBase.dynamicAvailability, true);

  const opusHigh = describeModel('agy', 'claude-opus-5-5-high');
  assert.equal(opusHigh.known, true);
  assert.equal(opusHigh.supportsEffort, true);
  assert.equal(opusHigh.requiresEffort, false);
  assert.equal(opusHigh.dynamicAvailability, true);

  const opusBase = describeModel('agy', 'claude-opus-5-5');
  assert.equal(opusBase.known, true);
  assert.equal(opusBase.supportsEffort, true);
  assert.equal(opusBase.requiresEffort, true);
  assert.deepEqual(opusBase.effortValues, ['low', 'medium', 'high']);
  assert.equal(opusBase.dynamicAvailability, true);

  for (const modelId of ['claude-opus-5-6', 'claude-sonnet-5-6']) {
    const cc = describeModel('claude', modelId);
    assert.equal(cc.known, true);
    assert.equal(cc.supportsEffort, true);
    assert.deepEqual(cc.effortValues, ['low', 'medium', 'high', 'xhigh', 'max']);

    const agyBase = describeModel('agy', modelId);
    assert.equal(agyBase.known, true);
    assert.equal(agyBase.requiresEffort, true);
    assert.equal(agyBase.dynamicAvailability, true);
    assert.deepEqual(agyBase.effortValues, ['low', 'medium', 'high']);

    for (const tier of ['low', 'medium', 'high']) {
      const agyTier = describeModel('agy', `${modelId}-${tier}`);
      assert.equal(agyTier.known, true);
      assert.equal(agyTier.requiresEffort, false);
      assert.equal(agyTier.dynamicAvailability, true);
    }
  }

  // Missing effort on base model triggers missingEffort
  const missingEffortReject = effortRejection({ providerId: 'agy', modelId: 'claude-sonnet-5-5', effort: null });
  assert.equal(missingEffortReject.missingEffort, true);
  assert.deepEqual(missingEffortReject.allowedEfforts, ['low', 'medium', 'high']);

  // Valid effort on base model passes
  assert.equal(effortRejection({ providerId: 'agy', modelId: 'claude-sonnet-5-5', effort: 'medium' }), null);

  // Model with suffix does not require effort flag
  assert.equal(effortRejection({ providerId: 'agy', modelId: 'claude-sonnet-5-5-medium', effort: null }), null);

  // Dry-run enforces required effort on base model
  const workspace = mkdtempSync(join(tmpdir(), 'webmcp-ai-sonnet-'));
  try {
    assert.throws(
      () => describeGenerateDryRun({
        provider: 'agy', prompt: 'x', model: 'claude-sonnet-5-5', workspace, env: {},
      }),
      (err) => err.code === 'UNSUPPORTED_EFFORT' && err.message.includes('requires --effort'),
    );
    const okBase = describeGenerateDryRun({
      provider: 'agy', prompt: 'x', model: 'claude-sonnet-5-5', effort: 'medium', workspace, env: {},
    });
    assert.equal(okBase.dryRun, true);

    const okSuffixed = describeGenerateDryRun({
      provider: 'agy', prompt: 'x', model: 'claude-sonnet-5-5-medium', workspace, env: {},
    });
    assert.equal(okSuffixed.dryRun, true);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('ensureAgyModelAvailable validates model availability against agy models', async () => {
  resetAgyModelsCache();
  const fakeEnv = {
    ...process.env,
    AGY_BIN: fakeBin,
    FAKE_MODELS: 'gemini-4-hydrogen-high\nclaude-sonnet-5-5-medium\nclaude-opus-5-5-high',
  };

  // Direct available match
  await assert.doesNotReject(async () => {
    await ensureAgyModelAvailable({
      provider: { id: 'agy' },
      model: 'claude-sonnet-5-5-medium',
      env: fakeEnv,
    });
  });

  // Base alias match (claude-opus-5-5 matches claude-opus-5-5-high)
  await assert.doesNotReject(async () => {
    await ensureAgyModelAvailable({
      provider: { id: 'agy' },
      model: 'claude-opus-5-5',
      env: fakeEnv,
    });
  });

  // Unavailable model rejects MODEL_UNAVAILABLE
  resetAgyModelsCache();
  const unavailableEnv = {
    ...process.env,
    AGY_BIN: fakeBin,
    FAKE_MODELS: 'gemini-4-hydrogen-high\ngemini-3.7-flash-high',
  };
  await assert.rejects(
    async () => {
      await ensureAgyModelAvailable({
        provider: { id: 'agy' },
        model: 'claude-sonnet-5-5-medium',
        env: unavailableEnv,
      });
    },
    (err) => err.code === 'MODEL_UNAVAILABLE' && err.message.includes('currently unavailable'),
  );
});

test('opencode free DeepSeek/GLM model capabilities, NDJSON parseOutput, and stderr preservation', () => {
  const ds = describeModel('opencode', 'opencode/deepseek-v4.1-flash-free');
  assert.equal(ds.known, true);
  assert.equal(ds.supportsEffort, true);
  assert.deepEqual(ds.effortValues, ['low', 'medium', 'high']);
  assert.equal(effortRejection({ providerId: 'opencode', modelId: 'opencode/deepseek-v4.1-flash-free', effort: 'high' }), null);

  const glmFree = describeModel('opencode', 'opencode/glm-5.3-flash-free');
  assert.equal(glmFree.known, true);
  assert.equal(glmFree.supportsEffort, false);
  assert.deepEqual(effortRejection({ providerId: 'opencode', modelId: 'opencode/glm-5.3-flash-free', effort: 'high' }).allowedEfforts, []);

  const r9Ds = describeModel('opencode', '9router/deepseek-v4.1-flash');
  assert.equal(r9Ds.known, true);
  assert.equal(r9Ds.supportsEffort, false);

  // parseOutput must return empty string (not raw JSONL) when NDJSON has no text part
  const emptyNdjson = [
    JSON.stringify({ type: 'step_start', sessionID: 'ses_123', part: { type: 'step-start' } }),
    JSON.stringify({ type: 'step_finish', sessionID: 'ses_123', part: { type: 'step-finish', reason: 'stop' } }),
  ].join('\n');
  const parsedEmpty = opencodeProvider.parseOutput({ stdout: emptyNdjson });
  assert.equal(parsedEmpty.sessionId, 'ses_123');
  assert.equal(parsedEmpty.text, '');

  // classifyProviderExit preserves stderr even when stdout > 20 KiB
  const noisyStdout = Buffer.alloc(24 * 1024, 'x');
  const stderr = Buffer.from('Error: database is locked (SQLITE_BUSY)\n');
  const err = classifyProviderExit({ stdout: [noisyStdout], stderr: [stderr], exitCode: 1, exitSignal: null });
  assert.equal(err.code, 'PROVIDER_DB_LOCKED');

  assert.equal(EVENT_STATES.has('planning'), true);
});
