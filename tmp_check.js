const {parsePoolFile} = require('./src/js/index.js');
const p = parsePoolFile('./src/pool/main.pool');
const desc = p.objs.Person;
const listFields = [];
const seenLists = new Set();
function collectLists(node){
  if(!node) return;
  if(Array.isArray(node)){
    for(const it of node){
      if(typeof it === 'string'){
        const parts = it.split('%').map(s=>s.trim());
        if(parts.length === 2 && parts[1] === 'list' && !seenLists.has(parts[0])){ listFields.push(parts[0]); seenLists.add(parts[0]); }
      } else if(Array.isArray(it)){
        for(const sub of it){
          if(typeof sub === 'string'){
            const parts = sub.split('%').map(s=>s.trim());
            if(parts.length === 2 && parts[1] === 'list' && !seenLists.has(parts[0])){ listFields.push(parts[0]); seenLists.add(parts[0]); }
          }
        }
      }
      collectLists(it);
    }
  }
}
collectLists(desc);
console.log('listFields:', listFields);
console.log('args Luca:', require('util').inspect(p.instances.Luca.args, {depth:5}));
