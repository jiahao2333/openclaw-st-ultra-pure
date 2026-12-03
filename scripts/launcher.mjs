import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildSanitizedProxyEnv, parseListenPort } from './setup.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const BASE_DIR = path.resolve(SCRIPT_DIR, '..');
const IS_WIN = process.platform === 'win32';

const portableNode = IS_WIN
  ? path.join(BASE_DIR, 'runtime', 'node', 'node.exe')
  : path.join(BASE_DIR, 'runtime', 'node', 'bin', 'node');
const nodeBin = fs.existsSync(portableNode) ? portableNode : process.execPath;
const openclawEntry = path.join(BASE_DIR, 'app', 'node_modules', 'openclaw', 'openclaw.mjs');

const stateDir = path.join(BASE_DIR, 'state');
const configPath = path.join(stateDir, 'openclaw.json');
const langFile = path.join(stateDir, '.ui-lang');
fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });

let lang = 'en';
try {
  if (fs.existsSync(langFile)) {
    const saved = fs.readFileSync(langFile, 'utf8').trim();
    if (['en', 'ja', 'zh'].includes(saved)) lang = saved;
  } else {
    const loc = (Intl.DateTimeFormat().resolvedOptions().locale || '').toLowerCase();
    if (loc.startsWith('ja')) lang = 'ja';
    else if (loc.startsWith('zh')) lang = 'zh';
  }
} catch {
  /* ignore */
}

const MESSAGES = {
  en: {
    missingSetup: '[Error] OpenClaw installation or ./state/openclaw.json is missing/corrupted. Please run setup.cmd (Windows) or ./setup.sh (macOS/Linux) first.',
    loginBanner: 'Google AI Ultra OAuth Sign-In (Shared across all 15 SillyTavern tiers; single-account use recommended to avoid upstream risk control)',
    scopeTip: 'IMPORTANT: Keep "Use your Google Account to access generative AI capabilities" checked on the Google consent page!',
    statusBanner: 'Current Authenticated Accounts & Models:',
    gwBanner: 'SillyTavern Zero-Base Passthrough Gateway (Client Tools / Anti-Truncation Supported)',
    gwHint: 'Keep this window open while using SillyTavern; close it anytime to exit cleanly.',
    uiBanner: 'Opening OpenClaw Control UI in your default browser...',
    cliBanner: 'OpenClaw Portable CLI Shell Ready.',
  },
  ja: {
    missingSetup: '[エラー] OpenClaw 本体または ./state/openclaw.json が見つからないか破損しています。先に setup.cmd（Windows）または ./setup.sh（macOS/Linux）を実行してください。',
    loginBanner: 'Google AI Ultra OAuth ログイン（全15モデル枠で自動共有 ※アカウント制限回避のため単一アカウント固定での利用を推奨）',
    scopeTip: '【重要】Google 認可画面で「Use your Google Account to access generative AI capabilities」に必ずチェックを入れてください！',
    statusBanner: '現在の認証済みアカウントとモデル状態：',
    gwBanner: 'SillyTavern ゼロベース透過プロキシ（クライアント側ツール呼び出し／切断対策対応）',
    gwHint: 'SillyTavern 利用中はこのウィンドウを開いたままにし、終了時は閉じてください。',
    uiBanner: 'ブラウザで OpenClaw 管理パネル (Control UI) を開いています...',
    cliBanner: 'OpenClaw ポータブル CLI ターミナルが準備完了しました。',
  },
  zh: {
    missingSetup: '[错误] 未检测到完整的 OpenClaw 环境或 ./state/openclaw.json 配置文件损坏。请先运行 setup.cmd（Windows）或 ./setup.sh（macOS/Linux）完成初始化！',
    loginBanner: 'Google AI Ultra 官方 OAuth 登录向导（登录一次全部 15 个酒馆档位自动共享；建议固定单账号使用，不建议多号轮换以防触发风控）',
    scopeTip: '【重要提示】在 Google 授权页请务必勾选 "Use your Google Account to access generative AI capabilities"！',
    statusBanner: '当前已绑定的账号与模型状态检查：',
    gwBanner: 'SillyTavern 酒馆零底座透明直通网关（原生支持酒馆工具调用抗截断）',
    gwHint: '保持本窗口开启即可在酒馆对话；不玩时直接点击右上角关闭即可彻底退出！',
    uiBanner: '正在为您打开 OpenClaw 本地可视化管理面板 (Control UI)...',
    cliBanner: 'OpenClaw 专属便携命令行环境已就绪。',
  },
};

