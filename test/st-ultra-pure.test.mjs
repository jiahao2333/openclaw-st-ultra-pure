import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pluginEntry, {
  extractPureTavernSystemPrompt,
  unfoldPackedGeminiContents,
} from '../plugins/st-ultra-pure/index.mjs';
import { buildOpenClawConfig, writeLauncherScripts } from '../scripts/setup.mjs';

test('extractPureTavernSystemPrompt strips 100% of OpenClaw base & runtime blocks while keeping SillyTavern prompt & tool_choice hint intact', () => {
  const tavernPrompt = [
    '[System Note: Stay in character at all times.]',
    '<character>',
    'Name: Alice',
    '</character>',
    '',
    'You must call the output_story tool before responding.',
  ].join('\n');

  const rawOpenClawSystem = [
    'You are a personal assistant running inside OpenClaw.',
    '## Execution Bias',
    'If the user asks you to do the work, start doing it in the same turn.',
    '## Care',
    'Consider the reversibility and blast radius of actions.',
    '## Workspace',
    'Your working directory is: /tmp/workspace-empty',
    '## Conversation Context',
    tavernPrompt,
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
    '## Runtime',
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

  assert.deepEqual(unfoldPackedGeminiContents(rawSingleTurn), [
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

  assert.deepEqual(unfoldPackedGeminiContents(rawMultiTurn), [
    { role: 'user', parts: [{ text: '[Start]' }] },
    { role: 'model', parts: [{ text: 'Welcome back to the tavern! What would you like to drink?' }] },
    { role: 'user', parts: [{ text: 'Hot Earl Grey tea, please.' }] },
    { role: 'model', parts: [{ text: 'Right away! *pours a steaming cup of Earl Grey*' }] },
    { role: 'user', parts: [{ text: 'Thank you, sit with me for a while.' }] },
  ]);
});

test('pluginEntry preserves SillyTavern client tools (anti-truncation functionDeclarations & toolConfig) 100% intact', () => {
  const hooks = new Map();
  pluginEntry.register({
    pluginConfig: { enabled: true, interceptAllOpenAiRequests: true, unfoldMultiTurnHistory: true },
    on(name, handler) {
      hooks.set(name, handler);
    },
  });

  // Must NOT register `before_prompt_build` returning `toolsAllow: []` (which would wipe SillyTavern clientTools!)
  assert.equal(hooks.has('before_prompt_build'), false);
  assert.equal(hooks.has('before_model_request'), true);

  const ctx = { agentId: 'st-gemini-4-carbon-medium', sessionKey: 'agent:st-gemini-4-carbon-medium:openai:123' };
  const clientTools = [
    {
      functionDeclarations: [
        {
          name: 'output_story',
          description: 'Anti-truncation story output carrier',
          parameters: { type: 'OBJECT', properties: { content: { type: 'STRING' } }, required: ['content'] },
        },
      ],
    },
  ];
  const clientToolConfig = {
    functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['output_story'] },
  };

  const out = hooks.get('before_model_request')(
    {
      runtime: 'embedded',
      provider: 'google',
      model: 'gemini-4-carbon',
      payload: {
        contents: [{ role: 'user', parts: [{ text: 'Write the next scene.' }] }],
        systemInstruction: {
          parts: [{ text: 'You are OpenClaw.\n## Conversation Context\nRP System\n## Runtime\nModel: google/gemini-4-carbon' }],
        },
        tools: clientTools,
        toolConfig: clientToolConfig,
        generationConfig: { temperature: 0.9 },
      },
    },
    ctx
  );

  assert.deepEqual(out.payload.systemInstruction, { parts: [{ text: 'RP System' }] });
  assert.deepEqual(out.payload.tools, clientTools);
  assert.deepEqual(out.payload.toolConfig, clientToolConfig);
});

test('buildOpenClawConfig avoids wildcard "*" in tools.deny so clientTools are never blocked, and writeLauncherScripts emits pure ASCII + CRLF .cmd files', () => {
  const cfg = buildOpenClawConfig({
    baseDir: '/opt/openclaw-st',
    port: 18789,
    token: 'st-openclaw-local',
    proxyUrl: 'none',
  });
  assert.equal(cfg.tools.deny.includes('*'), false);
  assert.equal(cfg.tools.deny.includes('group:openclaw'), true);
  assert.equal(cfg.tools.deny.includes('group:plugins'), true);
  assert.equal(cfg.tools.toolSearch, false);
  assert.equal(cfg.agents.defaults.authInheritance.agentId, 'main');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-st-cmd-test-'));
  try {
    writeLauncherScripts({ baseDir: tmpDir, port: 18789, lang: 'zh', platform: 'win32' });
    for (const name of [
      '1_Login_Google_Ultra.cmd',
      '2_Start_ST_Gateway.cmd',
      '3_Open_Control_UI.cmd',
      '4_OpenClaw_CLI.cmd',
    ]) {
      const rawBuf = fs.readFileSync(path.join(tmpDir, name));
      const str = rawBuf.toString('utf8');
      // Every single byte must be strict 7-bit ASCII (0x00..0x7F) to prevent Windows GBK/Shift-JIS cmd.exe offset bugs
      assert.equal(/^[\x00-\x7F]+$/.test(str), true, `${name} must be 100% pure ASCII`);
      // Every newline must be CRLF (\r\n)
      assert.equal(str.replace(/\r\n/g, '').includes('\n'), false, `${name} must use strict CRLF line endings`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
