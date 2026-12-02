import fs from 'node:fs';
import path from 'node:path';

const PLUGIN_ID = 'st-ultra-pure';
const INBOUND_CTX_SENTINEL = '⟦openclaw:ctx⟧';
const HISTORY_MARKERS = [
  '[Chat messages since your last reply - for context]',
  '[Recent chat messages - for context]',
];
const CURRENT_MARKER = '[Current message - respond to this]';

function isRecord(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function shouldInterceptContext(ctx, cfg) {
  if (cfg.enabled === false) return false;
  const agentId = String(ctx?.agentId ?? '').toLowerCase();
  const sessionKey = String(ctx?.sessionKey ?? '').toLowerCase();
  if (agentId.startsWith('st-')) return true;
  if (cfg.interceptAllOpenAiRequests !== false && sessionKey.includes(':openai')) {
    return true;
  }
  return false;
}

/**
 * Remove OpenClaw's injected `Conversation info: ⟦openclaw:ctx⟧` JSON blocks,
 * `<active_memory_plugin>` blocks, and leading envelope timestamps (`[Wed 2026-12-02 23:25 GMT+8] `).
 */
export function stripOpenClawInboundMeta(text) {
  if (typeof text !== 'string' || !text) return '';
  let out = text.replace(/\r\n/g, '\n');

  out = out.replace(/(?:^|\n)Context:\s*\n<active_memory_plugin>[\s\S]*?<\/active_memory_plugin>\s*/g, '\n');

  if (out.includes(INBOUND_CTX_SENTINEL)) {
    out = out.replace(
      /(?:^|\n)[^\n]*⟦openclaw:ctx⟧[ \t]*\n```json\n[\s\S]*?\n```[ \t]*(?:\n|$)/g,
      '\n'
    );
    out = out.replace(/(?:^|\n)[^\n]*⟦openclaw:ctx⟧[^\n]*(?:\n(?!\n)[^\n]*)*/g, '\n');
  }

  out = out.replace(
    /^(?:\s*(?:Conversation info|Sender) \(untrusted metadata\):\s*```json[\s\S]*?```\s*)+/,
    ''
  );

  out = out.replace(/^\s*\[(?:[A-Za-z]{3}\s+)?\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?(?:\s+[^\]]+)?\]\s*/, '');

  return out.trim();
}

/**
 * Surgically extract ONLY the system/developer prompt sent by SillyTavern
 * (including client `tool_choice` directive inside `## Conversation Context`),
 * stripping 100% of OpenClaw's built-in persona, Execution Bias, Care, Workspace, Runtime, Inbound Meta, and Model tail.
 */
export function extractPureTavernSystemPrompt(rawSys, customFallback = '') {
  const custom = typeof customFallback === 'string' ? customFallback.trim() : '';
  if (typeof rawSys !== 'string' || !rawSys.trim()) {
    return custom;
  }

  const normalized = rawSys.replace(/\r\n/g, '\n');
  const markers = ['\n## Conversation Context\n', '\n## Subagent Context\n'];
  let bodyStart = -1;
  for (const m of markers) {
    const idx = normalized.indexOf(m);
    if (idx !== -1) {
      bodyStart = idx + m.length;
      break;
    }
  }

  if (bodyStart === -1) {
    return custom;
  }

  let extracted = normalized.slice(bodyStart);

  for (const tailMarker of ['\n## Runtime\n', '\n### Message Context\n']) {
    const idx = extracted.indexOf(tailMarker);
    if (idx !== -1) {
      extracted = extracted.slice(0, idx);
    }
  }

  const reactionsIdx = extracted.lastIndexOf('\n## Reactions\n');
  if (reactionsIdx !== -1 && /reactions:\s*(?:MINIMAL|EXTENSIVE)\./.test(extracted.slice(reactionsIdx))) {
    extracted = extracted.slice(0, reactionsIdx);
  }

  const cleanTavernSys = extracted.trim();
  if (custom && cleanTavernSys) {
    return `${custom}\n\n${cleanTavernSys}`;
  }
  return cleanTavernSys || custom;
}

/**
 * Parse OpenClaw's packed `[Chat messages since your last reply - for context]` text into
 * clean `{ role: 'user' | 'assistant', text }` turns (also preserving `Tool:` entries if present).
 */
