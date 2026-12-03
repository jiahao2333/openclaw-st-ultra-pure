import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

export const VERIFIED_OPENCLAW_SPEC = 'openclaw@~2026.12.1';

export function generateRandomApiToken() {
  return `st-oc-${crypto.randomBytes(18).toString('base64url')}`;
}

export const BUILTIN_TOOL_DENYLIST = [
  'group:openclaw',
  'group:plugins',
  'group:fs',
  'group:runtime',
  'group:web',
  'group:memory',
  'group:sessions',
  'group:ui',
  'group:messaging',
  'group:automation',
  'group:nodes',
  'group:agents',
  'group:media',
  'transcripts',
  'search',
  'find',
  'grep',
  'glob',
  'github_read',
  'github_search',
  'structured_output',
];

const I18N = {
  en: {
    banner: 'OpenClaw x SillyTavern (Google AI Ultra) — Zero-Overhead Setup Wizard',
    askProxy: 'Outbound HTTP proxy URL (press Enter for default, or type "none" for direct connection)',
    askPort: 'Local Gateway listen port',
    askToken: 'Local API Bearer Key for SillyTavern',
    installing: 'Installing verified openclaw (~2026.12.1) into ./app (self-contained)...',
    installedOk: 'OpenClaw package installed successfully.',
    writingCfg: 'Generating zero-overhead ./state/openclaw.json and pure-ASCII launcher scripts...',
    doneTitle: 'Setup Complete! Follow these 3 steps to use in SillyTavern:',
    step1Win: '1. Double-click  1_Login_Google_Ultra.cmd  to sign in with your Google AI Ultra account.',
    step2Win: '2. Double-click  2_Start_ST_Gateway.cmd    to start the local reverse proxy (close window to stop).',
    step1Posix: '1. Run  ./1_login_google_ultra.sh  to sign in with your Google AI Ultra account.',
    step2Posix: '2. Run  ./2_start_st_gateway.sh    to start the local reverse proxy (Ctrl+C to stop).',
    step3: '3. In SillyTavern -> API Connections -> Chat Completion -> Custom (OpenAI-compatible):',
    apiUrlLabel: '   - Custom Endpoint (Base URL)',
    apiKeyLabel: '   - Custom API Key            ',
    modelHint: '   - Click Connect and pick any openclaw/st-gemini-* model + thinking tier from the dropdown!',
  },
  ja: {
    banner: 'OpenClaw x SillyTavern (Google AI Ultra) — ゼロオーバーヘッド自動構築ウィザード',
    askProxy: '外部接続用 HTTP プロキシ URL（Enter で既定値、直接接続する場合は "none" と入力）',
    askPort: 'ローカル Gateway 待受ポート番号',
    askToken: 'SillyTavern 接続用ローカル API キー',
    installing: './app フォルダに検証済みの openclaw (~2026.12.1) をローカルインストールしています...',
    installedOk: 'OpenClaw パッケージのインストールが完了しました。',
    writingCfg: 'ゼロベース設定 ./state/openclaw.json と起動スクリプトを生成しています...',
    doneTitle: 'セットアップ完了！以下の3ステップで SillyTavern から利用できます：',
    step1Win: '1. 1_Login_Google_Ultra.cmd をダブルクリックして Google AI Ultra アカウントでログインします。',
    step2Win: '2. 2_Start_ST_Gateway.cmd   をダブルクリックしてローカルプロキシを起動します（ウィンドウを閉じると完全終了）。',
    step1Posix: '1. ./1_login_google_ultra.sh を実行して Google AI Ultra アカウントでログインします。',
    step2Posix: '2. ./2_start_st_gateway.sh   を実行してローカルプロキシを起動します（Ctrl+C で終了）。',
    step3: '3. SillyTavern の「API接続」->「Chat Completion」->「Custom (OpenAI-compatible)」に以下を入力：',
    apiUrlLabel: '   - Custom Endpoint (Base URL)',
    apiKeyLabel: '   - Custom API Key            ',
    modelHint: '   - Connect を押すと、モデル一覧から openclaw/st-gemini-*（思考レベル別）をそのまま選択できます！',
  },
  zh: {
    banner: 'OpenClaw x SillyTavern (Google AI Ultra) — 酒馆零底座透明反代一键部署向导',
    askProxy: '外网 HTTP 代理地址（直接回车使用默认值；海外直连无需代理请输入 "none"）',
    askPort: '本地反代网关监听端口',
    askToken: '本地酒馆连接密钥 (API Key)',
    installing: '正在将经兼容性验证的 openclaw (~2026.12.1) 绿色安装至 ./app 目录（不污染全局环境）...',
    installedOk: 'OpenClaw 核心包安装完成！',
    writingCfg: '正在动态生成零硬编码 ./state/openclaw.json 与纯 ASCII 防乱码启动脚本...',
    doneTitle: '部署大功告成！只需三步即可在酒馆（SillyTavern）畅享 Google AI Ultra 额度：',
    step1Win: '1. 双击运行  1_Login_Google_Ultra.cmd  登录您的 Google AI Ultra 账号（建议固定单号使用以防触发风控）。',
    step2Win: '2. 双击运行  2_Start_ST_Gateway.cmd    启动酒馆纯净反代网关（不玩时直接关窗即退，零后台常驻）。',
    step1Posix: '1. 运行  ./1_login_google_ultra.sh  登录您的 Google AI Ultra 账号（建议固定单号使用以防触发风控）。',
    step2Posix: '2. 运行  ./2_start_st_gateway.sh    启动酒馆纯净反代网关（Ctrl+C 即可彻底停止）。',
    step3: '3. 打开酒馆顶部的「API 连接」->「Chat Completion」->「Custom (OpenAI-compatible)」填入：',
    apiUrlLabel: '   - 自定义端点 (Base URL)',
    apiKeyLabel: '   - 自定义 API Key      ',
    modelHint: '   - 点击 Connect 连接后，直接在模型下拉菜单点选任意 openclaw/st-gemini-* 模型与思考档位即可！',
  },
};