const t = MESSAGES[lang] || MESSAGES.en;

if (!fs.existsSync(openclawEntry) || !fs.existsSync(configPath)) {
  console.error(t.missingSetup);
  process.exit(1);
}

let cfgPort = 18789;
let cfgToken = '';
let cfgProxy = '';
try {
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  cfgPort = parseListenPort(cfg?.gateway?.port, 18789);
  cfgToken = typeof cfg?.gateway?.auth?.token === 'string' ? cfg.gateway.auth.token.trim() : '';
  if (cfg?.proxy?.enabled && cfg?.proxy?.proxyUrl) cfgProxy = cfg.proxy.proxyUrl;
  if (!cfgToken) throw new Error('Missing gateway.auth.token');
} catch {
  console.error(t.missingSetup);
  process.exit(1);
}

const baseEnv = buildSanitizedProxyEnv(process.env, cfgProxy);
const env = {
  ...baseEnv,
  PATH: `${path.dirname(nodeBin)}${path.delimiter}${path.join(BASE_DIR, 'app', 'node_modules', '.bin')}${path.delimiter}${baseEnv.PATH || baseEnv.Path || ''}`,
  OPENCLAW_HOME: stateDir,
  OPENCLAW_STATE_DIR: stateDir,
  OPENCLAW_CONFIG_PATH: configPath,
};

function runOpenClaw(args) {
  const res = spawnSync(nodeBin, [openclawEntry, ...args], {
    cwd: BASE_DIR,
    env,
    stdio: 'inherit',
    shell: false,
  });
  return res.status ?? 0;
}

const mode = (process.argv[2] || '').toLowerCase();
const extraArgs = process.argv.slice(3);

if (mode === 'login') {
  console.log('============================================================================');
  console.log(`  ${t.loginBanner}`);
  console.log(`  ${t.scopeTip}`);
  console.log('============================================================================\n');
  const code = runOpenClaw([
    'models',
    'auth',
    'login',
    '--provider',
    'google',
    '--method',
    'oauth',
    '--agent',
    'main',
    ...extraArgs,
  ]);
  console.log('\n============================================================================');
  console.log(`  ${t.statusBanner}`);
  console.log('============================================================================');
  runOpenClaw(['models', 'status', '--agent', 'main']);
  process.exit(code);
} else if (mode === 'gateway') {
  console.log('============================================================================');
  console.log(`  ${t.gwBanner}`);
  console.log(`  * Base URL : http://127.0.0.1:${cfgPort}/v1`);
  console.log(`  * API Key  : ${cfgToken}`);
  console.log(`  * Proxy    : ${cfgProxy || 'Direct'}`);
  console.log(`  * ${t.gwHint}`);
  console.log('============================================================================\n');
  process.exit(runOpenClaw(['gateway', 'run', ...extraArgs]));
} else if (mode === 'dashboard') {
  console.log(`${t.uiBanner}\n`);
  process.exit(runOpenClaw(['dashboard', ...extraArgs]));
} else if (mode === 'cli') {
  if (extraArgs.length > 0) {
    process.exit(runOpenClaw(extraArgs));
  }
  console.log(`${t.cliBanner}\n`);
  const shell = IS_WIN ? 'cmd.exe' : process.env.SHELL || '/bin/bash';
  const shellArgs = IS_WIN ? ['/k'] : [];
  const res = spawnSync(shell, shellArgs, { cwd: BASE_DIR, env, stdio: 'inherit', shell: false });
  process.exit(res.status ?? 0);
} else {
  console.error(`Unknown launcher mode: ${mode}`);
  process.exit(1);
}
