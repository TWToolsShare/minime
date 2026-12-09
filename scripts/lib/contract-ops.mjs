/**
 * 契约端点提取（零依赖、行级）：只认 `x-module` 与 `paths.<path>.<method>.operationId/summary`。
 *
 * 单一实现：生成工程内 `gen-module-skeleton.mjs` 与生成器 `add-module` 共用，
 * 避免两处各写一份解析规则导致契约到骨架/前端的映射漂移。
 */

/** @param {string} text YAML 文本 @param {string} fallbackModule 无 x-module 时的回退名 */
export function parseContractOperations(text, fallbackModule) {
  const module = /^x-module:\s*([A-Za-z0-9_-]+)/m.exec(text)?.[1] ?? fallbackModule;
  const lines = text.split(/\r?\n/);
  const ops = [];
  let currentPath = null;
  let currentMethod = null;
  let current = null;
  const flush = () => {
    if (current?.operationId) ops.push(current);
    current = null;
  };
  for (const line of lines) {
    const pathMatch = /^ {2}(\/[^:]+):\s*$/.exec(line);
    if (pathMatch) {
      flush();
      currentPath = pathMatch[1];
      currentMethod = null;
      continue;
    }
    const methodMatch = /^ {4}(get|post|put|delete|patch):\s*$/i.exec(line);
    if (methodMatch && currentPath) {
      flush();
      currentMethod = methodMatch[1].toLowerCase();
      continue;
    }
    if (!currentPath || !currentMethod) continue;
    const opMatch = /^ {6}operationId:\s*([A-Za-z0-9_-]+)/.exec(line);
    if (opMatch) {
      flush();
      current = { path: currentPath, method: currentMethod, operationId: opMatch[1], summary: '' };
      continue;
    }
    const summaryMatch = /^ {6}summary:\s*(.+)$/.exec(line);
    if (summaryMatch && current) current.summary = summaryMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  flush();
  return { module, ops };
}

function indentOf(line) {
  return line.match(/^\s*/)[0].length;
}

/** 取某 operationId 的 YAML 块（到下一个 path / method 为止）。 */
function operationBlock(text, operationId) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^\\s*operationId:\\s*${operationId}\\s*$`).test(line));
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && (/^ {2}\//.test(line) || /^ {4}(get|post|put|delete|patch):/i.test(line)));
  return lines.slice(start, end < 0 ? lines.length : end);
}

/** 取 components.schemas.<name> 的 schema 块（到下一个同级 schema 名为止）。 */
function componentSchemaBlock(text, name) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^ {4}${name}:\\s*$`).test(line));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    // 下一个同级 schema（缩进 4）或顶层段（缩进 0）即结束；schema 子字段缩进 ≥6。
    if (/^ {0,4}[A-Za-z0-9_.-]+:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end);
}

/** 归一缩进后提取 required 字段与各字段类型。 */
function schemaShape(lines) {
  const nonEmpty = lines.filter((line) => line.trim());
  if (!nonEmpty.length) return { required: [], typeOf: new Map() };
  const base = Math.min(...nonEmpty.map(indentOf));
  const norm = lines.map((line) => (line.trim() ? line.slice(base) : ''));
  const required = [];
  for (const line of norm) {
    const m = /^required:\s*\[([^\]]*)\]/.exec(line);
    if (m) {
      required.push(...m[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean));
      break;
    }
  }
  const typeOf = new Map();
  const propStart = norm.findIndex((line) => /^properties:\s*$/.test(line));
  if (propStart >= 0) {
    for (let i = propStart + 1; i < norm.length; i += 1) {
      const head = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(norm[i]);
      if (!head) {
        if (/^\S/.test(norm[i])) break;
        continue;
      }
      let type = 'object';
      for (let j = i + 1; j < norm.length; j += 1) {
        if (/^ {2}\S/.test(norm[j])) break;
        const t = /^ {4}type:\s*(\w+)/.exec(norm[j]);
        if (t) {
          type = t[1];
          break;
        }
        if (/^ {4}\$ref:/.test(norm[j])) break;
      }
      typeOf.set(head[1], type);
    }
  }
  return { required, typeOf };
}

/** 取某 operation 的 required query 参数名（GET 端点避免 400 掩盖 401/403）。 */
export function requiredQueryParams(text, operationId) {
  const block = operationBlock(text, operationId);
  if (!block) return [];
  const start = block.findIndex((line) => /^\s*parameters:\s*$/.test(line));
  if (start < 0) return [];
  const end = block.findIndex((line, i) => i > start && /^\s*responses:\s*$/.test(line));
  const items = [];
  for (const line of block.slice(start, end < 0 ? block.length : end)) {
    const m = /^\s*-\s*name:\s*([A-Za-z0-9_.-]+)/.exec(line);
    if (m) {
      items.push({ name: m[1], required: false, type: '' });
      continue;
    }
    const item = items[items.length - 1];
    if (!item) continue;
    if (/^\s*required:\s*true\s*$/.test(line)) item.required = true;
    const inlineType = /schema:\s*\{[^}]*type:\s*(\w+)/.exec(line);
    const blockType = /^\s*type:\s*(\w+)/.exec(line);
    if (inlineType) item.type = inlineType[1];
    else if (blockType) item.type = blockType[1];
  }
  return items.filter((item) => item.required);
}

/**
 * 由契约合成最小合法请求体（仅 required 字段，按类型给占位值）。
 * 用于生成的 SecurityIT 避免 400 先于 401/403 判定。
 */
export function synthesizeRequestBody(text, operationId) {
  const block = operationBlock(text, operationId);
  if (!block) return '{}';
  // 只看 requestBody 段：responses 里的 $ref 是响应模型，不能拿来合成请求体。
  const reqIndex = block.findIndex((line) => /^\s*requestBody:\s*$/.test(line));
  const reqEnd = reqIndex < 0 ? block.length : block.findIndex((line, i) => i > reqIndex && /^\s*responses:\s*$/.test(line));
  const request = reqIndex < 0 ? [] : block.slice(reqIndex, reqEnd < 0 ? block.length : reqEnd);
  const ref = /\$ref:\s*['"]?#\/components\/schemas\/([A-Za-z0-9_.-]+)/.exec(request.join('\n'));
  let schemaLines = ref ? componentSchemaBlock(text, ref[1]) : null;
  if (!schemaLines) {
    const si = request.findIndex((line) => /^(\s*)schema:\s*$/.test(line));
    if (si >= 0) {
      const indent = indentOf(request[si]);
      let end = request.length;
      for (let i = si + 1; i < request.length; i += 1) {
        if (request[i].trim() && indentOf(request[i]) <= indent) {
          end = i;
          break;
        }
      }
      schemaLines = request.slice(si + 1, end);
    }
  }
  if (!schemaLines) return '{}';
  const { required, typeOf } = schemaShape(schemaLines);
  const defaults = { string: 'it', integer: 1, number: 1, boolean: true, array: [], object: {} };
  const body = {};
  for (const field of required) body[field] = defaults[typeOf.get(field)] ?? 'it';
  return JSON.stringify(body);
}
