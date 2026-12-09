#!/usr/bin/env node
// 数据库方言残留门禁（单工程单方言，--db-type）。
//
// 用法（脚本位于工程 scripts/，工程根按脚本位置解析）：
//   node scripts/check-db-dialect.mjs [--root <工程根>] [--db-type mysql|dm]
// 退出码：0=通过；1=发现跨方言残留；2=用法/IO 错误
//
// 判定：
//   dm 工程不得出现 MySQL 专有物：jdbc:mysql / MYSQL_* 键 / flyway-mysql / mysql-connector / 反引号标识符 /
//     ENGINE= / AUTO_INCREMENT / ON DUPLICATE KEY / USING BTREE / INFORMATION_SCHEMA 判定块（归一化后不应存在）
//   mysql 工程不得出现达梦专有物：DmDriver / DM_* 键（DM_HOST 除外，避免误伤注释）/ db-dm / db-migration-dameng /
//     DmJdbcDriver18
// 说明：只看「运行期与构建期真正生效」的文件（迁移脚本 / application.yml / build.gradle / compose / .env 模板）；
// 注释与文档不参与判定，避免误报。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const ROOT = resolve(arg('--root') || join(SCRIPT_DIR, '..'));
let dbType = arg('--db-type');
if (!dbType) {
  try {
    const params = JSON.parse(readFileSync(join(ROOT, '.scaffold', 'params.json'), 'utf8'));
    dbType = params.dbType === 'dm' ? 'dm' : 'mysql';
  } catch {
    dbType = 'mysql';
  }
}
if (!['mysql', 'dm'].includes(dbType)) {
  console.error(`[check-db-dialect] 未知 --db-type：${dbType}`);
  process.exit(2);
}

const SCAN_EXT = new Set(['.sql', '.yml', '.yaml', '.gradle', '.properties', '.example']);
const SCAN_NAMES = new Set(['.env.example', 'Dockerfile', 'Dockerfile.legacy']);
const SKIP_DIRS = new Set(['node_modules', 'build', 'dist', 'target', '.gradle', '.git', '.scaffold', 'out', '.trae']);

function collect(abs, rel, out) {
  for (const ent of readdirSync(abs, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) collect(join(abs, ent.name), rel ? `${rel}/${ent.name}` : ent.name, out);
      continue;
    }
    const ext = extname(ent.name);
    if (SCAN_EXT.has(ext) || SCAN_NAMES.has(ent.name) || /\.env(\..+)?$/.test(ent.name)) {
      out.push({ abs: join(abs, ent.name), rel: rel ? `${rel}/${ent.name}` : ent.name });
    }
  }
}

const RULES_MYSQL = [
  { re: /jdbc:mysql/i, msg: 'MySQL JDBC URL' },
  { re: /org\.flywaydb:flyway-mysql/, msg: 'flyway-mysql 依赖' },
  { re: /mysql-connector-java|mysql:mysql-connector-java/, msg: 'MySQL 驱动依赖' },
  { re: /ENGINE\s*=\s*InnoDB/i, msg: 'MySQL 表选项 ENGINE=' },
  { re: /AUTO_INCREMENT/i, msg: 'MySQL 自增语法' },
  { re: /ON DUPLICATE KEY/i, msg: 'MySQL 幂等写入语法' },
  { re: /USING BTREE/i, msg: 'MySQL 索引语法' },
  { re: /^\s*`[A-Za-z_][A-Za-z0-9_]*`/m, msg: '反引号标识符' },
  { re: /information_schema\.COLUMNS/i, msg: 'MySQL information_schema 判定块' },
  { re: /^MYSQL_(URL|PORT|DATABASE|USERNAME|PASSWORD|ROOT_PASSWORD)\s*=/m, msg: 'MYSQL_* 环境变量键' },
];

const RULES_DM = [
  { re: /dm\.jdbc\.driver\.DmDriver/i, msg: 'DM 驱动类' },
  { re: /com\.dameng:DmJdbcDriver18/, msg: 'DM 驱动依赖' },
  { re: /db-migration-dameng-flyway/, msg: 'DM Flyway 扩展依赖' },
  { re: /jdbc:dm:/i, msg: 'DM JDBC URL' },
  { re: /^DM_(PORT|DATABASE|USERNAME|PASSWORD)\s*=/m, msg: 'DM_* 环境变量键' },
  { re: /resources\/db-dm\//, msg: 'db-dm 模板目录残留' },
];

const rules = dbType === 'dm' ? RULES_MYSQL : RULES_DM;
const files = [];
collect(ROOT, '', files);

const hits = [];
for (const f of files) {
  let text;
  try {
    text = readFileSync(f.abs, 'utf8');
  } catch {
    continue;
  }
  // 注释行不参与判定（文档/说明允许提到对方方言）
  const lines = text.split(/\r?\n/);
  for (const rule of rules) {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\s*(#|--|\/\/)/.test(line)) continue;
      if (rule.re.test(line)) {
        hits.push(`${f.rel}:${i + 1}  ${rule.msg}  →  ${line.trim().slice(0, 120)}`);
        break;
      }
    }
  }
}

if (hits.length) {
  console.error(`[check-db-dialect] ${dbType} 工程发现 ${hits.length} 处跨方言残留：`);
  for (const h of hits) console.error(`  - ${h}`);
  process.exit(1);
}
console.log(`[check-db-dialect] OK（${dbType} 工程，扫描 ${files.length} 个文件）`);