export function parsePackedHistoryTurns(combinedText) {
  const norm = combinedText.replace(/\r\n/g, '\n');
  let matchedHeader = null;
  let headerPos = -1;
  for (const hm of HISTORY_MARKERS) {
    const pos = norm.indexOf(hm);
    if (pos !== -1) {
      matchedHeader = hm;
      headerPos = pos;
      break;
    }
  }
  const currentPos = norm.lastIndexOf(`\n\n${CURRENT_MARKER}\n`);
  if (!matchedHeader || headerPos === -1 || currentPos === -1 || currentPos <= headerPos) {
    return null;
  }

  const historySection = norm.slice(headerPos + matchedHeader.length, currentPos).replace(/^\n+/, '');
  const currentSection = norm.slice(currentPos + `\n\n${CURRENT_MARKER}\n`.length);
  const fullStream = `${historySection}\n${currentSection}`;
  const lines = fullStream.split('\n');

  const parsedTurns = [];
  let currentRole = null;
  let currentLines = [];

  const flushTurn = () => {
    if (!currentRole) return;
    const text = stripOpenClawInboundMeta(currentLines.join('\n'));
    if (text) {
      parsedTurns.push({
        role: currentRole === 'Assistant' ? 'assistant' : 'user',
        text,
      });
    }
    currentRole = null;
    currentLines = [];
  };

  for (const line of lines) {
    const m = line.match(/^(User|Assistant|Tool(?::[^\s:]+)?):\s?(.*)$/);
    if (m) {
      flushTurn();
      const tag = m[1];
      currentRole = tag === 'Assistant' ? 'Assistant' : 'User';
      currentLines.push(tag.startsWith('Tool') ? `[${tag}] ${m[2]}` : m[2]);
    } else if (currentRole) {
      currentLines.push(line);
    }
  }
  flushTurn();

  return parsedTurns.length > 0 ? parsedTurns : null;
}

function normalizeAlternatingGeminiContents(rawTurns) {
  const merged = [];
  for (const turn of rawTurns) {
    if (!isRecord(turn) || !Array.isArray(turn.parts)) continue;
    const cleanParts = [];
    for (const p of turn.parts) {
      if (isRecord(p) && typeof p.text === 'string' && !p.thought) {
        const cleaned = stripOpenClawInboundMeta(p.text);
        if (cleaned) {
          cleanParts.push({ ...p, text: cleaned });
        }
      } else if (isRecord(p)) {
        cleanParts.push(p);
      }
    }
    if (cleanParts.length === 0) continue;

    const role = turn.role === 'model' ? 'model' : 'user';
    const prev = merged[merged.length - 1];
    if (prev && prev.role === role) {
      for (const cp of cleanParts) {
        const prevLast = prev.parts[prev.parts.length - 1];
        if (
          isRecord(cp) &&
          typeof cp.text === 'string' &&
          !cp.thought &&
          isRecord(prevLast) &&
          typeof prevLast.text === 'string' &&
          !prevLast.thought
        ) {
          prevLast.text = `${prevLast.text}\n\n${cp.text}`;
        } else {
          prev.parts.push(cp);
        }
      }
    } else {
      merged.push({ role, parts: cleanParts });
    }
  }

  if (merged.length > 0 && merged[0].role === 'model') {
    merged.unshift({
      role: 'user',
      parts: [{ text: '[Start]' }],
    });
  }

  return merged;
}

export function unfoldPackedGeminiContents(contents, unfoldHistory = true) {
  if (!Array.isArray(contents) || contents.length === 0) return contents;

  const sanitized = normalizeAlternatingGeminiContents(contents);
  if (!unfoldHistory || sanitized.length === 0) return sanitized;

  const lastTurn = sanitized[sanitized.length - 1];
  if (!isRecord(lastTurn) || lastTurn.role !== 'user' || !Array.isArray(lastTurn.parts)) {
    return sanitized;
  }

  const textParts = [];
  const otherParts = [];
  for (const p of lastTurn.parts) {
    if (isRecord(p) && typeof p.text === 'string' && !p.thought) {
      textParts.push(p.text);
    } else {
      otherParts.push(p);
    }
  }
  if (textParts.length === 0) return sanitized;

  const parsedTurns = parsePackedHistoryTurns(textParts.join('\n'));
  if (!parsedTurns) {
    return sanitized;
  }

  const expanded = [
    ...sanitized.slice(0, -1),
    ...parsedTurns.map(t => ({
      role: t.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: t.text }],
    })),
  ];

  const finalContents = normalizeAlternatingGeminiContents(expanded);

  if (otherParts.length > 0) {
    const tail = finalContents[finalContents.length - 1];
    if (tail && tail.role === 'user' && Array.isArray(tail.parts)) {
      tail.parts.push(...otherParts);
    } else {
      finalContents.push({
        role: 'user',
        parts: [...otherParts],
      });
    }
  }

  return finalContents;
}

function readGoogleSystemInstructionText(origPayload) {
  if (isRecord(origPayload.systemInstruction) && Array.isArray(origPayload.systemInstruction.parts)) {
    return origPayload.systemInstruction.parts
      .map(p => (isRecord(p) && typeof p.text === 'string' ? p.text : ''))
      .filter(Boolean)
      .join('\n');
  }
  if (typeof origPayload.systemInstruction === 'string') {
    return origPayload.systemInstruction;
  }
  if (isRecord(origPayload.config) && typeof origPayload.config.systemInstruction === 'string') {
    return origPayload.config.systemInstruction;
  }
  return '';
}

