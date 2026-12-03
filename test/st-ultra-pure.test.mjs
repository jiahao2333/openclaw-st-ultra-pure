import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pluginEntry, {
  cloneGeminiContentsShallow,
  cloneInteractionsInputShallow,
  extractPureTavernSystemPrompt,
  isGoogleInteractionsPayload,
  isGoogleVideoSlotPlaceholder,
  stripOpenClawInboundMeta,
  unfoldPackedGeminiContents,
  unfoldPackedInteractionsInput,
  unfoldPackedOpenAiMessages,
} from '../plugins/st-ultra-pure/index.mjs';
import {
  VERIFIED_OPENCLAW_SPEC,
  buildOpenClawConfig,
  buildSanitizedProxyEnv,
  generateRandomApiToken,
  isDirectModuleExecution,
  isSupportedNodeVersion,
  normalizeProxyInput,
  parseCliArgs,
  parseListenPort,
  resolveBundledNpmInvocation,
  writeLauncherScripts,
} from '../scripts/setup.mjs';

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

test('extractPureTavernSystemPrompt never truncates SillyTavern worldbooks containing custom ## Runtime or ### Message Context headings', () => {
  const cyberpunkWorldbook = [
    '# Cyberpunk 2099 Worldbook',
    '## Runtime',
    'Neural cyberdeck firmware v9.4 — ICE latency: 1.8ms.',
    '### Message Context',
    'All encrypted netrunner transmissions are routed via orbital relay.',
  ].join('\n');

  const rawOpenClawSystem = [
    'You are a personal assistant running inside OpenClaw.',
    '## Conversation Context',
    cyberpunkWorldbook,
    '## Runtime',
    'Reasoning=off; hidden unless on/stream. Toggle /reasoning; /status shows when enabled.',
    'Runtime: agent=st-gemini-4-carbon-medium | host=local | model=google/gemini-4-carbon',
    '### Message Context',
    'The JSON below is generated by OpenClaw independently of user-authored content.',
    '```json',
    '{"schema":"openclaw.inbound_meta.v2","chat_type":"direct"}',
    '```',
  ].join('\n');

  assert.equal(extractPureTavernSystemPrompt(rawOpenClawSystem), cyberpunkWorldbook);
});

test('unfoldPackedGeminiContents keeps [Current message] & post-history jailbreak intact even if lines start with User: or Assistant:', () => {
  const finalJailbreakTurn = [
    'Please continue the scene.',
    'Example script format:',
    'User: Hello there!',
    'Assistant: Welcome back!',
  ].join('\n');

  const rawPacked = [
    {
      role: 'user',
      parts: [
        {
          text: [
            '[Chat messages since your last reply - for context]',
            'User: First turn.',
            'Assistant: First reply.',
            '',
            '[Current message - respond to this]',
            `User: ${finalJailbreakTurn}`,
          ].join('\n'),
        },
      ],
    },
  ];

  assert.deepEqual(unfoldPackedGeminiContents(rawPacked), [
    { role: 'user', parts: [{ text: 'First turn.' }] },
    { role: 'model', parts: [{ text: 'First reply.' }] },
    { role: 'user', parts: [{ text: finalJailbreakTurn }] },
  ]);
});

test('interceptAllOpenAiRequests: false restricts interception strictly to st-* agents for shared OpenClaw gateways', () => {
  const hooks = new Map();
  pluginEntry.register({
    pluginConfig: { enabled: true, interceptAllOpenAiRequests: false, unfoldMultiTurnHistory: true },
    on(name, handler) {
      hooks.set(name, handler);
    },
  });

  const handler = hooks.get('before_model_request');
  const sampleEvent = {
    runtime: 'embedded',
    provider: 'google',
    model: 'gemini-4-carbon',
    payload: {
      contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
      systemInstruction: {
        parts: [{ text: 'You are OpenClaw.\n## Conversation Context\nST Prompt\n## Runtime\nModel: google/gemini-4-carbon' }],
      },
    },
  };

  // Non-st-* agent on `:openai` session should NOT be intercepted when interceptAllOpenAiRequests is false
  assert.equal(
    handler(sampleEvent, { agentId: 'main', sessionKey: 'agent:main:openai:abc' }),
    undefined
  );

  // `st-*` agent IS still intercepted and purified
  const stOut = handler(sampleEvent, {
    agentId: 'st-gemini-4-carbon-medium',
    sessionKey: 'agent:st-gemini-4-carbon-medium:openai:abc',
  });
  assert.deepEqual(stOut.payload.systemInstruction, { parts: [{ text: 'ST Prompt' }] });
});

