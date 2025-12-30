const {parsePoolFile, PoolRuntime} = require('./src/js/index.js');
const p = parsePoolFile('./src/pool/main.pool');
const rt = new PoolRuntime(p);
const root = rt.store.Person;
function isPlaceholder(obj){ if(!obj || typeof obj !== 'object') return false; const ks = Object.keys(obj); if(ks.length === 0) return true; return ks.every(k => { const v = obj[k]; if(v === '' || v === 0 || v === false || v === null) return true; if(Array.isArray(v) && v.length === 0) return true; if(typeof v === 'object') return Object.keys(v).length === 0; return false; }); }
function hasConcreteRecord(node){ if(!node) return false; if(Array.isArray(node)){ for(const el of node) if(hasConcreteRecord(el)) return true; return false; } if(node && typeof node === 'object'){ const keys = Object.keys(node); const allPrimitive = keys.length > 0 && keys.every(k => ['string','number','boolean'].includes(typeof node[k]) || node[k] === null || Array.isArray(node[k])); if(allPrimitive) return !isPlaceholder(node); for(const k of keys) if(hasConcreteRecord(node[k])) return true; } return false; }
console.log('root:', JSON.stringify(root, null, 2));
console.log('hasConcreteRecord:', hasConcreteRecord(root));
console.log('isPlaceholder Persons[0]:', isPlaceholder(root.Persons[0]));
console.log('isPlaceholder PersonalData[0]:', isPlaceholder(root.PersonalData[0]));
