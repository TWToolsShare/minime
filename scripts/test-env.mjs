#!/usr/bin/env node
// 集成测试环境一键起停（零依赖，跨平台）。用 Docker 起本地 MySQL 8 + Redis 7，供集成测试连接。
// 集成测试以「端口可达」门控：本脚本把依赖起起来后，`./gradlew integrationTest` 即会运行；无 Docker 则测试整体跳过。
//
//   node scripts/test-env.mjs up       # 启动并等待就绪（默认 3306/6379，可用 MYSQL_PORT/REDIS_PORT 覆盖）
//   node scripts/test-env.mjs down     # 停止并删除
//   node scripts/test-env.mjs status   # 查看
//
// 环境变量：MYSQL_PORT / REDIS_PORT（宿主端口）；MYSQL_DATABASE 固定为工程库名。
import { spawnSync } from 'node:child_process';

const MYSQL_NAME = 'weave-test-mysql';
const REDIS_NAME = 'weave-test-redis';
const MYSQL_PORT = process.env.MYSQL_PORT || '3306';
const REDIS_PORT = process.env.REDIS_PORT || '6379';
const DB_NAME = 'minime';

function docker(args, opts = {}) {
  return spawnSync('docker', args, { encoding: 'utf8', ...opts });
}

function dockerMissing() {
  const r = docker(['--version']);
  return r.error || r.status !== 0;
}

function running(name) {
  const r = docker(['ps', '--filter', `name=^/${name}$`, '--format', '{{.Names}}']);
  return String(r.stdout || '').trim() === name;
}

function exists(name) {
  const r = docker(['ps', '-a', '--filter', `name=^/${name}$`, '--format', '{{.Names}}']);
  return String(r.stdout || '').trim() === name;
}

function ensure(name, runArgs) {
  if (running(name)) {
    console.log(`[test-env] ${name} 已在运行`);
    return true;
  }
  if (exists(name)) {
    console.log(`[test-env] 复用已存在容器 ${name}（start）`);
    const r = docker(['start', name]);
    return r.status === 0;
  }
  console.log(`[test-env] 启动 ${name} …`);
  const r = docker(['run', '-d', '--name', name, ...runArgs]);
  if (r.status !== 0) {
    console.error(`[test-env] 启动失败：${(r.stderr || r.stdout || '').trim()}`);
    return false;
  }
  return true;
}

const sleep = (sec) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, sec * 1000);

function wait(label, probe, tries = 90) {
  for (let i = 0; i < tries; i += 1) {
    if (probe()) {
      console.log(`[test-env] ${label} 就绪（${i + 1}s）`);
      return true;
    }
    sleep(1);
  }
  console.warn(`[test-env] ${label} 等待超时`);
  return false;
}

function up() {
  if (dockerMissing()) {
    console.warn('[test-env] 未检测到 Docker；集成测试将整体跳过（skipped）。');
    return;
  }
  const okMysql = ensure(MYSQL_NAME, [
    '-e', 'MYSQL_ALLOW_EMPTY_PASSWORD=yes',
    '-e', `MYSQL_DATABASE=${DB_NAME}`,
    '-p', `${MYSQL_PORT}:3306`, 'mysql:8.0',
  ]);
  const okRedis = ensure(REDIS_NAME, ['-p', `${REDIS_PORT}:6379`, 'redis:7-alpine']);
  if (okMysql) wait('MySQL', () => docker(['exec', MYSQL_NAME, 'mysqladmin', 'ping', '-uroot', '--silent']).status === 0);
  if (okRedis) wait('Redis', () => /PONG/.test(String(docker(['exec', REDIS_NAME, 'redis-cli', 'ping']).stdout || '')));
  console.log(`[test-env] 就绪：MySQL 127.0.0.1:${MYSQL_PORT}（库 ${DB_NAME}）/ Redis 127.0.0.1:${REDIS_PORT}`);
  console.log('[test-env] 现在可运行：cd server && ./gradlew integrationTest');
}

function down() {
  if (dockerMissing()) {
    console.warn('[test-env] 未检测到 Docker。');
    return;
  }
  for (const n of [MYSQL_NAME, REDIS_NAME]) {
    docker(['rm', '-f', n]);
  }
  console.log('[test-env] 已停止并删除测试容器');
}

function status() {
  if (dockerMissing()) {
    console.warn('[test-env] 未检测到 Docker。');
    return;
  }
  const r = docker(['ps', '-a', '--filter', `name=^/${MYSQL_NAME}$`, '--filter', `name=^/${REDIS_NAME}$`, '--format', '{{.Names}}\t{{.Status}}\t{{.Ports}}']);
  console.log(String(r.stdout || '').trim() || '(无测试容器)');
}

const cmd = process.argv[2];
if (cmd === 'up') up();
else if (cmd === 'down') down();
else if (cmd === 'status') status();
else {
  console.error('用法：node scripts/test-env.mjs <up|down|status>');
  process.exit(2);
}