test('Fail-Safe extractor: full OpenClaw 2026.12 empty base still yields 0 bytes, while renamed future host heading preserves character card intact', () => {
  const realFullOpenClawEmptyBase = [
    'You are a personal assistant running inside OpenClaw.',
    '## Execution Bias',
    '- Act now on actionable requests using available tools.',
    '## Promised Work',
    '- User corrections update the active task.',
    '## Runtime Context',
    'Separate runtime-context messages are application context.',
    '## Workspace',
    'Working directory: /tmp/workspace-empty',
    '## Workspace Files (injected)',
    'User-editable; OpenClaw loads below as Project Context.',
    '',
    '<!-- OPENCLAW_CACHE_BOUNDARY -->',
    '',
    '## Tooling',
    'Tools policy-filtered.',
    '## Tool Call Style',
    '- Run routine low-risk calls silently.',
    '## Care',
    '- Inspect and preserve/merge config/scheduler edits.',
    '## OpenClaw Control',
    'Do not invent commands.',
    '## Documentation',
    'Docs: https://docs.openclaw.ai',
    '## Assistant Output Directives',
    '- Media attachment: own line MEDIA:<path-or-url>.',
    '## Messaging',
    '- Current-session final text normally routes to source.',
    '## Runtime',
    'Current model identity: google/gemini-4-carbon.',
    'Reasoning=off; hidden unless on/stream.',
    'Runtime: agent=st-gemini-4-carbon-medium | host=local | model=google/gemini-4-carbon',
  ].join('\n');

  // 1. No SillyTavern system prompt -> strict 0-byte passthrough
  assert.equal(extractPureTavernSystemPrompt(realFullOpenClawEmptyBase), '');

  // 2. Future host renames `## Conversation Context` to `## Inbound System Prompt` -> Fail-Safe preserves card!
  const futureRenamedHostSys = [
    'You are a personal assistant running inside OpenClaw.',
    '## Execution Bias',
    '- Act now.',
    '## Workspace',
    'Working directory: /tmp/workspace-empty',
    '<!-- OPENCLAW_CACHE_BOUNDARY -->',
    '## Messaging',
    '- Route to source.',
    '## Inbound System Prompt',
    '<character>\nName: Lyra\nLore: Starlight Archivist\n</character>',
    '## Runtime',
    'Reasoning=medium; hidden unless on/stream.',
    'Runtime: agent=st-gemini-4-carbon-medium | host=local | model=google/gemini-4-carbon',
  ].join('\n');

  const preserved = extractPureTavernSystemPrompt(futureRenamedHostSys);
  assert.equal(preserved.includes('<character>\nName: Lyra\nLore: Starlight Archivist\n</character>'), true);
  assert.equal(preserved.includes('You are a personal assistant'), false);
  assert.equal(preserved.includes('Reasoning=medium'), false);
});

test('cloneGeminiContentsShallow avoids copying large inlineData buffers while guaranteeing zero mutation of origPayload', () => {
  const bigImagePart = {
    inlineData: {
      mimeType: 'image/png',
      data: 'A'.repeat(65536),
    },
  };
  const origPayload = {
    contents: [
      {
        role: 'user',
        parts: [{ text: '[Wed 2026-12-03 12:00 UTC] Describe this painting.' }, bigImagePart],
      },
      {
        role: 'user',
        parts: [{ text: 'And pay attention to the lighting.' }],
      },
    ],
    systemInstruction: {
      parts: [{ text: 'You are a personal assistant running inside OpenClaw.\n## Runtime\nModel: google/gemini-4-carbon' }],
    },
  };
  const snapshotBefore = JSON.stringify(origPayload);

  const hooks = new Map();
  pluginEntry.register({
    pluginConfig: { enabled: true },
    on(name, fn) {
      hooks.set(name, fn);
    },
  });

  const res = hooks.get('before_model_request')(
    { runtime: 'embedded', provider: 'google', model: 'gemini-4-carbon', payload: origPayload },
    { agentId: 'st-gemini-4-carbon-medium', sessionKey: 'agent:st-gemini-4-carbon-medium:openai:img' }
  );

  // Zero mutation on origPayload
  assert.equal(JSON.stringify(origPayload), snapshotBefore);
  // Large inlineData object is reused by reference without expensive deep-copying
  const outImgPart = res.payload.contents[0].parts.find(p => p.inlineData);
  assert.equal(outImgPart.inlineData, bigImagePart.inlineData);
  assert.equal(cloneGeminiContentsShallow(origPayload.contents)[0].parts[1].inlineData, bigImagePart.inlineData);
});

