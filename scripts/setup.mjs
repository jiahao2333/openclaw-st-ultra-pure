import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const IS_WIN = process.platform === 'win32';

const I18N = {
  en: {
    banner: 'OpenClaw x SillyTavern (Google AI Ultra) — Zero-Overhead Setup Wizard',
    askProxy: 'Outbound HTTP proxy URL (press Enter for default, or type "none" for direct connection)',
    askPort: 'Local Gateway listen port',
    askToken: 'Local API Bearer Key for SillyTavern',
    installing: 'Installing latest openclaw into ./app (self-contained)...',
    installedOk: 'OpenClaw package installed successfully.',
    writingCfg: 'Generating zero-overhead ./state/openclaw.json and launcher scripts...',
    doneTitle: 'Setup Complete! Follow these 3 steps to use in SillyTavern:',
    step1Win: '1. Double-click  1_Login_Google_Ultra.cmd  to sign in with your Google AI Ultra account(s).',
    step2Win: '2. Double-click  2_Start_ST_Gateway.cmd    to start the local reverse proxy (close window to stop).',
    step1Posix: '1. Run  ./1_login_google_ultra.sh  to sign in with your Google AI Ultra account(s).',
    step2Posix: '2. Run  ./2_start_st_gateway.sh    to start the local reverse proxy (Ctrl+C to stop).',
    step3: '3. In SillyTavern -> API Connections -> Chat Completion -> Custom (OpenAI-compatible):',
    apiUrlLabel: '   - Custom Endpoint (Base URL)',
    apiKeyLabel: '   - Custom API Key            ',
    modelHint: '   - Click Connect and pick any openclaw/st-gemini-* model + thinking tier from the dropdown!',
    loginBanner: 'Google AI Ultra OAuth Sign-In (Run again anytime to add multiple Google accounts)',
    gwBanner: 'SillyTavern Zero-Base Passthrough Gateway (Close this window anytime to exit cleanly)',
    uiBanner: 'Opening OpenClaw Control UI in your default browser...',
    cliBanner: 'OpenClaw Portable CLI Shell Ready.',
  },
  ja: {
    banner: 'OpenClaw x SillyTavern (Google AI Ultra) — ゼロオーバーヘッド自動構築ウィザード',
    askProxy: '外部接続用 HTTP プロキシ URL（Enter で既定値、直接接続する場合は "none" と入力）',
    askPort: 'ローカル Gateway 待受ポート番号',
    askToken: 'SillyTavern 接続用ローカル API キー',
    installing: './app フォルダに最新の openclaw をローカルインストールしています...',
    installedOk: 'OpenClaw パッケージのインストールが完了しました。',
    writingCfg: 'ゼロベース設定 ./state/openclaw.json と起動スクリプトを生成しています...',
    doneTitle: 'セットアップ完了！以下の3ステップで SillyTavern から利用できます：',
    step1Win: '1. 1_Login_Google_Ultra.cmd をダブルクリックして Google AI Ultra アカウントでログインします（複数アカウント追加可）。',
    step2Win: '2. 2_Start_ST_Gateway.cmd   をダブルクリックしてローカルプロキシを起動します（ウィンドウを閉じると完全終了）。',
    step1Posix: '1. ./1_login_google_ultra.sh を実行して Google AI Ultra アカウントでログインします。',
    step2Posix: '2. ./2_start_st_gateway.sh   を実行してローカルプロキシを起動します（Ctrl+C で終了）。',
    step3: '3. SillyTavern の「API接続」->「Chat Completion」->「Custom (OpenAI-compatible)」に以下を入力：',
    apiUrlLabel: '   - Custom Endpoint (Base URL)',
    apiKeyLabel: '   - Custom API Key            ',
    modelHint: '   - Connect を押すと、モデル一覧から openclaw/st-gemini-*（思考レベル別）をそのまま選択できます！',
    loginBanner: 'Google AI Ultra OAuth ログイン（複数アカウントを追加する場合は再実行してください）',
    gwBanner: 'SillyTavern ゼロベース透過プロキシ稼働中（終了時はこのウィンドウを閉じてください）',
    uiBanner: 'ブラウザで OpenClaw 管理パネル (Control UI) を開いています...',
    cliBanner: 'OpenClaw ポータブル CLI ターミナルが準備完了しました。',
  },
  zh: {
    banner: 'OpenClaw x SillyTavern (Google AI Ultra) — 酒馆零底座透明反代一键部署向导',
    askProxy: '外网 HTTP 代理地址（直接回车使用默认值；海外直连无需代理请输入 "none"）',
    askPort: '本地反代网关监听端口',
    askToken: '本地酒馆连接密钥 (API Key)',
    installing: '正在将最新版 openclaw 绿色安装至 ./app 目录（不污染全局环境）...',
    installedOk: 'OpenClaw 核心包安装完成！',
    writingCfg: '正在动态生成零硬编码 ./state/openclaw.json 与一键启动脚本...',
    doneTitle: '部署大功告成！只需三步即可在酒馆（SillyTavern）畅享 Google AI Ultra 额度：',
    step1Win: '1. 双击运行  1_Login_Google_Ultra.cmd  登录您的 Google AI Ultra 账号（支持重复运行叠加多个账号）。',
    step2Win: '2. 双击运行  2_Start_ST_Gateway.cmd    启动酒馆纯净反代网关（不玩时直接关窗即退，零后台常驻）。',
    step1Posix: '1. 运行  ./1_login_google_ultra.sh  登录您的 Google AI Ultra 账号（可重复运行添加多账号）。',
    step2Posix: '2. 运行  ./2_start_st_gateway.sh    启动酒馆纯净反代网关（Ctrl+C 即可彻底停止）。',
    step3: '3. 打开酒馆顶部的「API 连接」->「Chat Completion」->「Custom (OpenAI-compatible)」填入：',
    apiUrlLabel: '   - 自定义端点 (Base URL)',
    apiKeyLabel: '   - 自定义 API 密钥      ',
    modelHint: '   - 点击 Connect 连接后，直接在模型下拉菜单点选任意 openclaw/st-gemini-* 模型与思考档位即可！',
    loginBanner: 'Google AI Ultra 官方 OAuth 登录向导（有多个订阅号可重复运行共存）',
    gwBanner: 'SillyTavern 酒馆零底座透明直通网关运行中（用完直接关闭本窗口即可彻底退出）',
    uiBanner: '正在为您打开 OpenClaw 本地可视化管理面板 (Control UI)...',
    cliBanner: 'OpenClaw 专属便携命令行环境已就绪。',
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
    targetDir: REPO_ROOT,
  };
  for (const arg of argv) {
    if (arg === '-y' || arg === '--yes') out.yes = true;
    else if (arg === '--skip-install') out.skipInstall = true;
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

export function buildOpenClawConfig({ baseDir, port = 18789, token = 'st-openclaw-local', proxyUrl = '' }) {
  const normBase = path.resolve(baseDir).replace(/\\/g, '/');
  const workspacePath = `${normBase}/workspace-empty`;
  const pluginPath = `${normBase}/plugins/st-ultra-pure`;

  const cfg = {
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
      deny: ['*'],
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
            customSystemPrompt: '',
            debugDumpLastPayload: false,
          },
        },
      },
    },
  };

  return cfg;
}

