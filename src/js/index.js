const fs = require('fs');
const path = require('path');

// Simple interpreter for a tiny subset of the .pool format.
// It focuses on parsing `obj NAME:= ...` structures and exposing
// two builtin behaviors: getData() and setData(data).

function readFile(filePath){
  return fs.readFileSync(filePath, 'utf8');
}

function stripComments(src){
  // remove lines starting with # (comments) but keep those inside strings naive approach
  return src.split('\n').filter(l => !l.trim().startsWith('#')).join('\n');
}

// Convert .pool structural block into a simple token stream and parse nested brackets
function extractObjBlock(src, objName){
  // match either `obj NAME :=` or `NAME :=` style declarations
  // stop when encountering another top-level decl, impl, or an assignment-style impl like Name=impl(
  const re = new RegExp('(?:obj\\s+)?' + objName + '\\s*:=', 'm');
  const m = src.match(re);
  if(!m) return null;
  const start = src.indexOf(m[0]) + m[0].length;
  const after = src.slice(start);
  // stop at next top-level declaration (impl, obj, NAME :=) or an assignment-style impl (e.g. Name=impl(...)) or EOF
  const split = after.split(/\n(?=(?:impl\b|\w+\s*=\s*impl\b|obj\b|\w+\s*:=)|$)/);
  const block = split[0];
  return block.trim();
}

// Parse bracketed notation into nested JS arrays/objects and type descriptors
function parseBracketBlock(block){
  // We'll implement a small recursive-descent parser for tokens: [ ] { } strings and identifiers
  const s = block;
  let i = 0;

  function skipSpaces(){
    while(i < s.length && /[\s,]/.test(s[i])) i++;
  }

  function parseValue(){
    skipSpaces();
    if(s[i] === '['){
      return parseArray();
    }
    if(s[i] === '{'){
      return parseObjectTypeInline();
    }
    // parse token like DataBase%nestr or Persons%list or identifiers
    const token = parseToken();
    return token;
  }

  function parseToken(){
    skipSpaces();
    if(s[i] === '"'){
      // quoted string
      i++; let start = i; while(i < s.length && s[i] !== '"') i++; const str = s.slice(start, i); i++; return str;
    }
    let start = i;
    while(i < s.length && !/[,\]\[\{\}\n\r]/.test(s[i])) i++;
    let t = s.slice(start, i).trim();
    if(t === '') return null;
    // numeric?
    if(/^[-+]?[0-9]*\.?[0-9]+$/.test(t)) return Number(t);
    // boolean
    if(t === 'true') return true;
    if(t === 'false') return false;
    // special token 'obj' -> placeholder
    if(t === 'obj') return { __obj_placeholder: true };
    return t;
  }

  function parseArray(){
    // expects current char '['
    i++; // skip [
    const arr = [];
    while(i < s.length){
      skipSpaces();
      if(s[i] === ']'){ i++; break; }
      const val = parseValue();
      if(val !== null && val !== undefined) arr.push(val);
      skipSpaces();
      if(s[i] === ',') { i++; continue; }
    }
    return arr;
  }

    function parseObjectTypeInline(){
      // parse { ... } which may be either a type descriptor {"name"%str,...}
      // or a value-list literal {"luca",17,...}
      i++; // skip {
      // look ahead to the matching '}' and decide if this is a type-descriptor (contains '%')
      let depth = 1;
      let j = i;
      while(j < s.length && depth > 0){
        if(s[j] === '{') depth++;
        else if(s[j] === '}') depth--;
        j++;
      }
      const inner = s.slice(i, j-1);
      // if inner contains '%' we'll parse as a type-descriptor
      if(inner.includes('%')){
        const obj = {};
        // parse pieces like "name"%str
        const parts = inner.split(',');
        for(const pieceRaw of parts){
          const piece = pieceRaw.trim();
          const m = piece.match(/\s*"?([^"%]+)"?\s*%\s*([^,\}\s]+)/);
          if(m){
            const key = m[1].trim();
            const type = m[2].trim();
            obj[key] = { type };
          }
        }
        i = j; // advance past '}'
        return obj;
      }

      // otherwise parse as a value-list using the existing parseValue loop until matching '}'
      const values = [];
      while(i < s.length){
        skipSpaces();
        if(s[i] === '}'){ i++; break; }
        const val = parseValue();
        if(val !== null && val !== undefined) values.push(val);
        skipSpaces();
        if(s[i] === ',') { i++; continue; }
      }
      return values;
    }

  // top-level may contain several items, return array if so
  const results = [];
  while(i < s.length){
    skipSpaces();
    if(i >= s.length) break;
    const v = parseValue();
    if(v !== null && v !== undefined) results.push(v);
  }
  // if single top-level return it, else return array
  return results.length === 1 ? results[0] : results;
}

