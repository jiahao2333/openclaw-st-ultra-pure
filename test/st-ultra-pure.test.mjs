import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import pluginEntry, {
  extractPureTavernSystemPrompt,
  unfoldPackedGeminiContents,
  stripOpenClawInboundMeta,
} from '../plugins/st-ultra-pure/index.mjs';
import { buildOpenClawConfig } from '../scripts/setup.mjs';

test('extractPureTavernSystemPrompt strips 100% of OpenClaw base & runtime blocks while keeping SillyTavern prompt intact', () => {
  const tavernPrompt = [
    '[System Note: Stay in character at all times.]',
    '<character>',
    'Name: Alice',
    'Setting: Victorian London',
    '</character>',
  ].join('\n');

  const rawOpenClawSystem = [
    'You are a personal assistant running inside OpenClaw.',
    '',
    '## Tooling',
    'Tool availability (filtered by policy):',
    '',
    '## Execution Bias',
    'If the user asks you to do the work, start doing it in the same turn.',
    '',
    '## Care',
    'Consider the reversibility and blast radius of actions.',
    '',
    '## Workspace',
    'Your working directory is: /tmp/workspace-empty',
    '',
    '## Conversation Context',
    tavernPrompt,
    '',
    '## Runtime',
    'Runtime: agent=st-gemini-4-carbon-medium | model=google/gemini-4-carbon | thinking=medium',
    '### Message Context',
    '```json',
    '{"schema":"openclaw.inbound_meta.v2","chat_type":"direct"}',
    '```',
    'Model: google/gemini-4-carbon',
  ].join('\n');

  assert.equal(extractPureTavernSystemPrompt(rawOpenClawSystem), tavernPrompt);
});

test('extractPureTavernSystemPrompt returns empty string (0 bytes) when SillyTavern sends no system prompt', () => {
  const rawNoTavernSys = [
    'You are a personal assistant running inside OpenClaw.',
    '## Execution Bias',
    'Act immediately.',
    '## Runtime',
    'Runtime: agent=st-gemini-4-carbon-medium',
    'Model: google/gemini-4-carbon',
  ].join('\n');

  assert.equal(extractPureTavernSystemPrompt(rawNoTavernSys), '');
});

test('unfoldPackedGeminiContents removes hidden ⟦openclaw:ctx⟧ user block on single-turn requests', () => {
  const rawSingleTurn = [
    {
      role: 'user',
      parts: [
        {
          text: 'Conversation info: ⟦openclaw:ctx⟧\n```json\n{\n  "timestamp": "Wed 2026-12-02 23:35 UTC",\n  "source_modality": "text"\n}\n```',
        },
      ],
    },
    {
      role: 'user',
      parts: [{ text: '[Wed 2026-12-02 23:35 UTC] Good evening!' }],
    },
  ];

  const cleaned = unfoldPackedGeminiContents(rawSingleTurn);
  assert.deepEqual(cleaned, [
    {
      role: 'user',
      parts: [{ text: 'Good evening!' }],
    },
  ]);
});

test('unfoldPackedGeminiContents unfolds multi-turn RP history with opening Assistant greeting into native Gemini turns', () => {
  const rawMultiTurn = [
    {
      role: 'user',
      parts: [
        {
          text: 'Conversation info: ⟦openclaw:ctx⟧\n```json\n{\n  "timestamp": "Wed 2026-12-02 23:35 UTC"\n}\n```',
        },
      ],
    },
    {
      role: 'user',
      parts: [
        {
          text: [
            '[Chat messages since your last reply - for context]',
            'Assistant: Welcome back to the tavern! What would you like to drink?',
            'User: Hot Earl Grey tea, please.',
            'Assistant: Right away! *pours a steaming cup of Earl Grey*',
            '',
            '[Current message - respond to this]',
            'User: Thank you, sit with me for a while.',
          ].join('\n'),
        },
      ],
    },
  ];

  const unfolded = unfoldPackedGeminiContents(rawMultiTurn);
  assert.deepEqual(unfolded, [
    { role: 'user', parts: [{ text: '[Start]' }] },
    { role: 'model', parts: [{ text: 'Welcome back to the tavern! What would you like to drink?' }] },
    { role: 'user', parts: [{ text: 'Hot Earl Grey tea, please.' }] },
    { role: 'model', parts: [{ text: 'Right away! *pours a steaming cup of Earl Grey*' }] },
    { role: 'user', parts: [{ text: 'Thank you, sit with me for a while.' }] },
  ]);
});

test('pluginEntry hooks rewrite Google REST payload & delete systemInstruction when empty without touching protected fields', () => {
  const hooks = new Map();
  pluginEntry.register({
    pluginConfig: { enabled: true, interceptAllOpenAiRequests: true, unfoldMultiTurnHistory: true },
    on(name, handler) {
      hooks.set(name, handler);
    },
  });

  assert.equal(hooks.has('before_prompt_build'), true);
  assert.equal(hooks.has('before_model_request'), true);

  const ctx = { agentId: 'st-gemini-4-carbon-medium', sessionKey: 'agent:st-gemini-4-carbon-medium:openai:123' };
  assert.deepEqual(hooks.get('before_prompt_build')({}, ctx), { toolsAllow: [] });

  const out = hooks.get('before_model_request')(
    {
      runtime: 'embedded',
      provider: 'google',
      model: 'gemini-4-carbon',
      payload: {
        contents: [{ role: 'user', parts: [{ text: 'Hello!' }] }],
        systemInstruction: {
          parts: [{ text: 'You are OpenClaw.\n## Runtime\nModel: google/gemini-4-carbon' }],
        },
        generationConfig: { temperature: 0.9 },
      },
    },
    ctx
  );

  assert.equal('systemInstruction' in out.payload, false);
  assert.deepEqual(out.payload.contents, [{ role: 'user', parts: [{ text: 'Hello!' }] }]);
  assert.deepEqual(out.payload.generationConfig, { temperature: 0.9 });
});

test('buildOpenClawConfig generates portable config with zero hardcoded host user paths', () => {
  const cfg = buildOpenClawConfig({
    baseDir: '/opt/openclaw-st',
    port: 18789,
    token: 'st-openclaw-local',
    proxyUrl: 'none',
  });
  assert.equal('proxy' in cfg, false);
  assert.equal(cfg.tools.toolSearch, false);
  assert.equal(cfg.tools.codeMode, false);
  const expectedPrefix = path.resolve('/opt/openclaw-st').replace(/\\/g, '/');
  assert.equal(cfg.plugins.load.paths[0], `${expectedPrefix}/plugins/st-ultra-pure`);
  assert.equal(Object.keys(cfg.agents.entries).length, 16);
});
