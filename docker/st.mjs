#!/usr/bin/env node
// `st` — container-side helper for openclaw-st-ultra-pure.
//
//   st gateway          (default CMD) generate /state/openclaw.json and run the gateway
//   st login            Google AI Ultra sign-in (auto callback on the Docker host, or paste the redirect URL)
//   st status           show signed-in accounts / models
//   st info | st key    print SillyTavern connection info / API key
//   st check            test connectivity to Google through the configured proxy
//   st openclaw <args>  raw OpenClaw CLI passthrough (same env as the gateway)
//
// It reuses the portable kit's own buildOpenClawConfig() so the Docker build stays 1:1 with `setup.sh`,
// only patching what a container needs (bind=lan, container paths, proxy host aliasing).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildOpenClawConfig,
  buildSanitizedProxyEnv,
  formatProxyForDisplay,
  generateRandomApiToken,
  normalizeProxyInput,
  sanitizePluginUserConfig,
  stripUtf8Bom,
} from '../scripts/setup.mjs';

const BASE_DIR = process.env.ST_BASE_DIR || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const STATE_DIR = process.env.OPENCLAW_STATE_DIR || '/state';
const CONFIG_PATH = process.env.OPENCLAW_CONFIG_PATH || path.join(STATE_DIR, 'openclaw.json');
const OC_ENTRY = path.join(BASE_DIR, 'app', 'node_modules', 'openclaw', 'openclaw.mjs');

const GATEWAY_PORT = 18789; // fixed inside the container; remap on the host with ST_PORT
const HOST_PORT = Number(process.env.ST_PORT) || GATEWAY_PORT; // display only
const OAUTH_PORT = 8787; // OpenClaw's fixed Google loopback callback port
const OAUTH_RELAY_PORT = 8788; // container-NIC relay -> 127.0.0.1:8787 (published as host 127.0.0.1:8787)
const HOST_ALIAS = process.env.ST_HOST_ALIAS || 'host.docker.internal';
const PROXY_PROBE_PORTS = [7890, 7897, 10809, 10808, 2080, 20171, 20172, 6152];
const SERVICE = process.env.ST_SERVICE_NAME || 'openclaw-st';

const log = (...a) => console.log('[st]', ...a);
const warn = (...a) => console.warn('[st] ⚠', ...a);

