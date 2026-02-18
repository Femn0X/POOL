// pool.ts
import fs from 'fs';
import path from 'path';

//
// ----------------------- Types -----------------------
//

export type Primitive = string | number | boolean | null;
export type ParsedValue = Primitive | ParsedValue[] | TypeDescriptor | Placeholder;

export interface Placeholder {
  __obj_placeholder: true;
}

export interface TypeDescriptor {
  [key: string]: { type: string };
}

export interface InstanceRecord {
  target: string;
  args: ParsedValue[];
}

export interface ParsedPoolFile {
  src: string;
  objs: Record<string, ParsedValue>;
  impls: Record<string, string>;
  instances: Record<string, InstanceRecord>;
}

//
// ----------------------- Utils -----------------------
//

export function readFile(filePath: string): string {
  return fs.readFileSync(filePath, 'utf8');
}

export function stripComments(src: string): string {
  return src
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
}

export function makePlaceholderForType(t: string): any {
  switch (t) {
    case 'str':
    case 'nestr':
    case 'utfstr':
      return '';
    case 'num':
      return 0;
    case 'bool':
      return false;
    case 'date':
      return null;
    case 'list':
      return [];
    case 'obj':
      return {};
    default:
      return null;
  }
}

export function buildDefaultFromTypeDescriptor(descriptor: ParsedValue): any {
  if (typeof descriptor === 'string') {
    const parts = descriptor.split('%').map((p) => p.trim());
    if (parts.length === 2) return makePlaceholderForType(parts[1]);
    return descriptor;
  }
  if (Array.isArray(descriptor)) return descriptor.map(buildDefaultFromTypeDescriptor);
  if (typeof descriptor === 'object' && descriptor !== null) {
    if ('__obj_placeholder' in descriptor) return {};
    const out: Record<string, any> = {};
    for (const k of Object.keys(descriptor)) {
      const t = (descriptor as TypeDescriptor)[k].type ?? 'nestr';
      out[k] = makePlaceholderForType(t);
    }
    return out;
  }
  return null;
}

//
// ----------------------- Parser -----------------------
//

export function extractObjBlock(src: string, objName: string): string | null {
  const re = new RegExp(`(?:obj\\s+)?${objName}\\s*:=`, 'm');
  const m = src.match(re);
  if (!m) return null;
  const start = src.indexOf(m[0]) + m[0].length;
  const after = src.slice(start);
  const split = after.split(/\n(?=(?:impl\b|\w+\s*=\s*impl\b|obj\b|\w+\s*:=)|$)/);
  return split[0].trim();
}

// Simple recursive parser for bracketed notation
export function parseBracketBlock(block: string): ParsedValue {
  const s = block;
  let i = 0;

  function skipSpaces() {
    while (i < s.length && /[\s,]/.test(s[i])) i++;
  }

  function parseToken(): ParsedValue {
    skipSpaces();
    if (s[i] === '"') {
      i++;
      const start = i;
      while (i < s.length && s[i] !== '"') i++;
      const str = s.slice(start, i);
      i++;
      return str;
    }
    let start = i;
    while (i < s.length && !/[,\]\[\{\}\n\r]/.test(s[i])) i++;
    const t = s.slice(start, i).trim();
    if (!t) return null;
    if (/^[-+]?[0-9]*\.?[0-9]+$/.test(t)) return Number(t);
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'obj') return { __obj_placeholder: true } as Placeholder;
    return t;
  }

  function parseArray(): ParsedValue[] {
    i++; // skip [
    const arr: ParsedValue[] = [];
    while (i < s.length) {
      skipSpaces();
      if (s[i] === ']') {
        i++;
        break;
      }
      const val = parseValue();
      if (val !== null && val !== undefined) arr.push(val);
      skipSpaces();
      if (s[i] === ',') i++;
    }
    return arr;
  }

  function parseObjectTypeInline(): ParsedValue {
    i++; // skip {
    let depth = 1;
    let j = i;
    while (j < s.length && depth > 0) {
      if (s[j] === '{') depth++;
      else if (s[j] === '}') depth--;
      j++;
    }
    const inner = s.slice(i, j - 1);
    if (inner.includes('%')) {
      const obj: TypeDescriptor = {};
      const parts = inner.split(',');
      for (const pieceRaw of parts) {
        const piece = pieceRaw.trim();
        const m = piece.match(/\s*"?([^"%]+)"?\s*%\s*([^,\}\s]+)/);
        if (m) obj[m[1].trim()] = { type: m[2].trim() };
      }
      i = j;
      return obj;
    }
    const values: ParsedValue[] = [];
    while (i < s.length) {
      skipSpaces();
      if (s[i] === '}') {
        i++;
        break;
      }
      const val = parseValue();
      if (val !== null && val !== undefined) values.push(val);
      skipSpaces();
      if (s[i] === ',') i++;
    }
    return values;
  }

  function parseValue(): ParsedValue {
    skipSpaces();
    if (s[i] === '[') return parseArray();
    if (s[i] === '{') return parseObjectTypeInline();
    return parseToken();
  }

  const results: ParsedValue[] = [];
  while (i < s.length) {
    skipSpaces();
    if (i >= s.length) break;
    const v = parseValue();
    if (v !== null && v !== undefined) results.push(v);
  }
  return results.length === 1 ? results[0] : results;
}

