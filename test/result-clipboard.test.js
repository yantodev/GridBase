const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../public/workbench-core');
const Clip=require('../public/result-clipboard');
function harness({audit=async()=>{},write=async()=>{},clock=()=>0}={}){
  const handlers={},nodes=Array.from({length:4},(_,i)=>({dataset:{row:String(Math.floor(i/2)),col:String(i%2)},attributes:{},setAttribute(k,v){this.attributes[k]=v;},focus(){this.focused=true;},closest(){return this;}}));const root={querySelectorAll:()=>nodes,contains:n=>nodes.includes(n),addEventListener(name,fn){handlers[name]=fn;}};
  const buttons=Object.fromEntries(['selection','row','headers','allFiltered','prepared'].map(k=>[k,{hidden:false,disabled:false,addEventListener(){}}]));
  let context={tabId:'a',requestId:'11111111-1111-4111-8111-111111111111',revision:1,columns:['id','note'],rows:[{row:{id:'9007199254740993',note:null},index:0},{row:{id:'2',note:'a\tb\n"q"'},index:1}]};
  const writes=[],audits=[],messages=[];
  const clip=Clip.mount({root,buttons,getContext:()=>context,isCurrent:s=>s.tabId===context.tabId&&s.revision===context.revision,exportRequested:async(...a)=>{audits.push(a);await audit(...a);},setToast:m=>messages.push(m),clipboard:{writeText:text=>{writes.push(text);return write(text);}},now:clock});
  clip.bind(context);return {clip,buttons,writes,audits,messages,nodes,handlers,change:()=>{context={...context,revision:2};},replace:next=>{context=next;clip.bind(context);}};
}
test('TSV preserves exact single cells and quotes multidimensional boundaries without changing numeric or formula text',()=>{
  assert.equal(C.toTsv(['x'],[{x:'a\tb\n"q"'}],{singleCell:true}),'a\tb\n"q"');
  assert.equal(C.toTsv(['id','note'],[{id:'9007199254740993',note:null},{id:'=1+1',note:'a\tb\n"q"'}],{headers:true}),'id\tnote\r\n9007199254740993\tNULL\r\n=1+1\t"a\tb\n""q"""');
  assert.equal(C.toTsv(['x'],[{x:''},{x:null},{x:'NULL'}]),'\r\nNULL\r\nNULL');
});
test('copy audits immutable query and row count before clipboard and failures fail closed',async()=>{
  let release;const a=harness({audit:()=>new Promise(r=>release=r)});const pending=a.clip.copy('selection');assert.equal(a.writes.length,0);release();await pending;
  assert.deepEqual(a.audits,[[ '11111111-1111-4111-8111-111111111111','tsv',1 ]]);assert.deepEqual(a.writes,['9007199254740993']);
  const b=harness({audit:async()=>{throw new Error('audit unavailable');}});await b.clip.copy('row');assert.equal(b.writes.length,0);assert.match(b.messages.at(-1),/audit unavailable/);
});
test('changed view during audit discards snapshot and never copies new selection using old audit',async()=>{
  let release;const a=harness({audit:()=>new Promise(r=>release=r)});const pending=a.clip.copy('row');a.change();release();await pending;assert.equal(a.writes.length,0);
});
test('activation denial prepares only audited snapshot and a fresh gesture writes synchronously without another audit',async()=>{
  let fail=true;const a=harness({write:async()=>{if(fail)throw new Error('NotAllowedError');}});await a.clip.copy('row');assert.equal(a.buttons.prepared.hidden,false);fail=false;
  const pending=a.clip.copy('prepared');assert.equal(a.writes.length,2,'write invoked synchronously');await pending;assert.equal(a.audits.length,1);assert.equal(a.buttons.prepared.hidden,true);
});
test('prepared copies expire and reset invalidates snapshot',async()=>{
  let time=0;const a=harness({clock:()=>time,write:async()=>{throw new Error('denied');}});await a.clip.copy('row');time=60001;await a.clip.copy('prepared');assert.equal(a.writes.length,1);assert.match(a.messages.at(-1),/expired/i);
  time=0;await a.clip.copy('row');a.clip.reset();await a.clip.copy('prepared');assert.equal(a.writes.length,2);
});
test('grid Shift arrows select a rectangle and headers use its columns',async()=>{
  const a=harness();const event=(target,key,extra={})=>({target,key,preventDefault(){},...extra});
  a.handlers.keydown(event(a.nodes[0],'ArrowRight',{shiftKey:true}));a.handlers.keydown(event(a.nodes[1],'ArrowDown',{shiftKey:true}));
  assert.equal(a.nodes.filter(n=>n.attributes['aria-selected']==='true').length,4);assert.equal(a.nodes[3].tabIndex,0);await a.clip.copy('headers');assert.match(a.writes[0],/^id\tnote\r\n9007199254740993\tNULL/);
  a.handlers.click(event(a.nodes[3],undefined));await a.clip.copy('selection');assert.equal(a.writes.at(-1),'a\tb\n"q"');
  a.handlers.keydown(event(a.nodes[3],'a',{ctrlKey:true}));await a.clip.copy('selection');assert.equal(a.audits.at(-1)[2],2);
});
test('oversize snapshot rejected before audit or clipboard',async()=>{
  const a=harness();const rows=[{row:{x:'x'.repeat(8*1024*1024+1)},index:0}];a.replace({tabId:'a',revision:1,requestId:'query',columns:['x'],rows,allRows:rows});await a.clip.copy('selection');assert.equal(a.audits.length,0);assert.equal(a.writes.length,0);assert.match(a.messages.at(-1),/8 MiB/);
});