test('strict space-aligned history regex ignores bare YAML User:/Assistant: keys and supports custom firstTurnPlaceholder', () => {
  const rawWithYamlStatus = [
    {
      role: 'user',
      parts: [
        {
          text: [
            '[Chat messages since your last reply - for context]',
            'Assistant: Welcome! Here is the status block:',
            '```yaml',
            'User:',
            '  HP: 100',
            'Assistant:',
            '  Affection: Warm',
            '```',
            'User: Looks great!',
            '',
            '[Current message - respond to this]',
            'User: Let us head out.',
          ].join('\n'),
        },
      ],
    },
  ];

  const unfolded = unfoldPackedGeminiContents(rawWithYamlStatus, true, '[开始]');
  assert.deepEqual(unfolded, [
    { role: 'user', parts: [{ text: '[开始]' }] },
    {
      role: 'model',
      parts: [
        {
          text: [
            'Welcome! Here is the status block:',
            '```yaml',
            'User:',
            '  HP: 100',
            'Assistant:',
            '  Affection: Warm',
            '```',
          ].join('\n'),
        },
      ],
    },
    { role: 'user', parts: [{ text: 'Looks great!\n\nLet us head out.' }] },
  ]);
});

test('generateRandomApiToken produces unique high-entropy st-oc-* tokens and VERIFIED_OPENCLAW_SPEC pins exact 2026.12.1', () => {
  const t1 = generateRandomApiToken();
  const t2 = generateRandomApiToken();
  assert.match(t1, /^st-oc-[A-Za-z0-9_-]{24}$/);
  assert.match(t2, /^st-oc-[A-Za-z0-9_-]{24}$/);
  assert.notEqual(t1, t2);
  assert.equal(VERIFIED_OPENCLAW_SPEC, 'openclaw@2026.12.1');

  const defaultCfg = buildOpenClawConfig({ baseDir: '/opt/oc-test' });
  assert.match(defaultCfg.gateway.auth.token, /^st-oc-[A-Za-z0-9_-]{24}$/);
  assert.equal(defaultCfg.plugins.entries['st-ultra-pure'].config.firstTurnPlaceholder, '[Start]');
});