function parseCliArgs(argv) {
  const out = {
    lang: '',
    proxy: undefined,
    port: undefined,
    token: undefined,
    yes: false,
    skipInstall: false,
    latest: false,
    targetDir: REPO_ROOT,
  };
  for (const arg of argv) {
    if (arg === '-y' || arg === '--yes') out.yes = true;
    else if (arg === '--skip-install') out.skipInstall = true;
    else if (arg === '--latest') out.latest = true;
    else if (arg.startsWith('--lang=')) out.lang = arg.slice(7).trim().toLowerCase();
    else if (arg.startsWith('--proxy=')) out.proxy = arg.slice(8).trim();
    else if (arg.startsWith('--port=')) out.port = Number(arg.slice(7).trim());
    else if (arg.startsWith('--token=')) out.token = arg.slice(8).trim();
    else if (arg.startsWith('--target-dir=')) out.targetDir = path.resolve(arg.slice(13).trim());
  }
  return out;
}

function detectSystemLang() {
  const raw = (process.env.LC_ALL || process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || '').toLowerCase();
  if (raw.startsWith('ja')) return 'ja';
  if (raw.startsWith('zh')) return 'zh';
  return 'en';
}

function probeLocalPort(port, timeoutMs = 250) {
  return new Promise(resolve => {
    const socket = new net.Socket();
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, '127.0.0.1');
  });
}

async function detectDefaultProxy() {
  const envProxy = (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || '').trim();
  if (envProxy.startsWith('http://') || envProxy.startsWith('https://')) {
    return envProxy;
  }
  const commonPorts = [7890, 7897, 10808, 10809, 1080, 2080];
  for (const p of commonPorts) {
    if (await probeLocalPort(p)) {
      return `http://127.0.0.1:${p}`;
    }
  }
  return 'none';
}

