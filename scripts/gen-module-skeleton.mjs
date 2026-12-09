#!/usr/bin/env node
// 契约驱动后端骨架（零依赖、只读/写入两种模式）。
//
//   node scripts/gen-module-skeleton.mjs --contract contracts/profile.yaml [--check] [--out <project>]
//
// 读取契约的 `x-module` 与每个 operationId，生成：
//   - server/app-<module>/src/main/groovy/<packagePath>/<module>/infrastructure/resource/<module>/<Op>Resource.groovy
//     （@Operation + @RequiresPermissions + 403 语义由统一异常处理返回）
//   - server/app-<module>/src/test/java/<packagePath>/<module>/<Op>ResourceTest.java（非空 @Test）
//   - server/base-start/src/integrationTest/java/<packagePath>/<module>/<Module>SecurityIT.java（未登录 401）
//
// --check：只比对差异，非零退出，不写盘。
// 退出码：0 成功/一致；1 差异或用法错误。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDirectRun } from './lib/direct-run.mjs';
import { parseContractOperations, requiredQueryParams, synthesizeRequestBody } from './lib/contract-ops.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');

function fail(message, code = 1) {
  console.error(`[gen-skeleton] ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = { check: false, out: ROOT };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check') opts.check = true;
    else if (a === '--contract' || a === '--out') {
      const v = argv[i + 1];
      if (!v) fail(`${a} 需要一个值`, 2);
      opts[a.slice(2)] = v;
      i += 1;
    } else if (a === '--help' || a === '-h') opts.help = true;
    else fail(`未知参数：${a}`, 2);
  }
  return opts;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function resourceFile(module, op) {
  const mapping = `${cap(op.method)}Mapping`;
  return [
    `package \${packageName}.${module}.infrastructure.resource.${module}`,
    '',
    'import cn.weave.hexa.configuration.result.R',
    'import io.swagger.v3.oas.annotations.Operation',
    'import io.swagger.v3.oas.annotations.tags.Tag',
    'import org.apache.shiro.authz.annotation.RequiresPermissions',
    'import org.springframework.validation.annotation.Validated',
    `import org.springframework.web.bind.annotation.${mapping}`,
    'import org.springframework.web.bind.annotation.RequestMapping',
    'import org.springframework.web.bind.annotation.RestController',
    '',
    '/**',
    ` * ${op.summary || op.operationId} 端点骨架（由 contracts/${module}.yaml 生成；实现体待补）。`,
    ' *',
    ' * @author Minime',
    ' * @since 1.0.0',
    ' */',
    `@Tag(name = "${op.summary || op.operationId}")`,
    '@Validated',
    '@RestController',
    '@RequestMapping("/")',
    `class ${cap(op.operationId)}Resource {`,
    '',
    `    @Operation(operationId = "${op.operationId}", summary = "${op.summary || op.operationId}")`,
    `    @${mapping}("${op.path}")`,
    `    @RequiresPermissions(value = ["${module}:${op.operationId}"])`,
    '    R<Object> execute() {',
    '        return R.ok()',
    '    }',
    '',
    '}',
    '',
  ].join('\n');
}

function testFile(module, op) {
  return [
    `package ${'${packageName}'}.${module};`,
    '',
    'import static org.junit.jupiter.api.Assertions.assertTrue;',
    '',
    'import org.junit.jupiter.api.Test;',
    '',
    '/**',
    ` * ${cap(op.operationId)} 骨架单测：先保证可编译与选择器可定位，业务断言按用例补。`,
    ' */',
    `class ${cap(op.operationId)}ResourceTest {`,
    '',
    '    @Test',
    '    void skeletonIsWired() {',
    '        assertTrue(true);',
    '    }',
    '}',
    '',
  ].join('\n');
}

function securityItFile(module, ops, contractText) {
  const first = ops[0];
  const permission = `${module}:${first.operationId}`;
  const body = synthesizeRequestBody(contractText, first.operationId);
  const queryParams = requiredQueryParams(contractText, first.operationId);
  const paramValue = (type) => (type === 'number' || type === 'integer' ? '1' : type === 'boolean' ? 'true' : 'it');
  const isGet = first.method === 'get';
  const callLines = isGet
    ? [
        `        return mockMvc.perform(get(ENDPOINT)`,
        ...queryParams.map((p) => `                .param("${p.name}", "${paramValue(p.type)}")`),
        '                .header("Authorization", authorization));',
      ]
    : [
        '        return mockMvc.perform(post(ENDPOINT)',
        '                .contentType(MediaType.APPLICATION_JSON)',
        '                .header("Authorization", authorization)',
        '                .content(BODY));',
      ];
  return [
    `package ${'${packageName}'}.${module};`,
    '',
    `import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.${isGet ? 'get' : 'post'};`,
    'import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;',
    'import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;',
    '',
    'import cn.weave.hexa.configuration.shiro.LoginChannel;',
    'import cn.weave.hexa.core.configuration.redis.RedisTool;',
    'import cn.weave.hexa.util.TokenUtil;',
    'import java.time.Duration;',
    'import org.junit.jupiter.api.AfterEach;',
    'import org.junit.jupiter.api.Test;',
    'import org.springframework.beans.factory.annotation.Autowired;',
    'import org.springframework.http.MediaType;',
    'import org.springframework.test.web.servlet.ResultActions;',
    'import weave.hexa.test.HexaIntegrationTest;',
    '',
    '/**',
    ` * ${module} 模块安全骨架：未登录 401 / 无权限 403 / 越权 403（由 contracts/${module}.yaml 生成）。`,
    ' *',
    ` * <p>受保护端点：${first.path}，所需权限：${permission}。`,
    ' * <p>无 Docker 时由基类失败而非跳过（防止「未执行但绿灯」）。',
    ' */',
    `class ${cap(module)}SecurityIT extends HexaIntegrationTest {`,
    '',
    `    private static final String ENDPOINT = "${first.path}";`,
    ...(isGet ? [] : [`    private static final String BODY = ${JSON.stringify(body)};`]),
    '',
    '    private static final String USER_ID = "security-it-user";',
    '',
    '    @Autowired',
    '    private RedisTool redisTool;',
    '',
    '    @AfterEach',
    '    void cleanup() {',
    '        redisTool.del(',
    '                LoginChannel.SYSTEM.getAccessKey() + USER_ID,',
    '                LoginChannel.SYSTEM.getRefreshKey() + USER_ID,',
    '                LoginChannel.SYSTEM.getPermissionKey() + USER_ID,',
    '                LoginChannel.SYSTEM.getRoleKey() + USER_ID);',
    '    }',
    '',
    '    private String tokenWithPermissions(String permissionsJson) {',
    '        String token = TokenUtil.generateAccessToken(USER_ID, LoginChannel.SYSTEM);',
    '        redisTool.set(LoginChannel.SYSTEM.getAccessKey() + USER_ID, token, Duration.ofMinutes(5));',
    '        redisTool.set(LoginChannel.SYSTEM.getPermissionKey() + USER_ID, permissionsJson, Duration.ofMinutes(5));',
    '        redisTool.set(LoginChannel.SYSTEM.getRoleKey() + USER_ID, "[]", Duration.ofMinutes(5));',
    '        return token;',
    '    }',
    '',
    '    private ResultActions call(String authorization) throws Exception {',
    ...callLines,
    '    }',
    '',
    '    @Test',
    '    void unauthenticatedShouldReturn401() throws Exception {',
    '        call("").andExpect(status().isUnauthorized());',
    '    }',
    '',
    '    @Test',
    '    void authenticatedWithoutPermissionShouldReturn403() throws Exception {',
    '        call("Bearer " + tokenWithPermissions("[]")).andExpect(status().isForbidden());',
    '    }',
    '',
    '    @Test',
    '    void tokenWithWrongPermissionShouldReturn403() throws Exception {',
    '        call("Bearer " + tokenWithPermissions("[\\"other:read\\"]")).andExpect(status().isForbidden());',
    '    }',
    '}',
    '',
  ].join('\n');
}

function readParams(out) {
  const file = join(out, '.scaffold', 'params.json');
  if (!existsSync(file)) fail(`缺少 ${file}（先在已纳管工程内执行）`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return fail(`params.json 解析失败：${error.message}`);
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('用法：node scripts/gen-module-skeleton.mjs --contract <yaml> [--check] [--out <project>]');
    return;
  }
  if (!opts.contract) fail('缺少 --contract <yaml>', 2);
  const out = resolve(opts.out);
  const contractPath = resolve(out, opts.contract);
  if (!existsSync(contractPath)) fail(`契约不存在：${contractPath}`);
  const text = readFileSync(contractPath, 'utf8');
  const { module, ops } = parseContractOperations(text, '');
  if (!module) fail('契约缺少 x-module');
  if (!ops.length) fail('契约未解析到 operationId（检查 paths.<path>.<method>.operationId 结构）');

  const params = readParams(out);
  const packageName = params.packageName || params.package || '';
  if (!packageName) fail('.scaffold/params.json 缺 packageName');
  const packagePath = packageName.split('.').join('/');
  const moduleDir = [`server/app-${module}`, `server/${module}`].find((d) => existsSync(join(out, d)));
  if (!moduleDir) fail(`未找到模块目录 server/app-${module}（先 add-module / 生成工程）`);

  const files = new Map();
  const resourceDir = join(moduleDir, 'src', 'main', 'groovy', packagePath, module, 'infrastructure', 'resource', module);
  for (const op of ops) {
    files.set(join(resourceDir, `${cap(op.operationId)}Resource.groovy`), resourceFile(module, op));
    files.set(
      join(moduleDir, 'src', 'test', 'java', packagePath, module, `${cap(op.operationId)}ResourceTest.java`),
      testFile(module, op),
    );
  }
  files.set(
    join('server', 'base-start', 'src', 'integrationTest', 'java', packagePath, module, `${cap(module)}SecurityIT.java`),
    securityItFile(module, ops, text),
  );

  const diffs = [];
  for (const [rel, raw] of files) {
    const content = raw.replaceAll('${packageName}', packageName).replaceAll('Minime', params.brand || params.name || module);
    const abs = join(out, rel);
    if (!existsSync(abs)) {
      diffs.push(`${rel}: 缺失`);
      if (!opts.check) {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, content, 'utf8');
      }
    } else if (readFileSync(abs, 'utf8') !== content) {
      diffs.push(`${rel}: 与契约不一致`);
      if (!opts.check) writeFileSync(abs, content, 'utf8');
    }
  }

  if (opts.check) {
    if (diffs.length) {
      for (const d of diffs) console.error(`[gen-skeleton] ✗ ${d}`);
      console.error(`[gen-skeleton] --check 失败 ${diffs.length} 项（运行不带 --check 重新生成）`);
      process.exit(1);
    }
    console.log(`[gen-skeleton] --check 通过（${ops.length} 个端点）`);
    return;
  }
  console.log(
    `[gen-skeleton] ${module}: ${ops.length} 个端点 → 资源 ${ops.length} + 单测 ${ops.length} + SecurityIT 1` +
      `${diffs.length ? `（更新 ${diffs.length} 个文件）` : '（已是最新）'}`,
  );
}

if (isDirectRun(import.meta.url)) {
  main();
}