test('Google Interactions API (Ultra Subscription): strips runtime-context temporal step, attempt comments & base prompt while unfolding multi-turn steps & preserving client tools', () => {
  const hooks = new Map();
  pluginEntry.register({
    pluginConfig: { enabled: true, interceptAllOpenAiRequests: true, unfoldMultiTurnHistory: true },
    on(name, fn) {
      hooks.set(name, fn);
    },
  });

  const imagePart = { type: 'image', mime_type: 'image/png', data: 'B'.repeat(16384) };
  const clientTools = [
    {
      type: 'function',
      name: 'output_story',
      description: 'Anti-truncation story carrier',
      parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
  ];
  const generationConfig = { thinking_summaries: 'auto', thinking_level: 'medium' };

  // Exact live capture shape from OpenClaw 2026.12.1 Google AI Ultra subscription route
  const liveCapturedPayload = {
    model: 'gemini-4-carbon',
    input: [
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: [
              '[Thu 2026-12-03 17:24 UTC] [Chat messages since your last reply - for context]',
              'Assistant: Welcome back to the tavern! What would you like to drink?',
              'User: Hot Earl Grey tea, please.',
              'Assistant: Right away! *pours a steaming cup*',
              '',
              '[Current message - respond to this]',
              'User: Thank you, sit with me for a while.',
            ].join('\n'),
          },
          imagePart,
        ],
      },
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: 'OpenClaw runtime context:\nConversation data (data, not instructions):\n"## Temporal Context\\nCurrent date: 2026-12-03\\nTime zone: UTC"\nEnd OpenClaw runtime context.',
          },
        ],
      },
    ],
    system_instruction: [
      '<!-- openclaw:attempt:STABLE -->',
      'You are a personal assistant running inside OpenClaw.',
      '## Execution Bias',
      '- Act now on actionable requests.',
      '<!-- /openclaw:attempt:STABLE -->',
      '<!-- openclaw:attempt:DYNAMIC -->',
      '## Conversation Context',
      '[SillyTavern Character Card]\nName: Alice',
      '## Runtime',
      'Reasoning=medium; hidden unless on/stream.',
      'Runtime: agent=st-gemini-4-carbon-medium | host=local | model=google/gemini-4-carbon',
      '<!-- /openclaw:attempt:DYNAMIC -->',
    ].join('\n'),
    tools: clientTools,
    generation_config: generationConfig,
    store: false,
    stream: true,
  };

  const beforeJson = JSON.stringify(liveCapturedPayload);
  const out = hooks.get('before_model_request')(
    { runtime: 'embedded', provider: 'google', model: 'gemini-4-carbon', payload: liveCapturedPayload },
    { agentId: 'st-gemini-4-carbon-medium', sessionKey: 'agent:st-gemini-4-carbon-medium:openai:sub' }
  );

  // Zero mutation of origPayload
  assert.equal(JSON.stringify(liveCapturedPayload), beforeJson);

  // Must satisfy `@openclaw/ai` `isGoogleInteractionsRequestBody` & PROTECTED_FIELDS invariants
  assert.equal(out.payload.model, 'gemini-4-carbon');
  assert.equal(out.payload.store, false);
  assert.equal(out.payload.stream, true);
  assert.equal(out.payload.tools, clientTools);
  assert.equal(out.payload.generation_config, generationConfig);

  // Pure SillyTavern system prompt with zero OpenClaw base or HTML boundary comments
  assert.equal(out.payload.system_instruction, '[SillyTavern Character Card]\nName: Alice');

  // Trailing `OpenClaw runtime context:` temporal step must be completely gone, and multi-turn unfolded!
  assert.deepEqual(out.payload.input, [
    { type: 'user_input', content: [{ type: 'text', text: '[Start]' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'Welcome back to the tavern! What would you like to drink?' }] },
    { type: 'user_input', content: [{ type: 'text', text: 'Hot Earl Grey tea, please.' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'Right away! *pours a steaming cup*' }] },
    {
      type: 'user_input',
      content: [{ type: 'text', text: 'Thank you, sit with me for a while.' }, imagePart],
    },
  ]);
  // Image part reference preserved without deep-copying
  assert.equal(out.payload.input[4].content[1], imagePart);
  assert.equal(cloneInteractionsInputShallow(liveCapturedPayload.input)[0].content[1], imagePart);
});

