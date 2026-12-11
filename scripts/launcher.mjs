import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  assertSupportedNodeRuntime,
  buildSanitizedProxyEnv,
  formatProxyForDisplay,
  isDirectModuleExecution,
  normalizeProxyInput,
  parseListenPort,
  stripUtf8Bom,
} from './setup.mjs';

const __filename = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(__filename);
const BASE_DIR = path.resolve(SCRIPT_DIR, '..');
const IS_WIN = process.platform === 'win32';

const MESSAGES = {
  en: {
    missingSetup:
      '[Error] OpenClaw installation or ./state/openclaw.json is missing/corrupted. Please run setup.cmd (Windows) or ./setup.sh (macOS/Linux) first.',
    loginBanner:
      'Google AI Ultra OAuth Sign-In (Shared across all 15 SillyTavern tiers; single-account use recommended to avoid upstream risk control)',
    scopeTip:
      'IMPORTANT: Keep "Use your Google Account to access generative AI capabilities" checked on the Google consent page!',
    statusBanner: 'Current Authenticated Accounts & Models:',
    gwBanner: 'SillyTavern Zero-Base Passthrough Gateway (Client Tools / Anti-Truncation Supported)',
    gwHint: 'Keep this window open while using SillyTavern; close it anytime to exit cleanly.',
    keyRedactNote: '(keep secret — redact before sharing screenshots)',
    uiBanner: 'Opening OpenClaw Control UI in your default browser...',
    cliBanner: 'OpenClaw Portable CLI Shell Ready.',
  },
  ja: {
    missingSetup:
      '[エラー] OpenClaw 本体または ./state/openclaw.json が見つからないか破損しています。先に setup.cmd（Windows）または ./setup.sh（macOS/Linux）を実行してください。',
    loginBanner:
      'Google AI Ultra OAuth ログイン（全15モデル枠で自動共有 ※アカウント制限回避のため単一アカウント固定での利用を推奨）',
    scopeTip:
      '【重要】Google 認可画面で「Use your Google Account to access generative AI capabilities」に必ずチェックを入れてください！',
    statusBanner: '現在の認証済みアカウントとモデル状態：',
    gwBanner: 'SillyTavern ゼロベース透過プロキシ（クライアント側ツール呼び出し／切断対策対応）',
    gwHint: 'SillyTavern 利用中はこのウィンドウを開いたままにし、終了時は閉じてください。',
    keyRedactNote: '（※秘密情報：スクショ共有時は必ず伏せてください）',
    uiBanner: 'ブラウザで OpenClaw 管理パネル (Control UI) を開いています...',
    cliBanner: 'OpenClaw ポータブル CLI ターミナルが準備完了しました。',
  },
  zh: {
    missingSetup:
      '[错误] 未检测到完整的 OpenClaw 环境或 ./state/openclaw.json 配置文件损坏。请先运行 setup.cmd（Windows）或 ./setup.sh（macOS/Linux）完成初始化！',
    loginBanner:
      'Google AI Ultra 官方 OAuth 登录向导（登录一次全部 15 个酒馆档位自动共享；建议固定单账号使用，不建议多号轮换以防触发风控）',
    scopeTip:
      '【重要提示】在 Google 授权页请务必勾选 "Use your Google Account to access generative AI capabilities"！',
    statusBanner: '当前已绑定的账号与模型状态检查：',
    gwBanner: 'SillyTavern 酒馆零底座透明直通网关（原生支持酒馆工具调用抗截断）',
    gwHint: '保持本窗口开启即可在酒馆对话；不玩时直接点击右上角关闭即可彻底退出！',
    keyRedactNote: '（请勿外泄，截屏求助请注意打码）',
    uiBanner: '正在为您打开 OpenClaw 本地可视化管理面板 (Control UI)...',
    cliBanner: 'OpenClaw 专属便携命令行环境已就绪。',
  },
};

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

const ALLOWED_PROXY_KEYS = new Set(['enabled', 'proxyUrl', 'tls', 'loopbackMode']);
const ALLOWED_LOOPBACK_MODES = new Set(['gateway-only', 'proxy', 'block']);

function validateStrictHttpProxyUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !/^https?:\/\//i.test(rawUrl.trim())) {
    throw new Error(`proxy.proxyUrl must be an explicit http:// or https:// URL (got ${JSON.stringify(rawUrl)}).`);
  }
  return normalizeProxyInput(rawUrl);
}

export function resolveUiLanguage(stateDir, fallbackLocale = '') {
  try {
    const langFile = path.join(stateDir, '.ui-lang');
    if (fs.existsSync(langFile)) {
      const saved = stripUtf8Bom(fs.readFileSync(langFile, 'utf8')).trim().toLowerCase();
      if (['en', 'ja', 'zh'].includes(saved)) return saved;
    }
  } catch {
    /* ignore */
  }
  const loc = (
    fallbackLocale ||
    process.env.LC_ALL ||
    process.env.LANG ||
    Intl.DateTimeFormat().resolvedOptions().locale ||
    ''
  ).toLowerCase();
  if (loc.startsWith('ja')) return 'ja';
  if (loc.startsWith('zh')) return 'zh';
  return 'en';
}

/**
 * Load and validate `./state/openclaw.json` aligned 1:1 with OpenClaw's `ProxyConfigSchema` (`strictObject`).
 */
