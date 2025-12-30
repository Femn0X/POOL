# .pool Interpreter (JS)

This small interpreter parses a subset of the `.pool` format (object definitions) and provides two builtin behaviors: `getData(objName)` and `setData(objName, dataArray)`.

Files added:

- `src/js/index.js` — parser + runtime + CLI

Basic usage (from repository root):

1. Run `getData` on the provided `main.pool` that lives in `src/pool`:

```bash
node src/js/index.js src/pool/main.pool getData a
```

2. To set data from a JSON array into the interpreted object structure:

```bash
node src/js/index.js src/pool/main.pool setData a data.json
```

Notes

- This interpreter implements a best-effort parser for `obj` declarations and builds a runtime store with placeholder values inferred from the small type system used in `.pool` (`str`, `num`, `bool`, `list`, `obj`, `date`, etc.).
- It does not fully execute arbitrary `.pool` function bodies; instead, it provides convenient `getData`/`setData` behaviors that mirror the sample `getData()` and `setData(dataIn)` semantics in `src/pool/main.pool`.

If you want more features (full language evaluation, more operators, functions, loops, or a REPL), tell me which features to prioritize and I'll extend the interpreter.

## POOL:Pythonic obj. oriented lang

POOL is simular to formats like JSON/TOML but can be run like a programing language

### POOl syntax

POOL uses pythonic syntax eg:

```text
function name(args):
<indent>functionbody
```

:= defines onjectes  with unset values
[e,..] inf list.
{"age"%num} %num sets the type of the value for type savety
nestr:non enlocsed string
num:number eg 12.23
utfstr uft-8 encoded string
date:date type eg dd.mm.yyyy
obj: object type esg variable a

see main.pool for an example