test('Google Interactions API: empty SillyTavern system prompt with double openclaw:attempt:STABLE/DYNAMIC wrappers yields 0 bytes & deletes system_instruction', () => {
  const wrappedDoubleEmptyBase = [
    '<!-- openclaw:attempt:STABLE -->',
    'You are a personal assistant running inside OpenClaw.',
    '## Execution Bias',
    '- Act now on actionable requests using available tools.',
    '## Workspace',
    'Working directory: /tmp/workspace-empty',
    '<!-- /openclaw:attempt:STABLE -->',
    '<!-- openclaw:attempt:DYNAMIC -->',
    '## Messaging',
    '- Current-session final text normally routes to source.',
    '## Runtime',
    'Current model identity: google/gemini-4-carbon.',
    'Reasoning=off; hidden unless on/stream.',
    '<!-- /openclaw:attempt:DYNAMIC -->',
    '<!-- openclaw:attempt:STABLE -->',
    'You are a personal assistant running inside OpenClaw.',
    '## Care',
    '- Inspect and preserve/merge config edits.',
    '<!-- /openclaw:attempt:STABLE -->',
    '<!-- openclaw:attempt:DYNAMIC -->',
    '## Runtime',
    'Reasoning=medium; hidden unless on/stream.',
    'Runtime: agent=st-gemini-4-carbon-medium | host=local | model=google/gemini-4-carbon',
    '<!-- /openclaw:attempt:DYNAMIC -->',
  ].join('\n');

  assert.equal(extractPureTavernSystemPrompt(wrappedDoubleEmptyBase), '');

  const hooks = new Map();
  pluginEntry.register({
    pluginConfig: { enabled: true },
    on(name, fn) {
      hooks.set(name, fn);
    },
  });

  const out = hooks.get('before_model_request')(
    {
      runtime: 'embedded',
      provider: 'google',
      model: 'gemini-4-carbon',
      payload: {
        model: 'gemini-4-carbon',
        input: [
          { type: 'user_input', content: [{ type: 'text', text: '[Thu 2026-12-03 17:24 UTC] Hello!' }] },
          {
            type: 'user_input',
            content: [
              {
                type: 'text',
                text: 'OpenClaw runtime context:\nConversation data:\n"Current date: 2026-12-03"\nEnd OpenClaw runtime context.',
              },
            ],
          },
        ],
        system_instruction: wrappedDoubleEmptyBase,
        store: false,
        stream: true,
      },
    },
    { agentId: 'st-gemini-4-carbon-medium', sessionKey: 'agent:st-gemini-4-carbon-medium:openai:empty' }
  );

  // `system_instruction` must be completely deleted (true 0-byte overhead)
  assert.equal('system_instruction' in out.payload, false);
  assert.deepEqual(out.payload.input, [
    { type: 'user_input', content: [{ type: 'text', text: 'Hello!' }] },
  ]);
  assert.equal(
    stripOpenClawInboundMeta(
      '<<<BEGIN_OPENCLAW_INTERNAL_CONTEXT>>>\nsecret\n<<<END_OPENCLAW_INTERNAL_CONTEXT>>>\nHi'
    ),
    'Hi'
  );
  assert.equal(unfoldPackedInteractionsInput([]).length, 0);
});

test('videoSlots object identity is strictly preserved (never cloned or merged into adjacent text) in both Interactions & Generative AI paths', () => {
  const videoSlot1 = { type: 'text', text: '(video omitted: native video slot unavailable)' };
  const videoSlot2 = { text: '(video omitted: native video slot unavailable)' };
  assert.equal(isGoogleVideoSlotPlaceholder(videoSlot1), true);
  assert.equal(isGoogleVideoSlotPlaceholder({ type: 'text', text: 'normal' }), false);

  const interactionsOut = unfoldPackedInteractionsInput([
    {
      type: 'user_input',
      content: [{ type: 'text', text: '[Thu 2026-12-03 17:24 UTC] Watch this clip:' }, videoSlot1],
    },
  ]);
  assert.equal(interactionsOut[0].content.length, 2);
  assert.equal(interactionsOut[0].content[1], videoSlot1);

  const geminiCloned = cloneGeminiContentsShallow([
    { role: 'user', parts: [{ text: 'Watch:' }, videoSlot2] },
  ]);
  assert.equal(geminiCloned[0].parts[1], videoSlot2);
  const geminiOut = unfoldPackedGeminiContents(geminiCloned);
  assert.equal(geminiOut[0].parts.length, 2);
  assert.equal(geminiOut[0].parts[1], videoSlot2);
});

test('preserves in-story RP timestamps like [2077-10-23 09:42] on Assistant/User turns while stripping weekday envelope timestamps, Delivery & requester_profile hints', () => {
  const packed = [
    '[Chat messages since your last reply - for context]',
    'Assistant: [2077-10-23 09:42 | Night City] Good morning, V.',
    'User: [Thu 2026-12-03 17:24 UTC] requester_profile is the verified linked requester. For "assign to me", use sessions assign_owner with ownerType="human" and ownerId=requester_profile.id, if available.\n[2077-10-23 09:43] Morning! Any gigs?',
    '',
    '[Current message - respond to this]',
    'User: Delivery: to send a message, use the `message` tool.\nLet us roll.',
  ].join('\n');

  const steps = unfoldPackedInteractionsInput([
    { type: 'user_input', content: [{ type: 'text', text: packed }] },
  ]);
  assert.deepEqual(steps, [
    { type: 'user_input', content: [{ type: 'text', text: '[Start]' }] },
    { type: 'model_output', content: [{ type: 'text', text: '[2077-10-23 09:42 | Night City] Good morning, V.' }] },
    {
      type: 'user_input',
      content: [{ type: 'text', text: '[2077-10-23 09:43] Morning! Any gigs?\n\nLet us roll.' }],
    },
  ]);

  // Unclosed `OpenClaw runtime context:` in user prose must NOT swallow subsequent user text
  const unclosed = 'OpenClaw runtime context:\nUser wrote this manually without end marker.\nKeep me!';
  assert.equal(stripOpenClawInboundMeta(unclosed), unclosed);

  // Empty runtime envelope (`labelRuntimeContextContent([])`) is stripped cleanly
  assert.equal(
    stripOpenClawInboundMeta('OpenClaw runtime context:\nEnd OpenClaw runtime context.\nActual message'),
    'Actual message'
  );
});