export function buildOpenClawConfig({ baseDir, port = 18789, token = generateRandomApiToken(), proxyUrl = '' }) {
  const normBase = path.resolve(baseDir).replace(/\\/g, '/');
  const workspacePath = `${normBase}/workspace-empty`;
  const pluginPath = `${normBase}/plugins/st-ultra-pure`;

  return {
    gateway: {
      mode: 'local',
      resources: {
        profile: 'lean',
      },
      port,
      bind: 'loopback',
      auth: {
        mode: 'token',
        token,
      },
      uploads: {
        enabled: true,
      },
      http: {
        endpoints: {
          chatCompletions: {
            enabled: true,
          },
        },
      },
    },
    ...(proxyUrl && proxyUrl.toLowerCase() !== 'none'
      ? {
          proxy: {
            enabled: true,
            proxyUrl,
            loopbackMode: 'gateway-only',
          },
        }
      : {}),
    telemetry: {
      enabled: false,
    },
    update: {
      checkOnStart: false,
    },
    memory: {
      citations: 'off',
      search: {
        enabled: false,
        rememberAcrossConversations: false,
        provider: 'none',
      },
    },
    tools: {
      // Explicit built-in group denylist (never `"*"`!) so OpenClaw built-in tools are 100% disabled
      // while SillyTavern's own client `tools` / `tool_choice` (anti-truncation) pass through 100% intact!
      deny: [...BUILTIN_TOOL_DENYLIST],
      toolSearch: false,
      codeMode: false,
      swarm: false,
      updatePlan: false,
    },
    agents: {
      ownership: 'explicit',
      defaults: {
        systemAgent: {
          agentId: 'main',
        },
        authInheritance: {
          agentId: 'main',
        },
        workspace: workspacePath,
        skipBootstrap: true,
        skipOptionalBootstrapFiles: ['SOUL.md', 'USER.md', 'HEARTBEAT.md', 'IDENTITY.md'],
        contextInjection: 'never',
        startupContext: {
          enabled: false,
        },
        skills: [],
        compaction: {
          enabled: false,
        },
        model: {
          primary: 'google/gemini-4-carbon',
        },
        thinkingDefault: 'medium',
        reasoningDefault: 'off',
        verboseDefault: 'off',
      },
      entries: {
        main: {
          name: 'OpenClaw Control UI Main',
          model: 'google/gemini-4-carbon',
          thinkingDefault: 'medium',
        },
        'st-gemini-4-carbon-high': {
          name: 'SillyTavern · Gemini 4 Carbon (High)',
          model: 'google/gemini-4-carbon',
          thinkingDefault: 'high',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-carbon-medium': {
          name: 'SillyTavern · Gemini 4 Carbon (Medium)',
          model: 'google/gemini-4-carbon',
          thinkingDefault: 'medium',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-carbon-adaptive': {
          name: 'SillyTavern · Gemini 4 Carbon (Adaptive)',
          model: 'google/gemini-4-carbon',
          thinkingDefault: 'adaptive',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-carbon-low': {
          name: 'SillyTavern · Gemini 4 Carbon (Low)',
          model: 'google/gemini-4-carbon',
          thinkingDefault: 'low',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-carbon-off': {
          name: 'SillyTavern · Gemini 4 Carbon (Off)',
          model: 'google/gemini-4-carbon',
          thinkingDefault: 'off',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-hydrogen-high': {
          name: 'SillyTavern · Gemini 4 Hydrogen (High)',
          model: 'google/gemini-4-hydrogen',
          thinkingDefault: 'high',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-hydrogen-medium': {
          name: 'SillyTavern · Gemini 4 Hydrogen (Medium)',
          model: 'google/gemini-4-hydrogen',
          thinkingDefault: 'medium',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-hydrogen-low': {
          name: 'SillyTavern · Gemini 4 Hydrogen (Low)',
          model: 'google/gemini-4-hydrogen',
          thinkingDefault: 'low',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-hydrogen-off': {
          name: 'SillyTavern · Gemini 4 Hydrogen (Off)',
          model: 'google/gemini-4-hydrogen',
          thinkingDefault: 'off',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-neon-high': {
          name: 'SillyTavern · Gemini 4 Neon (High)',
          model: 'google/gemini-4-neon',
          thinkingDefault: 'high',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-neon-medium': {
          name: 'SillyTavern · Gemini 4 Neon (Medium)',
          model: 'google/gemini-4-neon',
          thinkingDefault: 'medium',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-neon-low': {
          name: 'SillyTavern · Gemini 4 Neon (Low)',
          model: 'google/gemini-4-neon',
          thinkingDefault: 'low',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-4-neon-off': {
          name: 'SillyTavern · Gemini 4 Neon (Off)',
          model: 'google/gemini-4-neon',
          thinkingDefault: 'off',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-3-5-flash-lite-medium': {
          name: 'SillyTavern · Gemini 3.5 Flash-Lite (Medium)',
          model: 'google/gemini-3.5-flash-lite',
          thinkingDefault: 'medium',
          contextInjection: 'never',
          skills: [],
        },
        'st-gemini-3-5-flash-lite-off': {
          name: 'SillyTavern · Gemini 3.5 Flash-Lite (Off)',
          model: 'google/gemini-3.5-flash-lite',
          thinkingDefault: 'off',
          contextInjection: 'never',
          skills: [],
        },
      },
    },
    plugins: {
      load: {
        paths: [pluginPath],
      },
      entries: {
        'active-memory': {
          enabled: false,
        },
        'st-ultra-pure': {
          enabled: true,
          hooks: {
            allowConversationAccess: true,
            allowPromptModification: true,
            allowModelRequest: true,
          },
          config: {
            enabled: true,
            interceptAllOpenAiRequests: true,
            unfoldMultiTurnHistory: true,
            firstTurnPlaceholder: '[Start]',
            customSystemPrompt: '',
            debugDumpLastPayload: false,
          },
        },
      },
    },
  };
}