function writeDebugSummary(cfg, summary) {
  if (!cfg.debugDumpLastPayload || !process.env.OPENCLAW_STATE_DIR) return;
  try {
    const dumpFile = path.join(process.env.OPENCLAW_STATE_DIR, 'st-last-payload-summary.json');
    fs.writeFileSync(dumpFile, JSON.stringify({ at: new Date().toISOString(), ...summary }, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
}

const pluginEntry = {
  id: PLUGIN_ID,
  name: 'SillyTavern Pure Passthrough',
  description:
    'Zero-overhead SillyTavern passthrough for OpenClaw Gateway: strips all built-in OpenClaw tools, base system prompt & hidden metadata while 100% preserving SillyTavern client tools (anti-truncation tool calling) and multi-turn Gemini contents.',
  register(api) {
    const rawCfg = isRecord(api?.pluginConfig) ? api.pluginConfig : {};
    const cfg = {
      enabled: rawCfg.enabled !== false,
      interceptAllOpenAiRequests: rawCfg.interceptAllOpenAiRequests !== false,
      unfoldMultiTurnHistory: rawCfg.unfoldMultiTurnHistory !== false,
      customSystemPrompt: typeof rawCfg.customSystemPrompt === 'string' ? rawCfg.customSystemPrompt : '',
      debugDumpLastPayload: rawCfg.debugDumpLastPayload === true,
    };

    // Built-in OpenClaw tools are disabled via explicit `group:*` denylist in `openclaw.json`
    // (never using wildcard `"*"` or `toolsAllow: []`), so SillyTavern's own `tools` & `tool_choice`
    // (such as anti-truncation function-calling presets) pass through 100% intact!

    api.on('before_model_request', (event, ctx) => {
      if (!shouldInterceptContext(ctx, cfg)) return undefined;
      if (event?.runtime !== 'embedded' || !isRecord(event.payload)) return undefined;

      const origPayload = event.payload;

      if (Array.isArray(origPayload.contents)) {
        const rawSys = readGoogleSystemInstructionText(origPayload);
        const pureSys = extractPureTavernSystemPrompt(rawSys, cfg.customSystemPrompt);

        const nextPayload = { ...origPayload };

        if (isRecord(origPayload.config) && 'systemInstruction' in origPayload.config) {
          const nextConfig = { ...origPayload.config };
          if (pureSys) {
            nextConfig.systemInstruction = pureSys;
          } else {
            delete nextConfig.systemInstruction;
          }
          nextPayload.config = nextConfig;
        } else if (pureSys) {
          nextPayload.systemInstruction = {
            parts: [{ text: pureSys }],
          };
        } else {
          delete nextPayload.systemInstruction;
        }

        const nextContents = unfoldPackedGeminiContents(
          structuredClone(origPayload.contents),
          cfg.unfoldMultiTurnHistory !== false
        );
        nextPayload.contents = nextContents;

        writeDebugSummary(cfg, {
          transport: 'google-gemini',
          agentId: ctx?.agentId,
          provider: event.provider,
          model: event.model,
          origSystemChars: rawSys.length,
          pureSystemChars: pureSys.length,
          origTurns: origPayload.contents.length,
          unfoldedTurns: nextContents.length,
          roles: nextContents.map(c => c.role),
          hasTools: Boolean(nextPayload.tools),
          toolNames: Array.isArray(nextPayload.tools)
            ? nextPayload.tools.flatMap(t => (t?.functionDeclarations ?? []).map(fd => fd.name))
            : [],
        });

        return { payload: nextPayload };
      }

      if (Array.isArray(origPayload.messages) && origPayload.messages.length > 0) {
        let rawSys = '';
        let pureSys = '';
        const cleanedMessages = [];

        for (let i = 0; i < origPayload.messages.length; i++) {
          const msg = origPayload.messages[i];
          if (!isRecord(msg)) continue;
          if (i === 0 && (msg.role === 'system' || msg.role === 'developer') && typeof msg.content === 'string') {
            rawSys = msg.content;
            pureSys = extractPureTavernSystemPrompt(rawSys, cfg.customSystemPrompt);
            if (pureSys) cleanedMessages.push({ ...msg, content: pureSys });
            continue;
          }
          if (msg.role === 'user' && typeof msg.content === 'string') {
            const stripped = stripOpenClawInboundMeta(msg.content);
            if (!stripped) continue;
            if (cfg.unfoldMultiTurnHistory !== false) {
              const parsed = parsePackedHistoryTurns(stripped);
              if (parsed) {
                for (const t of parsed) {
                  cleanedMessages.push({ role: t.role, content: t.text });
                }
                continue;
              }
            }
            cleanedMessages.push({ ...msg, content: stripped });
          } else {
            cleanedMessages.push(msg);
          }
        }

        writeDebugSummary(cfg, {
          transport: 'openai-compatible',
          agentId: ctx?.agentId,
          provider: event.provider,
          model: event.model,
          origSystemChars: rawSys.length,
          pureSystemChars: pureSys.length,
          origTurns: origPayload.messages.length,
          unfoldedTurns: cleanedMessages.length,
          roles: cleanedMessages.map(m => m.role),
          hasTools: Boolean(origPayload.tools),
        });

        return {
          payload: {
            ...origPayload,
            messages: cleanedMessages,
          },
        };
      }

      return undefined;
    });
  },
};

export default pluginEntry;