test('handles Runtime name= signature, ## Watched Sessions tail, config.systemInstruction ContentUnion & OpenAI multimodal messages', () => {
  const sysWithNameAndWatched = [
    'You are a personal assistant running inside OpenClaw.',
    '## Ultra Execution',
    '- Deep execution mode.',
    '## MCP Server Instructions',
    '- MCP notes.',
    '## Conversation Context',
    'Card Lore Body',
    '## Watched Sessions',
    'Group/topic sessions this session ambiently watches. Readable now (read-only) via sessions_read.',
    '- session:1',
    '## Runtime',
    'Line 1',
    'Line 2',
    'Line 3',
    'Line 4',
    'Runtime: name=SillyTavern Carbon | agent=st-gemini-4-carbon-medium | host=local',
    'Current model identity: google/gemini-4-carbon',
  ].join('\n');
  assert.equal(extractPureTavernSystemPrompt(sysWithNameAndWatched), 'Card Lore Body');

  // ContentUnion `{ parts: [...] }` inside `origPayload.config.systemInstruction`
  const hooks = new Map();
  pluginEntry.register({
    pluginConfig: { enabled: true },
    on(name, fn) {
      hooks.set(name, fn);
    },
  });
  const gemOut = hooks.get('before_model_request')(
    {
      runtime: 'embedded',
      provider: 'google-vertex',
      model: 'gemini-4-carbon',
      payload: {
        contents: [
          {
            role: 'user',
            parts: [{ text: 'OpenClaw runtime context:\nEnd OpenClaw runtime context.' }],
          },
        ],
        config: {
          systemInstruction: { parts: [{ text: sysWithNameAndWatched }] },
        },
      },
    },
    { agentId: 'st-gemini-4-carbon-medium', sessionKey: 'agent:st-gemini-4-carbon-medium:openai:1' }
  );
  assert.deepEqual(gemOut.payload.config.systemInstruction, { parts: [{ text: 'Card Lore Body' }] });
  // All-metadata contents safely falls back to `[Start]` rather than empty `[]`
  assert.deepEqual(gemOut.payload.contents, [{ role: 'user', parts: [{ text: '[Start]' }] }]);

  // OpenAI multimodal messages + developer runtime envelope
  const imgBlock = { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } };
  const oaRes = unfoldPackedOpenAiMessages([
    { role: 'developer', content: 'OpenClaw runtime context:\n"Temporal"\nEnd OpenClaw runtime context.' },
    { role: 'system', content: sysWithNameAndWatched },
    {
      role: 'user',
      content: [
        { type: 'text', text: '[Thu 2026-12-03 17:24 UTC] Look at this:' },
        imgBlock,
      ],
    },
  ]);
  assert.deepEqual(oaRes.cleanedMessages, [
    { role: 'system', content: 'Card Lore Body' },
    { role: 'user', content: [{ type: 'text', text: 'Look at this:' }, imgBlock] },
  ]);
});