function buildDefaultFromTypeDescriptor(descriptor){
  // descriptor can be {key:{type}}, or a token like Persons%list or DataBase%nestr
  if(typeof descriptor === 'string'){
    // tokens like Persons%list or "name"%str
    const parts = descriptor.split('%').map(p => p.trim());
    if(parts.length === 2){
      const [name, type] = parts;
      return makePlaceholderForType(type);
    }
    return descriptor;
  }
  if(Array.isArray(descriptor)){
    // list; produce list with one placeholder element based on inner type if exists
    if(descriptor.length === 0) return [];
    return descriptor.map(item => buildDefaultFromTypeDescriptor(item));
  }
  if(typeof descriptor === 'object'){
    const out = {};
    for(const k of Object.keys(descriptor)){
      const t = descriptor[k].type || 'nestr';
      out[k] = makePlaceholderForType(t);
    }
    return out;
  }
  return null;
}

function makePlaceholderForType(t){
  switch(t){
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

function parsePoolFile(filePath){
  const raw = readFile(filePath);
  const src = stripComments(raw);

  // find all top-level declarations (either `obj Name :=` or `Name :=`)
  const declRegex = /^(?:obj\s+)?(\w+)\s*:=/mg;
  const objs = {};
  let m;
  while((m = declRegex.exec(src)) !== null){
    const name = m[1];
    const block = extractObjBlock(src, name);
    if(block){
      try{
        const parsed = parseBracketBlock(block);
        objs[name] = parsed;
      }catch(e){
        objs[name] = { error: 'parse_error', raw: block };
      }
    }
  }

  // extract impl blocks
  const implRegex = /^impl\s+(\w+)\(\):/mg;
  const impls = {};
  while((m = implRegex.exec(src)) !== null){
    const name = m[1];
    const start = src.indexOf(m[0], m.index) + m[0].length;
    const after = src.slice(start);
    // stop at next top-level declaration
    const split = after.split(/\n(?=(?:impl\s+|obj\s+|\w+\s*:=)|$)/);
    const block = split[0];
    impls[name] = block.trim();
  }

  // detect instance-style impls like `Luca=impl(Person,([...],{...}))`
  const instances = {};
  const instRegex = /(\w+)\s*=\s*impl\s*\(/g;
  while((m = instRegex.exec(src)) !== null){
    const instName = m[1];
    // find matching closing parenthesis for this impl call
    let idx = m.index + m[0].length - 1; // position at '('
    let depth = 1;
    let j = idx + 1;
    while(j < src.length && depth > 0){
      if(src[j] === '(') depth++;
      else if(src[j] === ')') depth--;
      j++;
    }
    const inner = src.slice(idx+1, j-1).trim();
    // split top-level comma between target and data args
    let k = 0; let d = 0; let splitPos = -1;
    while(k < inner.length){
      const ch = inner[k];
      if(ch === '(' || ch === '[' || ch === '{') d++;
      else if(ch === ')' || ch === ']' || ch === '}') d--;
      else if(ch === ',' && d === 0){ splitPos = k; break; }
      k++;
    }
    if(splitPos === -1) continue;
    const target = inner.slice(0, splitPos).trim();
    let argsRaw = inner.slice(splitPos+1).trim();
    // remove surrounding parentheses from args if present
    if(argsRaw.startsWith('(') && argsRaw.endsWith(')')){
      argsRaw = argsRaw.slice(1, -1).trim();
    }
    // split argsRaw at top-level comma into pieces
    const pieces = [];
    let p = 0; let lvl = 0; let last = 0;
    while(p < argsRaw.length){
      const ch = argsRaw[p];
      if(ch === '(' || ch === '[' || ch === '{') lvl++;
      else if(ch === ')' || ch === ']' || ch === '}') lvl--;
      else if(ch === ',' && lvl === 0){ pieces.push(argsRaw.slice(last, p).trim()); last = p+1; }
      p++;
    }
    if(last < argsRaw.length) pieces.push(argsRaw.slice(last).trim());
    // parse each piece with parseBracketBlock or as token
    const parsedPieces = pieces.map(piece => {
      try{ return parseBracketBlock(piece); }catch(e){ return piece; }
    });
    instances[instName] = { target, args: parsedPieces };
  }

  return {
    src,
    objs,
    impls,
    instances,
  };
}

// Runtime model: hold parsed objects and a concrete data store for each obj name
class PoolRuntime{
  constructor(parsed){
    this.parsed = parsed; // result of parsePoolFile
    this.store = {};
    // instantiate default values for each top-level obj
    for(const name of Object.keys(parsed.objs)){
      const descriptor = parsed.objs[name];
      // create a named object mapping field names to concrete values
      this.store[name] = this._createTopLevelObject(descriptor);
    }
    // apply impl initializers if any
    if(parsed.impls){
      this._applyImpls(parsed.impls);
    }
    // apply instance-style impls (Name=impl(...)) if any
    if(parsed.instances){
      this._applyInstances(parsed.instances);
    }
  }

  _createConcrete(descriptor){
    if(typeof descriptor === 'string'){
      // token -> placeholder
      return buildDefaultFromTypeDescriptor(descriptor);
    }
    if(Array.isArray(descriptor)){
      // create array and for each inner element, create a template element
      const arr = [];
      // If the array contains an inline object (like {"name"%str,...}), create a single element as example
      for(const item of descriptor){
        if(typeof item === 'object' && !Array.isArray(item)){
          // produce a single element
          arr.push(buildDefaultFromTypeDescriptor(item));
        } else if(Array.isArray(item)){
          // nested list, recurse
          arr.push(this._createConcrete(item));
        } else if(typeof item === 'string'){
          // token like Persons%list => placeholder list
          const parts = item.split('%');
          if(parts[1] && parts[1].trim() === 'list'){
            arr.push([]);
          } else {
            arr.push(buildDefaultFromTypeDescriptor(item));
          }
        }
      }
      return arr;
    }
    if(typeof descriptor === 'object'){
      return buildDefaultFromTypeDescriptor(descriptor);
    }
    return null;
  }

  _createTopLevelObject(descriptor){
    // Turn the parsed top-level descriptor into an object with named properties
    if(typeof descriptor === 'object' && !Array.isArray(descriptor)){
      return buildDefaultFromTypeDescriptor(descriptor);
    }
    if(!Array.isArray(descriptor)) return {};
    const out = {};
    let lastListName = null;
    for(let i=0;i<descriptor.length;i++){
      const item = descriptor[i];
      if(typeof item === 'string'){
        const parts = item.split('%').map(s=>s.trim());
        if(parts.length === 2){
          const [name, type] = parts;
          if(type === 'list'){
            out[name] = [];
            lastListName = name;
          } else {
            out[name] = makePlaceholderForType(type);
            lastListName = null;
          }
        }
      } else if(Array.isArray(item)){
        // array wrapper used by parser, it may contain strings like 'Persons%list' or a schema object
        for(const sub of item){
          if(typeof sub === 'string'){
            const parts = sub.split('%').map(s=>s.trim());
            if(parts.length === 2){
              const [name, type] = parts;
              if(type === 'list'){
                out[name] = [];
                lastListName = name;
              } else {
                out[name] = makePlaceholderForType(type);
                lastListName = null;
              }
            }
          }
          if(typeof sub === 'object' && !Array.isArray(sub)){
            const keys = Object.keys(sub);
            const isSchema = keys.length > 0 && keys.every(k => typeof sub[k] === 'object' && sub[k] && 'type' in sub[k]);
            if(isSchema && lastListName){
              out[lastListName] = [ buildDefaultFromTypeDescriptor(sub) ];
            }
          }
        }
      } else if(typeof item === 'object'){
        // inline schema or nested arrays at top-level
        const keys = Object.keys(item);
        const isSchema = keys.length > 0 && keys.every(k => typeof item[k] === 'object' && item[k] && 'type' in item[k]);
        if(isSchema && lastListName){
          // create a single example element for the list
          out[lastListName] = [ buildDefaultFromTypeDescriptor(item) ];
        }
      }
    }
    return out;
  }

  getData(objName){
    // Best-effort: traverse store[objName] and collect lit-values for any inline object entries.
    const vals = [];
    function isPlaceholder(obj){
      if(!obj || typeof obj !== 'object') return false;
      const ks = Object.keys(obj);
      if(ks.length === 0) return true;
      return ks.every(k => {
        const v = obj[k];
        if(v === '' || v === 0 || v === false || v === null) return true;
        if(Array.isArray(v) && v.length === 0) return true;
        if(typeof v === 'object'){
          // nested object placeholder (e.g., bankDetails)
          return Object.keys(v).length === 0;
        }
        return false;
      });
    }

    function traverse(node){
      if(!node) return;
      if(Array.isArray(node)){
        for(const el of node){
          traverse(el);
        }
        return;
      }
      if(node && typeof node === 'object'){
        // if object appears to be a record with primitive fields, add its shallow copy
        const keys = Object.keys(node);
        const hasSomePrimitive = keys.length > 0 && keys.some(k => ['string','number','boolean'].includes(typeof node[k]) || node[k] === null || (Array.isArray(node[k]) && node[k].length>0));
        if(hasSomePrimitive){
          if(!isPlaceholder(node)) vals.push(node);
          return;
        }
        // else traverse fields
        for(const k of keys) traverse(node[k]);
      }
    }
    // traverse primary object if present, but only if it contains concrete (non-placeholder) records
    const root = this.store[objName];
    function hasConcreteRecord(node){
      if(!node) return false;
      if(Array.isArray(node)){
        for(const el of node) if(hasConcreteRecord(el)) return true;
        return false;
      }
      if(node && typeof node === 'object'){
        const keys = Object.keys(node);
        const hasSomePrimitive = keys.length > 0 && keys.some(k => ['string','number','boolean'].includes(typeof node[k]) || node[k] === null || (Array.isArray(node[k]) && node[k].length>0));
        if(hasSomePrimitive) return !isPlaceholder(node);
        for(const k of keys) if(hasConcreteRecord(node[k])) return true;
      }
      return false;
    }

    if(hasConcreteRecord(root)) traverse(root);

    // also include instances that target this object (e.g., Luca=impl(Person,...))
    if(this.parsed && this.parsed.instances){
      for(const instName of Object.keys(this.parsed.instances)){
        const inst = this.parsed.instances[instName];
        if(inst && inst.target === objName){
          const instanceObj = this.store[instName];
          traverse(instanceObj);
        }
      }
    }

    // Also look for nested list fields named `objName` inside any top-level object/instance
    for(const topKey of Object.keys(this.store)){
      const topObj = this.store[topKey];
      if(topObj && typeof topObj === 'object' && (topObj[objName] !== undefined)){
        traverse(topObj[objName]);
      }
    }

    // deduplicate by JSON representation
    const unique = [];
    const seen = new Set();
    for(const v of vals){
      try{
        const k = JSON.stringify(v);
        if(!seen.has(k)){ seen.add(k); unique.push(v); }
      }catch(e){
        unique.push(v);
      }
    }

    return unique;
  }

  _applyImpls(impls){
    // impls: { name: 'lines...' }
    for(const name of Object.keys(impls)){
      const body = impls[name];
      const lines = body.split('\n').map(l=>l.trim()).filter(Boolean);
      for(const line of lines){
        // simple assignment of form Name.Field = <expr>
        const assignRe = new RegExp('^' + name + '\\.(\\w+)\\s*=\\s*(.+)$');
        const m = line.match(assignRe);
        if(!m) continue;
        const field = m[1];
        const rhs = m[2].trim();
        // parse RHS using the existing parser if it's bracketed
        let parsedRhs = null;
        try{
          parsedRhs = parseBracketBlock(rhs);
        }catch(e){
          parsedRhs = null;
        }
        // ensure object exists
        if(!(name in this.store)) this.store[name] = {};

        // If parsedRhs is an array of records (possibly inner arrays), map to objects using schema if available
        if(Array.isArray(parsedRhs)){
            // find schema descriptor for this specific field within the parsed descriptor
            const schema = this._findInlineSchemaForField(this.parsed.objs[name], field);
            const keys = schema ? Object.keys(schema) : null;
            const types = schema ? Object.values(schema).map(x=>x.type) : null;
          const outArr = [];
          for(const item of parsedRhs){
            if(Array.isArray(item)){
              // map values -> object according to keys
              if(keys){
                const rec = {};
                let vi = 0;
                for(let ki=0; ki<keys.length; ki++){
                  const k = keys[ki];
                  const expected = types[ki];
                  if(expected === 'date'){
                    // assemble next 3 numeric tokens as date if available
                    if(vi+2 < item.length && typeof item[vi] === 'number' && typeof item[vi+1] === 'number' && typeof item[vi+2] === 'number'){
                      const d = Number(item[vi]);
                      const mo = Number(item[vi+1]);
                      const y = Number(item[vi+2]);
                      rec[k] = new Date(Date.UTC(y, mo-1, d)).toISOString().slice(0,10);
                      vi += 3;
                      continue;
                    }
                  }
                  const raw = item[vi];
                  rec[k] = this._evalCell(raw, rec, expected);
                  vi += 1;
                }
                outArr.push(rec);
              } else {
                // no schema: push array as-is (evaluated)
                outArr.push(item.map(v=>this._evalCell(v, {}, null)));
              }
            } else if(typeof item === 'object' && item && !(item.__obj_placeholder)){
              outArr.push(item);
            } else {
              outArr.push(this._evalCell(item, {}, null));
            }
          }
          this.store[name][field] = outArr;
        } else if(typeof parsedRhs === 'object' && parsedRhs !== null){
          // direct object or descriptor; assign directly
          this.store[name][field] = parsedRhs;
        } else {
          // fallback: raw RHS token
          this.store[name][field] = rhs;
        }
      }
    }

    // moved helpers to class methods
  }

  _applyInstances(instances){
    if(!instances) return;
    for(const instName of Object.keys(instances)){
      const rec = instances[instName];
      const target = rec.target;
      const args = rec.args || [];
      // create a base object from target descriptor
      const base = this._createTopLevelObject(this.parsed.objs[target]);
      // shallow deep clone
      const instObj = JSON.parse(JSON.stringify(base));

      // find top-level list fields in target descriptor in order
      const desc = this.parsed.objs[target];
      // collect list field names appearing anywhere in the top-level descriptor, in order
      const listFields = [];
      const seenLists = new Set();
      function collectLists(node){
        if(!node) return;
        if(Array.isArray(node)){
          for(const it of node){
            if(typeof it === 'string'){
              const parts = it.split('%').map(s=>s.trim());
              if(parts.length === 2 && parts[1] === 'list' && !seenLists.has(parts[0])){
                listFields.push(parts[0]); seenLists.add(parts[0]);
              }
            } else if(Array.isArray(it)){
              for(const sub of it){
                if(typeof sub === 'string'){
                  const parts = sub.split('%').map(s=>s.trim());
                  if(parts.length === 2 && parts[1] === 'list' && !seenLists.has(parts[0])){
                    listFields.push(parts[0]); seenLists.add(parts[0]);
                  }
                }
              }
            }
            // recurse a bit deeper (safety)
            collectLists(it);
          }
        }
      }
      collectLists(desc);

      // assign arguments to listFields sequentially
      let ai = 0;
      for(const field of listFields){
        if(ai >= args.length) break;
        const arg = args[ai];
        if(Array.isArray(arg)){
          const schema = this._findInlineSchemaForField(this.parsed.objs[target], field);
          const keys = schema ? Object.keys(schema) : null;
          const types = schema ? Object.values(schema).map(x=>x.type) : null;
          const outArr = [];
          for(const item of arg){
            if(Array.isArray(item)){
              if(keys){
                const recObj = {};
                let vi = 0;
                for(let ki=0; ki<keys.length; ki++){
                  const k = keys[ki];
                  const expected = types[ki];
                  if(expected === 'date'){
                    if(vi+2 < item.length && typeof item[vi] === 'number' && typeof item[vi+1] === 'number' && typeof item[vi+2] === 'number'){
                      const d = Number(item[vi]);
                      const mo = Number(item[vi+1]);
                      const y = Number(item[vi+2]);
                      recObj[k] = new Date(Date.UTC(y, mo-1, d)).toISOString().slice(0,10);
                      vi += 3;
                      continue;
                    }
                  }
                  const raw = item[vi];
                  recObj[k] = this._evalCell(raw, recObj, expected);
                  vi += 1;
                }
                outArr.push(recObj);
              } else {
                outArr.push(item.map(v=>this._evalCell(v, {}, null)));
              }
            } else if(typeof item === 'object' && item && !(item.__obj_placeholder)){
              outArr.push(item);
            } else {
              outArr.push(this._evalCell(item, {}, null));
            }
          }
          instObj[field] = outArr;
        } else if(typeof arg === 'object'){
          instObj[field] = arg;
        }
        ai++;
      }

      this.store[instName] = instObj;
    }
  }

  _findInlineSchemaForField(node, fieldName){
    if(!node) return null;
    if(Array.isArray(node)){
      for(let i=0;i<node.length;i++){
        const it = node[i];
        // if this element is an array that contains a token like 'Persons%list', handle that
        if(Array.isArray(it)){
          for(const sub of it){
            if(typeof sub === 'string'){
              const parts = sub.split('%').map(s=>s.trim());
              if(parts.length === 2){
                const [name, type] = parts;
                if(name === fieldName){
                  const next = node[i+1];
                  if(next){
                    if(typeof next === 'object' && !Array.isArray(next)) return next;
                    if(Array.isArray(next)){
                      for(const cand of next){
                        if(typeof cand === 'object' && !Array.isArray(cand)) return cand;
                      }
                    }
                  }
                }
              }
            }
          }
        }
        if(typeof it === 'string'){
          const parts = it.split('%').map(s=>s.trim());
          if(parts.length === 2){
            const [name, type] = parts;
            if(name === fieldName && i+1 < node.length){
              const next = node[i+1];
              if(typeof next === 'object' && !Array.isArray(next)){
                // next is schema descriptor
                return next;
              }
              if(Array.isArray(next)){
                for(const cand of next){
                  if(typeof cand === 'object' && !Array.isArray(cand)) return cand;
                }
              }
            }
          }
        }
        // recurse into nested arrays/objects
        const found = this._findInlineSchemaForField(it, fieldName);
        if(found) return found;
      }
    }
    if(typeof node === 'object' && node !== null && !Array.isArray(node)){
      for(const k of Object.keys(node)){
        const found = this._findInlineSchemaForField(node[k], fieldName);
        if(found) return found;
      }
    }
    return null;
  }

  _evalCell(token, selfObj, expectedType){
    if(typeof token === 'string'){
      const m = token.match(/^calc\(\s*self\.(\w+)\s*\)$/);
      if(m){
        const ref = m[1];
        const val = selfObj[ref];
        return (typeof val === 'number' ? (val >= 18) : false);
      }
      if(expectedType === 'utfstr'){
        try{ return Buffer.from(token, 'utf8').toString('base64'); }catch(e){ return token; }
      }
      return token;
    }
    if(typeof token === 'number' || typeof token === 'boolean') return token;
    if(token && typeof token === 'object'){
      if(token.__obj_placeholder) return {};
      return token;
    }
    return token;
  }
}

// CLI helpers
function runCli(args){
  const poolFile = path.resolve(args[0]);
  const cmd = args[1];
  const objName = args[2] || 'a';

  const parsed = parsePoolFile(poolFile);
  const runtime = new PoolRuntime(parsed);

  if(cmd === 'getData'){
    const res = runtime.getData(objName);
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  console.error('unknown command', cmd);
}

module.exports = {
  parsePoolFile,
  PoolRuntime,
  runCli,
};

if(require.main === module){
  // CLI mode: node index.js <pool-file> <command> <...>
  const argv = process.argv.slice(2);
  runCli(argv);
}
