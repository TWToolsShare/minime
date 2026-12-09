#!/usr/bin/env node
/**
 * 配置样例同步检查（C5/E14）：application.yml 里的 `${KEY}` 占位符必须在 `server/.env.example` 登记。
 *
 * 规则（相对当前工作目录）：
 *   - 扫描 `server/*\/src/main/resources/application.yml` 的 `${KEY:default}` / `${KEY}`；
 *   - 扫描 `server/.env.example` 的 `KEY=...`；
 *   - 未登记的键 → 失败（新增配置键必须进样例）；
 *   - 样例里多出的键 → 仅告警（历史残留不影响启动）。
 */
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const SERVER_DIR = join(ROOT, 'server');
const ENV_EXAMPLE = join(SERVER_DIR, '.env.example');

function yamlFiles(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yamlFiles(full, out);
    else if (name === 'application.yml' && full.includes(`${join('src', 'main', 'resources')}`)) out.push(full);
  }
  return out;
}

if (!existsSync(ENV_EXAMPLE)) {
  console.error('[check-env] 缺少 server/.env.example（无法校验配置样例）');
  process.exit(1);
}

const declared = new Set(
  readFileSync(ENV_EXAMPLE, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => line.split('=')[0].trim())
    .filter(Boolean),
);

const used = new Set();
for (const file of yamlFiles(SERVER_DIR)) {
  const text = readFileSync(file, 'utf8')
    // 注释掉的配置块不作为"使用中"的键（例如可选 AI provider 样例）
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join('\n');
  for (const hit of text.matchAll(/\$\{([A-Z][A-Z0-9_]*)(?::[^}]*)?\}/g)) used.add(hit[1]);
}

/* 部署端口单一事实源：compose / README 暴露的端口默认值必须与 .env.example 一致。
 * 口径：`deploy/runtime/.env.example` 是宿主侧端口的唯一定义处；compose 与 README 只引用
 * `${KEY:-default}`。默认值写错会让「改一处端口」失效（下游 k12-study 反馈 §1.5）。 */
const DEPLOY_DIR = join(ROOT, 'deploy', 'runtime');
const COMPOSE_FILE = join(DEPLOY_DIR, 'docker-compose.yaml');
const DEPLOY_ENV = join(DEPLOY_DIR, '.env.example');
const DEPLOY_README = join(DEPLOY_DIR, 'README.md');

function declaredDefaults(file) {
  const out = new Map();
  if (!existsSync(file)) return out;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Z][A-Z0-9_]*_PORT)=(\d+)\s*$/.exec(line);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

function referencedDefaults(file) {
  const out = new Map();
  if (!existsSync(file)) return out;
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/\$\{([A-Z][A-Z0-9_]*_PORT)(?::-(\d+))?\}/g)) {
    if (m[2] === undefined) continue;
    if (!out.has(m[1])) out.set(m[1], new Set());
    out.get(m[1]).add(m[2]);
  }
  return out;
}

if (existsSync(COMPOSE_FILE)) {
  const envDefaults = declaredDefaults(DEPLOY_ENV);
  const problems = [];
  for (const [key, defaults] of referencedDefaults(COMPOSE_FILE)) {
    if (!envDefaults.has(key)) {
      problems.push(`${key} 未在 deploy/runtime/.env.example 声明`);
      continue;
    }
    for (const value of defaults) {
      if (envDefaults.get(key) !== value) {
        problems.push(`${key} 默认值不一致：compose=${value} / .env.example=${envDefaults.get(key)}`);
      }
    }
  }
  for (const [key, defaults] of referencedDefaults(DEPLOY_README)) {
    if (!envDefaults.has(key)) continue; // README 可能示意未来端口，缺声明只由 compose 判定
    for (const value of defaults) {
      if (envDefaults.get(key) !== value) {
        problems.push(`${key} 默认值不一致：README=${value} / .env.example=${envDefaults.get(key)}`);
      }
    }
  }
  if (problems.length) {
    console.error(`[check-env] 失败：部署端口默认值不单一（${problems.length} 项）：`);
    for (const p of problems) console.error(` - ${p}`);
    process.exit(1);
  }
  console.log(`[check-env] 端口默认值与 deploy/runtime/.env.example 一致（${envDefaults.size} 项）`);
}

const missing = [...used].filter((key) => !declared.has(key)).sort();
const unused = [...declared].filter((key) => !used.has(key) && !key.startsWith('YOUR_')).sort();

if (unused.length) console.warn(`[check-env] 告警：样例中未使用的键 ${unused.length} 个：${unused.join(', ')}`);
if (missing.length) {
  console.error(`[check-env] 失败：application.yml 使用了 ${missing.length} 个未在 .env.example 登记的键：`);
  for (const key of missing) console.error(` - ${key}`);
  process.exit(1);
}
console.log(`[check-env] OK（${used.size} 个占位符均已登记）`);