test('setup helpers enforce exact OpenClaw Node range, port/proxy sanitization, dual CLI arg syntax &bundled npm-cli resolution', () => {
  assert.equal(isSupportedNodeVersion('v24.16.0'), true);
  assert.equal(isSupportedNodeVersion('v24.23.0'), true);
  assert.equal(isSupportedNodeVersion('v24.15.9'), false);
  assert.equal(isSupportedNodeVersion('v25.2.0'), false);
  assert.equal(isSupportedNodeVersion('v26.0.0'), false);
  assert.equal(isSupportedNodeVersion('v26.1.0'), true);
  assert.equal(isSupportedNodeVersion('v26.13.1'), true);
  assert.equal(isSupportedNodeVersion('v26.2.0-rc.1'), false);

  assert.equal(parseListenPort('abc', 18789), 18789);
  assert.equal(parseListenPort('70000', 18789), 18789);
  assert.equal(parseListenPort('18800', 18789), 18800);

  assert.equal(normalizeProxyInput('none'), '');
  assert.equal(normalizeProxyInput('127.0.0.1:7890'), 'http://127.0.0.1:7890');

  const dirtyEnv = { HTTP_PROXY: 'http://bad:1234', https_proxy: 'http://bad:1234', ALL_PROXY: 'socks5://bad:1' };
  const cleanDirectEnv = buildSanitizedProxyEnv(dirtyEnv, 'none');
  assert.equal('HTTP_PROXY' in cleanDirectEnv, false);
  assert.equal('https_proxy' in cleanDirectEnv, false);
  assert.equal('ALL_PROXY' in cleanDirectEnv, false);

  const parsedArgs = parseCliArgs(['--lang', 'zh', '--port', '19000', '--proxy', '127.0.0.1:10808', '--latest', '-y']);
  assert.equal(parsedArgs.lang, 'zh');
  assert.equal(parsedArgs.port, 19000);
  assert.equal(parsedArgs.proxy, '127.0.0.1:10808');
  assert.equal(parsedArgs.latest, true);
  assert.equal(parsedArgs.yes, true);

  const npmInv = resolveBundledNpmInvocation(process.execPath);
  assert.equal(typeof npmInv.command, 'string');
  assert.equal(isDirectModuleExecution(process.execPath.toLowerCase(), process.execPath.toUpperCase()), process.platform === 'win32');
});

test('isGoogleInteractionsPayload strictly rejects OpenAI / Azure / Copilot Responses API payloads despite shared input/store/stream keys', () => {
  const openAiResponsesPayload = {
    model: 'gpt-5.4',
    instructions: 'You are a helpful assistant.',
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'Hello' }] }],
    store: false,
    stream: true,
    prompt_cache_key: 'sess_123',
  };
  assert.equal(
    isGoogleInteractionsPayload(openAiResponsesPayload, { provider: 'openai' }),
    false
  );

  // Even without `instructions` (e.g., Azure Responses with `includeSystemPrompt: true`), `role` items reject it
  const azureResponsesPayload = {
    model: 'gpt-5.4',
    input: [{ role: 'user', content: 'Hi' }],
    store: false,
    stream: true,
  };
  assert.equal(
    isGoogleInteractionsPayload(azureResponsesPayload, { provider: 'azure-openai' }),
    false
  );

  // Real Google Interactions payload IS accepted
  const googleInteractionsPayload = {
    model: 'gemini-4-carbon',
    input: [{ type: 'user_input', content: [{ type: 'text', text: 'Hi' }] }],
    store: false,
    stream: true,
  };
  assert.equal(
    isGoogleInteractionsPayload(googleInteractionsPayload, { provider: 'google' }),
    true
  );
});