// ---------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------
function readJson(file) {
  try {
    return JSON.parse(stripUtf8Bom(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

function envBool(name) {
  const v = (process.env[name] ?? '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return undefined;
}

function probe(host, port, timeoutMs = 400) {
  return new Promise(resolve => {
    const s = net.connect({ host, port });
    const done = ok => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

// "127.0.0.1:7890" inside a container points at the container itself — transparently re-target the host.
function aliasLoopbackProxy(url) {
  if (!url) return url;
  const u = new URL(url);
  if (['127.0.0.1', 'localhost', '[::1]', '::1', '0.0.0.0'].includes(u.hostname)) {
    u.hostname = HOST_ALIAS;
    const out = u.toString().replace(/\/$/, '');
    log(`ST_PROXY 指向 ${url}（容器内回环），已自动改为 ${out}`);
    return out;
  }
  return url;
}

async function resolveProxy() {
  const raw = (process.env.ST_PROXY ?? 'auto').trim();
  if (raw.toLowerCase() !== 'auto') {
    return aliasLoopbackProxy(normalizeProxyInput(raw));
  }
  const hits = await Promise.all(PROXY_PROBE_PORTS.map(p => probe(HOST_ALIAS, p)));
  const idx = hits.findIndex(Boolean);
  if (idx === -1) {
    log(`ST_PROXY=auto：宿主机 ${HOST_ALIAS} 上未探测到常见代理端口，使用直连。`);
    return '';
  }
  const url = `http://${HOST_ALIAS}:${PROXY_PROBE_PORTS[idx]}`;
  log(`ST_PROXY=auto：探测到宿主机代理 ${url}（必须是 HTTP/混合端口；不对请在 .env 里显式设置 ST_PROXY）`);
  return url;
}

function pluginConfigFromEnv(existing) {
  const cfg = sanitizePluginUserConfig(existing);
  const s = (k, env) => {
    if (process.env[env] !== undefined && process.env[env] !== '') cfg[k] = process.env[env];
  };
  const b = (k, env) => {
    const v = envBool(env);
    if (v !== undefined) cfg[k] = v;
  };
  b('interceptAllOpenAiRequests', 'ST_INTERCEPT_ALL');
  b('unfoldMultiTurnHistory', 'ST_UNFOLD_HISTORY');
  s('firstTurnPlaceholder', 'ST_FIRST_TURN_PLACEHOLDER');
  s('customSystemPrompt', 'ST_CUSTOM_SYSTEM_PROMPT');
  b('debugDumpLastPayload', 'ST_DEBUG_PAYLOAD');
  return cfg;
}

/** Generate (or refresh) /state/openclaw.json. Token + plugin options persist across restarts/upgrades. */
async function ensureConfig({ regenerate }) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const existing = readJson(CONFIG_PATH);

  if (existing && (!regenerate || envBool('ST_MANAGE_CONFIG') === false)) {
    return existing;
  }

  const token =
    (process.env.ST_API_KEY || '').trim() ||
    (typeof existing?.gateway?.auth?.token === 'string' && existing.gateway.auth.token.trim()) ||
    generateRandomApiToken();
  const proxyUrl = await resolveProxy();

  const cfg = buildOpenClawConfig({
    baseDir: BASE_DIR,
    port: GATEWAY_PORT,
    token,
    proxyUrl,
    existingPluginConfig: pluginConfigFromEnv(existing?.plugins?.entries?.['st-ultra-pure']?.config),
  });

  // Container networking: listen on the container NIC so published ports (and other containers) reach it.
  cfg.gateway.bind = 'lan';
  if (HOST_PORT !== GATEWAY_PORT) {
    // Control UI opened via a remapped host port needs that origin allowed explicitly.
    cfg.gateway.controlUi = {
      allowedOrigins: [HOST_PORT, GATEWAY_PORT].flatMap(p => [`http://127.0.0.1:${p}`, `http://localhost:${p}`]),
    };
  }

  const text = JSON.stringify(cfg, null, 2) + '\n';
  if (!existing || JSON.stringify(existing, null, 2) + '\n' !== text) {
    fs.writeFileSync(CONFIG_PATH, text, { encoding: 'utf8', mode: 0o600 });
  }
  try {
    fs.chmodSync(CONFIG_PATH, 0o600);
  } catch {
    /* ignore */
  }
  return cfg;
}

function proxyOf(cfg) {
  return cfg?.proxy?.enabled !== false && typeof cfg?.proxy?.proxyUrl === 'string' ? cfg.proxy.proxyUrl : '';
}

const DNS_FIX = path.join(BASE_DIR, 'docker', 'dns-fix.mjs');

function nodeOptions() {
  const base = (process.env.NODE_OPTIONS || '').trim();
  // Drop `::` / `0.0.0.0` DNS answers from routers that fake AAAA records (see dns-fix.mjs). ST_DNS_FIX=false disables.
  if (envBool('ST_DNS_FIX') === false || !fs.existsSync(DNS_FIX) || base.includes(DNS_FIX)) return base;
  return `${base} --import=${DNS_FIX}`.trim();
}

function childEnv(cfg) {
  return {
    ...buildSanitizedProxyEnv(process.env, proxyOf(cfg)),
    NODE_OPTIONS: nodeOptions(),
    OPENCLAW_HOME: STATE_DIR,
    OPENCLAW_STATE_DIR: STATE_DIR,
    OPENCLAW_CONFIG_PATH: CONFIG_PATH,
    OPENCLAW_DISABLE_BONJOUR: '1',
  };
}

/** Run OpenClaw as a child, forwarding termination signals so `docker stop` shuts down cleanly. */
function runOpenClaw(args, cfg, { onLine } = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [OC_ENTRY, ...args], {
      cwd: BASE_DIR,
      env: childEnv(cfg),
      stdio: [onLine ? 'pipe' : 'inherit', 'inherit', 'inherit'],
    });
    let rl;
    if (onLine) {
      // Intercept typed/pasted lines; anything not consumed by onLine is forwarded to OpenClaw unchanged.
      rl = readline.createInterface({ input: process.stdin, terminal: false });
      rl.on('line', async line => {
        if (!(await onLine(line))) child.stdin.write(line + '\n');
      });
      rl.on('close', () => child.stdin.end());
      child.stdin.on('error', () => {});
    }
    const forward = sig => () => child.kill(sig);
    const handlers = ['SIGTERM', 'SIGINT', 'SIGHUP'].map(sig => [sig, forward(sig)]);
    for (const [sig, h] of handlers) process.on(sig, h);
    child.on('exit', (code, signal) => {
      for (const [sig, h] of handlers) process.off(sig, h);
      rl?.close();
      process.stdin.pause();
      resolve(code ?? (signal ? 128 + (signal === 'SIGTERM' ? 15 : 2) : 1));
    });
    child.on('error', err => {
      console.error(err);
      resolve(1);
    });
  });
}

/** Lightweight reachability test against Google (through the configured proxy). */
async function checkGoogle(cfg, { quiet = false } = {}) {
  const code = `
    const ctl = AbortSignal.timeout(8000);
    fetch('https://generativelanguage.googleapis.com/', { signal: ctl, redirect: 'manual' })
      .then(r => { console.log('OK ' + r.status); })
      .catch(e => { console.log('FAIL ' + (e.cause?.code || e.name || e.message)); process.exitCode = 1; });`;
  const out = await new Promise(resolve => {
    // NODE_USE_ENV_PROXY makes Node's built-in fetch honor HTTPS_PROXY (Node >= 24.5); only for this probe.
    const c = spawn(process.execPath, ['-e', code], { env: { ...childEnv(cfg), NODE_USE_ENV_PROXY: '1' } });
    let buf = '';
    c.stdout.on('data', d => (buf += d));
    c.on('exit', () => resolve(buf.trim()));
    c.on('error', () => resolve('FAIL spawn'));
  });
  const ok = out.startsWith('OK');
  const via = formatProxyForDisplay(proxyOf(cfg));
  if (ok) {
    if (!quiet) log(`Google 连通性正常（经由：${via}）`);
  } else {
    warn(`无法连接 Google（经由：${via}，${out}）。国内网络请在 .env 设置 ST_PROXY，并在代理软件里开启「允许局域网连接」。`);
  }
  return ok;
}

function printInfo(cfg) {
  const token = cfg?.gateway?.auth?.token || '(missing)';
  const line = '='.repeat(76);
  console.log(`\n${line}
  SillyTavern 酒馆连接方式（API 类型 Chat Completion → 来源 Custom (OpenAI-compatible)）
${line}
  * 酒馆在宿主机上运行   Base URL: http://127.0.0.1:${HOST_PORT}/v1
  * 酒馆在同一 compose 中 Base URL: http://${SERVICE}:${GATEWAY_PORT}/v1
  * API Key  : ${token}   （请勿外泄，截图注意打码）
  * 代理      : ${formatProxyForDisplay(proxyOf(cfg))}
  * Google 登录: docker exec -it ${SERVICE} st login
  * Control UI: http://127.0.0.1:${HOST_PORT}/   （设置里粘贴上面的 API Key）
${line}\n`);
}

// ---------------------------------------------------------------------------------------------
// login: relay 0.0.0.0:8788 -> 127.0.0.1:8787 so a browser on the Docker host completes sign-in by itself
// ---------------------------------------------------------------------------------------------
function startOAuthRelay() {
  const server = net.createServer(client => {
    const upstream = net.connect({ host: '127.0.0.1', port: OAUTH_PORT });
    client.pipe(upstream).pipe(client);
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on('error', close);
    upstream.on('error', close);
  });
  server.on('error', err => warn(`登录回调中继未启动（${err.code}），请使用粘贴地址的方式完成登录。`));
  server.listen(OAUTH_RELAY_PORT, '0.0.0.0');
  return server;
}

/**
 * Pasted redirect handling: OpenClaw's gateway-routed sign-in doesn't read the terminal, so `st` watches
 * stdin for the `http://127.0.0.1:8787/oauth2callback?...code=...&state=...` address (or just its query)
 * and delivers it to the gateway's loopback callback itself — same effect as the browser reaching it.
 */
async function deliverPastedCallback(line) {
  let s = line.trim().replace(/^['"<]+|['">]+$/g, '');
  if (!/(?:^|[?&])code=/.test(s) || !/(?:^|[?&])state=/.test(s)) return false;
  const q = s.includes('?') ? s.slice(s.indexOf('?') + 1) : s;
  const url = `http://127.0.0.1:${OAUTH_PORT}/oauth2callback?${q.replace(/#.*$/, '')}`;
  log('已收到授权地址，正在提交给网关…');
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (res.ok) log('已提交，正在完成登录（稍等几秒）…');
    else warn(`回调返回 HTTP ${res.status}：授权地址可能已过期或已使用过，请重新运行 st login。`);
  } catch (err) {
    warn(`提交失败（${err.cause?.code || err.message}）：登录可能已超时，请重新运行 st login。`);
  }
  return true;
}

async function cmdLogin(extra) {
  const cfg = await ensureConfig({ regenerate: false });
  const line = '='.repeat(76);
  console.log(`${line}
  Google AI Ultra 登录（全部 15 个酒馆档位共享；建议只绑定一个自用账号）
${line}
  1. 打开下方打印的 Google 链接，登录订阅了 AI Ultra 的账号；
     授权页务必勾选 "Use your Google Account to access generative AI capabilities"。
  2. 浏览器与 Docker 在同一台电脑：授权后会自动完成，无需任何操作。
  3. 否则浏览器会跳到一个打不开的 http://127.0.0.1:8787/... 页面——
     把地址栏完整地址复制，粘贴回这里回车即可。
${line}\n`);
  const relay = startOAuthRelay();
  const code = await runOpenClaw(
    ['models', 'auth', 'login', '--provider', 'google', '--method', 'oauth', '--agent', 'main', ...extra],
    cfg,
    { onLine: deliverPastedCallback }
  );
  relay.close();
  console.log('');
  await runOpenClaw(['models', 'status', '--agent', 'main'], cfg);
  return code;
}

async function cmdGateway(extra) {
  if (!fs.existsSync(OC_ENTRY)) {
    console.error(`OpenClaw not found at ${OC_ENTRY}`);
    return 1;
  }
  const cfg = await ensureConfig({ regenerate: true });
  printInfo(cfg);
  checkGoogle(cfg); // non-blocking hint
  return runOpenClaw(['gateway', 'run', ...extra], cfg);
}

const HELP = `用法: st <命令>
  gateway            启动网关（容器默认命令）
  login              登录 Google AI Ultra（首次必做）
  status             查看已登录账号与模型状态
  info               显示酒馆连接地址与 API Key
  key                只输出 API Key
  check              测试到 Google 的网络连通性（经由代理）
  openclaw <参数...>  直接调用 OpenClaw CLI，例如: st openclaw doctor`;

async function main() {
  const [cmd = 'gateway', ...extra] = process.argv.slice(2);
  switch (cmd) {
    case 'gateway':
      return cmdGateway(extra);
    case 'login':
      return cmdLogin(extra);
    case 'status':
      return runOpenClaw(['models', 'status', '--agent', 'main', ...extra], await ensureConfig({ regenerate: false }));
    case 'info':
      printInfo(await ensureConfig({ regenerate: false }));
      return 0;
    case 'key':
      console.log((await ensureConfig({ regenerate: false }))?.gateway?.auth?.token || '');
      return 0;
    case 'check':
      return (await checkGoogle(await ensureConfig({ regenerate: false }))) ? 0 : 1;
    case 'openclaw':
    case 'cli':
      return runOpenClaw(extra, await ensureConfig({ regenerate: false }));
    case 'help':
    case '-h':
    case '--help':
      console.log(HELP);
      return 0;
    default:
      console.error(`未知命令: ${cmd}\n\n${HELP}`);
      return 1;
  }
}

main().then(
  code => process.exit(code),
  err => {
    console.error('[st] Error:', err?.message || err);
    process.exit(1);
  }
);