/**
 * Generate 100% pure-ASCII + CRLF `.cmd` wrappers on Windows (or `.sh` on macOS/Linux)
 * that delegate all localized UTF-8 output and execution to `scripts/launcher.mjs`.
 * This completely eliminates Windows `cmd.exe` GBK/Shift-JIS multi-byte offset corruption!
 */
export function writeLauncherScripts({ baseDir, port, lang = 'en', platform = process.platform }) {
  const stateDir = path.join(baseDir, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(path.join(stateDir, '.ui-lang'), `${lang}\n`, 'utf8');

  if (platform === 'win32') {
    const buildWinCmd = (mode, pauseAfter = true, customTitle = '') => {
      const lines = [
        '@echo off',
        'chcp 65001 >nul',
        ...(customTitle ? [`title ${customTitle}`] : []),
        'if exist "%~dp0runtime\\node\\node.exe" (',
        `  "%~dp0runtime\\node\\node.exe" "%~dp0scripts\\launcher.mjs" ${mode} %*`,
        ') else (',
        `  node "%~dp0scripts\\launcher.mjs" ${mode} %*`,
        ')',
        ...(pauseAfter ? ['echo.', 'pause'] : []),
        '',
      ];
      return lines.join('\r\n');
    };

    fs.writeFileSync(path.join(baseDir, '1_Login_Google_Ultra.cmd'), buildWinCmd('login', true), 'ascii');
    fs.writeFileSync(
      path.join(baseDir, '2_Start_ST_Gateway.cmd'),
      buildWinCmd('gateway', true, `OpenClaw ST Pure Gateway (127.0.0.1:${port})`),
      'ascii'
    );
    fs.writeFileSync(path.join(baseDir, '3_Open_Control_UI.cmd'), buildWinCmd('dashboard', true), 'ascii');
    fs.writeFileSync(path.join(baseDir, '4_OpenClaw_CLI.cmd'), buildWinCmd('cli', false), 'ascii');
  } else {
    const buildPosixSh = mode =>
      [
        '#!/usr/bin/env bash',
        'set -euo pipefail',
        'BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
        'if [[ -x "$BASE_DIR/runtime/node/bin/node" ]]; then',
        `  exec "$BASE_DIR/runtime/node/bin/node" "$BASE_DIR/scripts/launcher.mjs" ${mode} "$@"`,
        'else',
        `  exec node "$BASE_DIR/scripts/launcher.mjs" ${mode} "$@"`,
        'fi',
        '',
      ].join('\n');

    for (const [name, mode] of [
      ['1_login_google_ultra.sh', 'login'],
      ['2_start_st_gateway.sh', 'gateway'],
      ['3_open_control_ui.sh', 'dashboard'],
      ['4_openclaw_cli.sh', 'cli'],
    ]) {
      fs.writeFileSync(path.join(baseDir, name), buildPosixSh(mode), { encoding: 'utf8', mode: 0o755 });
    }
  }
}

async function runInteractiveWizard() {
  const args = parseCliArgs(process.argv.slice(2));
  const rl = !args.yes && process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;

  try {
    let lang = ['en', 'ja', 'zh'].includes(args.lang) ? args.lang : '';
    if (!lang) {
      const defLang = detectSystemLang();
      if (rl) {
        console.log('============================================================================');
        console.log('  Select Language / 言語を選択 / 请选择语言:');
        console.log('    [1] English   [2] 日本語   [3] 简体中文');
        console.log('============================================================================');
        const ans = (await rl.question(`Choice [default: ${defLang === 'zh' ? '3' : defLang === 'ja' ? '2' : '1'}]: `)).trim();
        if (ans === '1' || ans.toLowerCase() === 'en') lang = 'en';
        else if (ans === '2' || ans.toLowerCase() === 'ja') lang = 'ja';
        else if (ans === '3' || ans.toLowerCase().startsWith('zh')) lang = 'zh';
        else lang = defLang;
      } else {
        lang = defLang;
      }
    }

    const t = I18N[lang] || I18N.en;
    console.log(`\n=== ${t.banner} ===\n`);

    const detectedProxy = await detectDefaultProxy();
    let proxyUrl = args.proxy;
    if (proxyUrl === undefined) {
      if (rl) {
        const ans = (await rl.question(`${t.askProxy} [${detectedProxy}]: `)).trim();
        proxyUrl = ans || detectedProxy;
      } else {
        proxyUrl = detectedProxy;
      }
    }
    if (proxyUrl.toLowerCase() === 'none') proxyUrl = '';

    let port = args.port;
    if (!port || !Number.isInteger(port) || port < 1 || port > 65535) {
      if (rl) {
        const ans = (await rl.question(`${t.askPort} [18789]: `)).trim();
        port = ans ? Number(ans) : 18789;
      } else {
        port = 18789;
      }
    }

    const baseDir = args.targetDir;
    const appDir = path.join(baseDir, 'app');
    const stateDir = path.join(baseDir, 'state');
    const workspaceDir = path.join(baseDir, 'workspace-empty');
    const existingCfgPath = path.join(stateDir, 'openclaw.json');

    let defaultToken = '';
    try {
      if (fs.existsSync(existingCfgPath)) {
        const prev = JSON.parse(fs.readFileSync(existingCfgPath, 'utf8'));
        if (typeof prev?.gateway?.auth?.token === 'string' && prev.gateway.auth.token.trim()) {
          defaultToken = prev.gateway.auth.token.trim();
        }
      }
    } catch {
      /* ignore */
    }
    if (!defaultToken) {
      defaultToken = generateRandomApiToken();
    }

    let token = args.token;
    if (!token) {
      if (rl) {
        const ans = (await rl.question(`${t.askToken} [${defaultToken}]: `)).trim();
        token = ans || defaultToken;
      } else {
        token = defaultToken;
      }
    }

    fs.mkdirSync(appDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });

    const appPkgPath = path.join(appDir, 'package.json');
    if (!fs.existsSync(appPkgPath)) {
      fs.writeFileSync(
        appPkgPath,
        JSON.stringify({ name: 'openclaw-portable-app', private: true, version: '1.0.0' }, null, 2),
        'utf8'
      );
    }

    if (!args.skipInstall) {
      const ocEntry = path.join(appDir, 'node_modules', 'openclaw', 'openclaw.mjs');
      if (!fs.existsSync(ocEntry) || args.latest) {
        const pkgSpec = args.latest ? 'openclaw@latest' : VERIFIED_OPENCLAW_SPEC;
        console.log(`\n[*] ${t.installing}`);
        const npmCmd = IS_WIN ? 'npm.cmd' : 'npm';
        const env = { ...process.env };
        if (proxyUrl) {
          env.HTTP_PROXY = proxyUrl;
          env.HTTPS_PROXY = proxyUrl;
          env.npm_config_proxy = proxyUrl;
          env.npm_config_https_proxy = proxyUrl;
        }
        const res = spawnSync(
          npmCmd,
          ['install', pkgSpec, '--no-audit', '--no-fund'],
          { cwd: appDir, env, stdio: 'inherit', shell: IS_WIN }
        );
        if (res.status !== 0) {
          throw new Error(`npm install ${pkgSpec} exited with status ${res.status}`);
        }
        console.log(`[+] ${t.installedOk}`);
      }
    }

    console.log(`[*] ${t.writingCfg}`);
    const cfg = buildOpenClawConfig({ baseDir, port, token, proxyUrl });
    fs.writeFileSync(path.join(stateDir, 'openclaw.json'), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    writeLauncherScripts({ baseDir, port, lang });

    console.log('\n============================================================================');
    console.log(`  ${t.doneTitle}`);
    console.log('----------------------------------------------------------------------------');
    console.log(`  ${IS_WIN ? t.step1Win : t.step1Posix}`);
    console.log(`  ${IS_WIN ? t.step2Win : t.step2Posix}`);
    console.log(`  ${t.step3}`);
    console.log(`  ${t.apiUrlLabel} : http://127.0.0.1:${port}/v1`);
    console.log(`  ${t.apiKeyLabel} : ${token}`);
    console.log(`  ${t.modelHint}`);
    console.log('============================================================================\n');
  } finally {
    rl?.close();
  }
}

if (path.resolve(process.argv[1] || '') === __filename) {
  runInteractiveWizard().catch(err => {
    console.error('[Setup Error]', err.message || err);
    process.exit(1);
  });
}