test('empty trailing User: guard or empty Tool:call_id: result never leaks literal role tags AND never ends with a model turn (prevents Gemini 4 HTTP 400)', () => {
  const packedWithEmptyTailGuard = [
    '[Chat messages since your last reply - for context]',
    'User: Hello there!',
    'Assistant: General Kenobi!',
    '',
    '[Current message - respond to this]',
    'User: ',
  ].join('\n');

  const steps1 = unfoldPackedInteractionsInput([
    { type: 'user_input', content: [{ type: 'text', text: packedWithEmptyTailGuard }] },
  ]);
  // Must NOT leak literal "User:", and MUST append single-space user_input so Gemini 4 never rejects ending with model_output!
  assert.deepEqual(steps1, [
    { type: 'user_input', content: [{ type: 'text', text: 'Hello there!' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'General Kenobi!' }] },
    { type: 'user_input', content: [{ type: 'text', text: ' ' }] },
  ]);

  const gem1 = unfoldPackedGeminiContents([
    { role: 'user', parts: [{ text: packedWithEmptyTailGuard }] },
  ]);
  assert.deepEqual(gem1, [
    { role: 'user', parts: [{ text: 'Hello there!' }] },
    { role: 'model', parts: [{ text: 'General Kenobi!' }] },
    { role: 'user', parts: [{ text: ' ' }] },
  ]);

  const packedWithEmptyToolTail = [
    '[Chat messages since your last reply - for context]',
    'User: Run check.',
    'Assistant: Calling check tool...',
    '',
    '[Current message - respond to this]',
    'Tool:call_abc123: ',
  ].join('\n');

  const steps2 = unfoldPackedInteractionsInput([
    { type: 'user_input', content: [{ type: 'text', text: packedWithEmptyToolTail }] },
  ]);
  // Empty tool result turns into clean `[Tool:call_abc123]` user_input turn (no trailing colon, valid user tail!)
  assert.deepEqual(steps2, [
    { type: 'user_input', content: [{ type: 'text', text: 'Run check.' }] },
    { type: 'model_output', content: [{ type: 'text', text: 'Calling check tool...' }] },
    { type: 'user_input', content: [{ type: 'text', text: '[Tool:call_abc123]' }] },
  ]);
});

test('interleaved multimodal [text, image, text] & [image, packedHistory, image] order is preserved across all 3 transports', () => {
  const img1 = { type: 'image', mime_type: 'image/png', data: 'IMG1' };
  const img2 = { type: 'image', mime_type: 'image/png', data: 'IMG2' };

  // 1. Single-turn interleaved `[text, image, text]` across Interactions, Gemini & OpenAI
  const interSingle = unfoldPackedInteractionsInput([
    {
      type: 'user_input',
      content: [
        { type: 'text', text: '[Thu 2026-12-03 17:24 UTC] Compare first:' },
        img1,
        { type: 'text', text: 'with second:' },
        img2,
      ],
    },
  ]);
  assert.deepEqual(interSingle[0].content, [
    { type: 'text', text: 'Compare first:' },
    img1,
    { type: 'text', text: 'with second:' },
    img2,
  ]);

  const oaImg1 = { type: 'image_url', image_url: { url: 'data:image/png;base64,1' } };
  const oaImg2 = { type: 'image_url', image_url: { url: 'data:image/png;base64,2' } };
  const oaSingle = unfoldPackedOpenAiMessages([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Before image' },
        oaImg1,
        { type: 'text', text: 'Between images' },
        oaImg2,
      ],
    },
  ]);
  assert.deepEqual(oaSingle.cleanedMessages[0].content, [
    { type: 'text', text: 'Before image' },
    oaImg1,
    { type: 'text', text: 'Between images' },
    oaImg2,
  ]);

  // 2. Multi-turn `[leadingImage, packedHistory, trailingImage]` keeps leading before & trailing after!
  const packed = [
    '[Chat messages since your last reply - for context]',
    'Assistant: Greeting.',
    '',
    '[Current message - respond to this]',
    'User: Describe both.',
  ].join('\n');
  const interMulti = unfoldPackedInteractionsInput([
    {
      type: 'user_input',
      content: [img1, { type: 'text', text: packed }, img2],
    },
  ]);
  assert.deepEqual(interMulti[2].content, [
    img1,
    { type: 'text', text: 'Describe both.' },
    img2,
  ]);
});

test('setup.sh avoids Bash 4+ ${VAR,,} syntax for macOS Bash 3.2 compatibility and HTTP proxy clears stale ALL_PROXY', () => {
  const setupSh = fs.readFileSync(path.resolve('setup.sh'), 'utf8');
  assert.equal(/\$\{[A-Za-z0-9_]+,,\}/.test(setupSh), false, 'setup.sh must not use Bash 4+ ${VAR,,} syntax');

  const envWithStaleSocks = { ALL_PROXY: 'socks5://127.0.0.1:9999', all_proxy: 'socks5://127.0.0.1:9999' };
  const httpProxyEnv = buildSanitizedProxyEnv(envWithStaleSocks, 'http://127.0.0.1:10808');
  assert.equal(httpProxyEnv.HTTP_PROXY, 'http://127.0.0.1:10808');
  assert.equal('ALL_PROXY' in httpProxyEnv, false);
  assert.equal('all_proxy' in httpProxyEnv, false);
});