export function loadLauncherConfig(configPath) {
  const rawText = stripUtf8Bom(fs.readFileSync(configPath, 'utf8'));
  const cfg = JSON.parse(rawText);
  if (!isPlainObject(cfg)) {
    throw new Error('openclaw.json root must be a JSON object.');
  }

  const rawPort = cfg?.gateway?.port;
  const port =
    rawPort === undefined ? 18789 : parseListenPort(rawPort, undefined);
  const token = typeof cfg?.gateway?.auth?.token === 'string' ? cfg.gateway.auth.token.trim() : '';
  if (!token) {
    throw new Error('Missing gateway.auth.token in openclaw.json.');
  }

  let proxyUrl = '';
  if (cfg.proxy !== undefined) {
    if (!isPlainObject(cfg.proxy)) {
      throw new Error('proxy section in openclaw.json must be an object.');
    }
    for (const k of Object.keys(cfg.proxy)) {
      if (!ALLOWED_PROXY_KEYS.has(k)) {
        throw new Error(`Unknown key "proxy.${k}" in openclaw.json (rejected by OpenClaw ProxyConfigSchema).`);
      }
    }
    if (cfg.proxy.enabled !== undefined && typeof cfg.proxy.enabled !== 'boolean') {
      throw new Error('proxy.enabled must be a boolean.');
    }
    if (cfg.proxy.loopbackMode !== undefined && !ALLOWED_LOOPBACK_MODES.has(cfg.proxy.loopbackMode)) {
      throw new Error(`Invalid proxy.loopbackMode "${cfg.proxy.loopbackMode}".`);
    }
    if (cfg.proxy.tls !== undefined) {
      if (!isPlainObject(cfg.proxy.tls)) {
        throw new Error('proxy.tls must be an object.');
      }
      for (const tk of Object.keys(cfg.proxy.tls)) {
        if (tk !== 'caFile') {
          throw new Error(`Unknown key "proxy.tls.${tk}" in openclaw.json.`);
        }
      }
      if (
        cfg.proxy.tls.caFile !== undefined &&
        (typeof cfg.proxy.tls.caFile !== 'string' || cfg.proxy.tls.caFile.length === 0)
      ) {
        throw new Error('proxy.tls.caFile must be a non-empty string.');
      }
    }
    if (cfg.proxy.proxyUrl !== undefined) {
      const validated = validateStrictHttpProxyUrl(cfg.proxy.proxyUrl);
      if (cfg.proxy.enabled !== false) {
        proxyUrl = validated;
      }
    }
  }

  return { port, token, proxyUrl, rawConfig: cfg };
}

export function buildLauncherEnv({
  baseEnv = process.env,
  proxyUrl = '',
  nodeBin = process.execPath,
  baseDir = BASE_DIR,
  stateDir = path.join(baseDir, 'state'),
  configPath = path.join(stateDir, 'openclaw.json'),
} = {}) {
  const sanitized = buildSanitizedProxyEnv(baseEnv, proxyUrl);
  const existingPath = sanitized.PATH || '';
  const prefixBins = [
    path.dirname(nodeBin),
    path.join(baseDir, 'app', 'node_modules', '.bin'),
  ].join(path.delimiter);

  return {
    ...sanitized,
    PATH: existingPath ? `${prefixBins}${path.delimiter}${existingPath}` : prefixBins,
    OPENCLAW_HOME: stateDir,
    OPENCLAW_STATE_DIR: stateDir,
    OPENCLAW_CONFIG_PATH: configPath,
  };
}

function runCliMain() {
  const portableNode = IS_WIN
    ? path.join(BASE_DIR, 'runtime', 'node', 'node.exe')
    : path.join(BASE_DIR, 'runtime', 'node', 'bin', 'node');
  const nodeBin = fs.existsSync(portableNode) ? portableNode : process.execPath;
  if (nodeBin === process.execPath) {
    assertSupportedNodeRuntime(process.version);
  }

  const openclawEntry = path.join(BASE_DIR, 'app', 'node_modules', 'openclaw', 'openclaw.mjs');
  const stateDir = path.join(BASE_DIR, 'state');
  const configPath = path.join(stateDir, 'openclaw.json');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });

  const lang = resolveUiLanguage(stateDir);
  const t = MESSAGES[lang] || MESSAGES.en;

  if (!fs.existsSync(openclawEntry) || !fs.existsSync(configPath)) {
    console.error(t.missingSetup);
    process.exit(1);
  }

  let loaded;
  try {
    loaded = loadLauncherConfig(configPath);
  } catch (err) {
    console.error(`${t.missingSetup}\nDetails: ${err.message || err}`);
    process.exit(1);
  }

  const env = buildLauncherEnv({
    baseEnv: process.env,
    proxyUrl: loaded.proxyUrl,
    nodeBin,
    baseDir: BASE_DIR,
    stateDir,
    configPath,
  });

  const runOpenClaw = args => {
    const res = spawnSync(nodeBin, [openclawEntry, ...args], {
      cwd: BASE_DIR,
      env,
      stdio: 'inherit',
      shell: false,
    });
    if (res.error) {
      console.error(res.error.message || res.error);
      return 1;
    }
    return res.status ?? 0;
  };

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
    console.log(`  * Base URL : http://127.0.0.1:${loaded.port}/v1`);
    console.log(`  * API Key  : ${loaded.token}  ${t.keyRedactNote}`);
    console.log(`  * Proxy    : ${formatProxyForDisplay(loaded.proxyUrl)}`);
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
    const shell = IS_WIN ? process.env.ComSpec || 'cmd.exe' : process.env.SHELL || '/bin/bash';
    const shellArgs = IS_WIN ? ['/k'] : [];
    const res = spawnSync(shell, shellArgs, { cwd: BASE_DIR, env, stdio: 'inherit', shell: false });
    process.exit(res.status ?? 0);
  } else {
    console.error(`Unknown launcher mode: ${mode}`);
    process.exit(1);
  }
}

if (isDirectModuleExecution(process.argv[1], __filename)) {
  try {
    runCliMain();
  } catch (err) {
    console.error('[Launcher Error]', err.message || err);
    process.exit(1);
  }
}