export function parsePoolFile(filePath: string): ParsedPoolFile {
  const raw = readFile(filePath);
  const src = stripComments(raw);

  const declRegex = /^(?:obj\s+)?(\w+)\s*:=/mg;
  const objs: Record<string, ParsedValue> = {};
  let m;
  while ((m = declRegex.exec(src)) !== null) {
    const name = m[1];
    const block = extractObjBlock(src, name);
    if (block) {
      try {
        objs[name] = parseBracketBlock(block);
      } catch {
        objs[name] = { error: 'parse_error', raw: block } as any;
      }
    }
  }

  const implRegex = /^impl\s+(\w+)\(\):/mg;
  const impls: Record<string, string> = {};
  while ((m = implRegex.exec(src)) !== null) {
    const name = m[1];
    const start = src.indexOf(m[0], m.index) + m[0].length;
    const after = src.slice(start);
    const split = after.split(/\n(?=(?:impl\s+|obj\s+|\w+\s*:=)|$)/);
    impls[name] = split[0].trim();
  }

  const instRegex = /(\w+)\s*=\s*impl\s*\(/g;
  const instances: Record<string, InstanceRecord> = {};
  while ((m = instRegex.exec(src)) !== null) {
    const instName = m[1];
    // find matching parentheses
    let idx = m.index + m[0].length - 1;
    let depth = 1;
    let j = idx + 1;
    while (j < src.length && depth > 0) {
      if (src[j] === '(') depth++;
      else if (src[j] === ')') depth--;
      j++;
    }
    const inner = src.slice(idx + 1, j - 1).trim();
    let splitPos = -1;
    let lvl = 0;
    for (let k = 0; k < inner.length; k++) {
      const ch = inner[k];
      if ('([{'.includes(ch)) lvl++;
      else if (')]}'.includes(ch)) lvl--;
      else if (ch === ',' && lvl === 0) {
        splitPos = k;
        break;
      }
    }
    if (splitPos === -1) continue;
    const target = inner.slice(0, splitPos).trim();
    const argsRaw = inner.slice(splitPos + 1).trim();
    const pieces: ParsedValue[] = [];
    let last = 0,
      lvl2 = 0;
    for (let p = 0; p < argsRaw.length; p++) {
      const ch = argsRaw[p];
      if ('([{'.includes(ch)) lvl2++;
      else if (')]}'.includes(ch)) lvl2--;
      else if (ch === ',' && lvl2 === 0) {
        pieces.push(parseBracketBlock(argsRaw.slice(last, p).trim()));
        last = p + 1;
      }
    }
    if (last < argsRaw.length) pieces.push(parseBracketBlock(argsRaw.slice(last).trim()));
    instances[instName] = { target, args: pieces };
  }

  return { src, objs, impls, instances };
}

//
// ----------------------- Runtime -----------------------
//

export class PoolRuntime {
  parsed: ParsedPoolFile;
  store: Record<string, any> = {};

  constructor(parsed: ParsedPoolFile) {
    this.parsed = parsed;
    for (const name of Object.keys(parsed.objs)) this.store[name] = buildDefaultFromTypeDescriptor(parsed.objs[name]);
  }

  getData(objName: string): any[] {
    const vals: any[] = [];
    const root = this.store[objName];
    function traverse(node: any) {
      if (!node) return;
      if (Array.isArray(node)) return node.forEach(traverse);
      if (typeof node === 'object') {
        if (Object.keys(node).length > 0) vals.push(node);
        for (const k of Object.keys(node)) traverse(node[k]);
      }
    }
    traverse(root);
    return vals;
  }
}

//
// ----------------------- CLI -----------------------
//

export function runCli(args: string[]) {
  const poolFile = path.resolve(args[0]);
  const cmd = args[1];
  const objName = args[2] || 'a';
  const parsed = parsePoolFile(poolFile);
  const runtime = new PoolRuntime(parsed);

  if (cmd === 'getData') {
    console.log(JSON.stringify(runtime.getData(objName), null, 2));
  } else {
    console.error('Unknown command', cmd);
  }
}

if (require.main === module) {
  runCli(process.argv.slice(2));
}