function writeLauncherScripts({ baseDir, port, token, t }) {
  if (IS_WIN) {
    const winEnvHeader = [
      '@echo off',
      'chcp 65001 >nul',
      'set "BASE_DIR=%~dp0"',
      'if "%BASE_DIR:~-1%"=="\\" set "BASE_DIR=%BASE_DIR:~0,-1%"',
      'if exist "%BASE_DIR%\\runtime\\node\\node.exe" set "PATH=%BASE_DIR%\\runtime\\node;%PATH%"',
      'set "PATH=%BASE_DIR%\\app\\node_modules\\.bin;%PATH%"',
      'set "OPENCLAW_HOME=%BASE_DIR%\\state"',
      'set "OPENCLAW_STATE_DIR=%BASE_DIR%\\state"',
      'set "OPENCLAW_CONFIG_PATH=%BASE_DIR%\\state\\openclaw.json"',
      'set "NO_PROXY=localhost,127.0.0.1,::1"',
    ].join('\r\n');

    fs.writeFileSync(
      path.join(baseDir, '1_Login_Google_Ultra.cmd'),
      `${winEnvHeader}\r\necho ============================================================================\r\necho   ${t.loginBanner}\r\necho ============================================================================\r\ncall "%BASE_DIR%\\app\\node_modules\\.bin\\openclaw.cmd" models auth login --provider google --set-default\r\necho.\r\ncall "%BASE_DIR%\\app\\node_modules\\.bin\\openclaw.cmd" models status\r\npause\r\n`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(baseDir, '2_Start_ST_Gateway.cmd'),
      `${winEnvHeader}\r\ntitle OpenClaw ST Pure Gateway (127.0.0.1:${port})\r\necho ============================================================================\r\necho   ${t.gwBanner}\r\necho   * Base URL : http://127.0.0.1:${port}/v1\r\necho   * API Key  : ${token}\r\necho ============================================================================\r\ncall "%BASE_DIR%\\app\\node_modules\\.bin\\openclaw.cmd" gateway run\r\npause\r\n`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(baseDir, '3_Open_Control_UI.cmd'),
      `${winEnvHeader}\r\necho ${t.uiBanner}\r\ncall "%BASE_DIR%\\app\\node_modules\\.bin\\openclaw.cmd" dashboard\r\npause\r\n`,
      'utf8'
    );

    fs.writeFileSync(
      path.join(baseDir, '4_OpenClaw_CLI.cmd'),
      `${winEnvHeader}\r\nif not "%~1"=="" (\r\n  call "%BASE_DIR%\\app\\node_modules\\.bin\\openclaw.cmd" %*\r\n  exit /b %ERRORLEVEL%\r\n)\r\necho ${t.cliBanner}\r\ncmd /k\r\n`,
      'utf8'
    );
  } else {
    const posixHeader = [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'BASE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
      'if [[ -x "$BASE_DIR/runtime/node/bin/node" ]]; then export PATH="$BASE_DIR/runtime/node/bin:$PATH"; fi',
      'export PATH="$BASE_DIR/app/node_modules/.bin:$PATH"',
      'export OPENCLAW_HOME="$BASE_DIR/state"',
      'export OPENCLAW_STATE_DIR="$BASE_DIR/state"',
      'export OPENCLAW_CONFIG_PATH="$BASE_DIR/state/openclaw.json"',
      'export NO_PROXY="localhost,127.0.0.1,::1"',
    ].join('\n');

    const writeSh = (name, body) => {
      const full = path.join(baseDir, name);
      fs.writeFileSync(full, `${posixHeader}\n${body}\n`, { encoding: 'utf8', mode: 0o755 });
    };

    writeSh(
      '1_login_google_ultra.sh',
      `echo "=== ${t.loginBanner} ==="\n"$BASE_DIR/app/node_modules/.bin/openclaw" models auth login --provider google --set-default\n"$BASE_DIR/app/node_modules/.bin/openclaw" models status`
    );
    writeSh(
      '2_start_st_gateway.sh',
      `echo "=== ${t.gwBanner} ==="\necho "  * Base URL : http://127.0.0.1:${port}/v1"\necho "  * API Key  : ${token}"\nexec "$BASE_DIR/app/node_modules/.bin/openclaw" gateway run`
    );
    writeSh(
      '3_open_control_ui.sh',
      `echo "${t.uiBanner}"\n"$BASE_DIR/app/node_modules/.bin/openclaw" dashboard`
    );
    writeSh(
      '4_openclaw_cli.sh',
      `if [[ $# -gt 0 ]]; then exec "$BASE_DIR/app/node_modules/.bin/openclaw" "$@"; fi\necho "${t.cliBanner}"\nexec "\${SHELL:-/bin/bash}"`
    );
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

    let token = args.token;
    if (!token) {
      if (rl) {
        const ans = (await rl.question(`${t.askToken} [st-openclaw-local]: `)).trim();
        token = ans || 'st-openclaw-local';
      } else {
        token = 'st-openclaw-local';
      }
    }

    const baseDir = args.targetDir;
    const appDir = path.join(baseDir, 'app');
    const stateDir = path.join(baseDir, 'state');
    const workspaceDir = path.join(baseDir, 'workspace-empty');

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
      const ocBin = path.join(appDir, 'node_modules', '.bin', IS_WIN ? 'openclaw.cmd' : 'openclaw');
      if (!fs.existsSync(ocBin)) {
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
          ['install', 'openclaw@latest', '--no-audit', '--no-fund'],
          { cwd: appDir, env, stdio: 'inherit', shell: IS_WIN }
        );
        if (res.status !== 0) {
          throw new Error(`npm install openclaw@latest exited with status ${res.status}`);
        }
        console.log(`[+] ${t.installedOk}`);
      }
    }

    console.log(`[*] ${t.writingCfg}`);
    const cfg = buildOpenClawConfig({ baseDir, port, token, proxyUrl });
    fs.writeFileSync(path.join(stateDir, 'openclaw.json'), JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    writeLauncherScripts({ baseDir, port, token, t });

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
