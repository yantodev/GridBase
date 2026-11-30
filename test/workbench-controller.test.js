// Controller integration in a small DOM simulation. This is not a rendered-browser test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const C = require('../public/workbench-core');
function setup({configured=true,offline=false,storage=new Map(),connections,groups=[],memberships=[],accountId='1001',auditAdmin=false,confirm=()=>true}={}) {
  let sources=(connections || (configured ? [{id:'default',name:'Spark Thrift / Hive',type:'hive'}] : [])).map(item=>({connected:true,generation:'11111111-1111-4111-8111-111111111111',...item}));
  const settings=new Map(sources.map(item=>[item.id,{...item,host:'fixture',port:item.type==='mysql'?'3306':'5432',database:'app',username:'fixture',password:'saved-secret',jdbcUrl:item.type==='hive'?'jdbc:hive2://fixture/app;token=saved-token':`jdbc:${item.type}://fixture/app`}]));
  let organization={groups:groups.map(g=>({...g})),memberships:memberships.map(m=>({...m}))},groupResponse=null;
  let document;
  class Element {
    constructor(tag='div') {
      this.tagName=tag;this.children=[];this.listeners={};this.attributes={};this.dataset={};this.style={setProperty(){}};
      this.className='';this.value='';this.textContent='';this.hidden=false;this.disabled=false;this.scrollTop=0;this.scrollLeft=0;this.selectionStart=0;this.selectionEnd=0;
      this.classList={add:(name)=>this.classList.toggle(name,true),remove:(name)=>this.classList.toggle(name,false),toggle:(name,on)=>{const set=new Set(this.className.split(' ').filter(Boolean));on??=!set.has(name);if(on)set.add(name);else set.delete(name);this.className=[...set].join(' ');return on;}};
    }
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(...nodes){this.children=[...nodes];}
    contains(node){return this===node||this.children.some(n=>n.contains(node));}
    setAttribute(key,value){this.attributes[key]=String(value);if(key==='id')this.id=value;}
    getAttribute(key){return this.attributes[key];}
    addEventListener(key,fn){(this.listeners[key]??=[]).push(fn);}
    removeEventListener(key,fn){this.listeners[key]=(this.listeners[key]||[]).filter(x=>x!==fn);}
    async emit(key,event={}){for(const fn of this.listeners[key]||[])await fn({target:this,preventDefault(){},...event});}
    click(){if(!this.disabled)return this.emit('click');}
    focus(){document.activeElement=this;}
    select(){this.setSelectionRange(0,this.value.length);this.focus();}
    setSelectionRange(start,end,direction='none'){this.selectionStart=start;this.selectionEnd=end;this.selectionDirection=direction;}
    setRangeText(text,start,end){this.value=this.value.slice(0,start)+text+this.value.slice(end);this.setSelectionRange(start+text.length,start+text.length);}
    dispatchEvent(event){for(const fn of this.listeners[event.type]||[])fn(event);}
    querySelectorAll(selector){
      const all=this.children.flatMap(n=>[n,...n.querySelectorAll('*')]);
      return all.filter(n=>selector==='*'||selector==='[data-focus]'&&n.dataset.focus||selector.startsWith('#')&&n.id===selector.slice(1)||selector==='th button'&&n.tagName==='button'||n.tagName===selector);
    }
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
    showModal(){this.open=true;}
    close(){this.open=false;}
    remove(){}
    getBoundingClientRect(){return {top:42,height:700};}
    setPointerCapture(){}
  }
  const nodes=new Map();
  const html=fs.readFileSync('public/index.html','utf8');
  for(const match of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const node=new Element(match[1]);node.id=match[2];const cls=match[0].match(/class="([^"]*)"/);if(cls)node.className=cls[1];nodes.set('#'+node.id,node);
  }
  nodes.get('#run-query').append(new Element('span'));
  const workspace=new Element();nodes.set('.workbench',workspace);
  document={body:new Element('body'),activeElement:null,querySelector(selector){const found=nodes.get(selector)||[...nodes.values()].flatMap(n=>n.querySelectorAll('*')).find(n=>selector==='#'+n.id);assert.ok(found,'Unknown DOM selector: '+selector);return found;},createElement:tag=>new Element(tag),createElementNS:(ns,tag)=>new Element(tag),addEventListener(){}};
  let queryResponse=null, connectResponse=null, metadataResponse=null, detailsResponse=null, activityResponse=null, exportResponse=null, savedResponse=null, auditWarning=false;
  const documents=new Map();
  const requests=[],confirmations=[];
  const fixture=(count=23)=>({requestId:'11111111-1111-4111-8111-111111111111',columns:['id','name'],rows:Array.from({length:count},(_,i)=>({id:String(i+1),name:i===0?null:'row '+(i+1)})),rowCount:count,durationMs:12,truncated:false,updateCount:null});
  const context=vm.createContext({document,window:{WorkbenchCore:C,GridBaseSession:{user:{id:accountId,login:'fixture-user'},capabilities:{auditAdmin}},localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},matchMedia:()=>({matches:false,addEventListener(){}}),clearTimeout(){},setTimeout(){},addEventListener(){},confirm:message=>{confirmations.push(message);return confirm(message);}},fetch:async(url,options)=>{
    requests.push({url,options});if(offline)throw new Error('offline');
    let data;
    if(url.startsWith('/api/saved-consoles')) {
      if(savedResponse)return await savedResponse(url,options,documents);
      const id=url.split('/').at(-1),body=options?.body?JSON.parse(options.body):null;
      if(options.method==='PUT'){const old=documents.get(id);if((old?.revision||0)!==body.expectedRevision)return {ok:false,status:412,json:async()=>({error:'Conflict'})};const doc={id,...body,revision:body.expectedRevision+1,updatedAt:1};documents.set(id,doc);data={ok:true,console:doc};}
      else if(options.method==='DELETE'){documents.delete(id);data={ok:true};}
      else if(url==='/api/saved-consoles')data={consoles:[...documents.values()].map(({sql,...summary})=>summary)};
      else if(documents.has(id))data=documents.get(id);
      else return {ok:false,status:404,json:async()=>({error:'Not found'})};
    }
    else if(url==='/api/activity/exports')data=exportResponse?await exportResponse:{ok:true,requestId:'export-id'};
    else if(url==='/api/activity/users')data={users:[{id:'2002',login:'bob'}]};
    else if(url.startsWith('/api/activity'))data=activityResponse?await activityResponse(url):{events:[],nextCursor:null,isAdmin:auditAdmin};
    else if(url==='/api/health')data={configured,target:'fixture.example'};
    else if(url==='/api/connection-groups' && !options?.method)data=groupResponse?await groupResponse(url,options):structuredClone(organization);
    else if(url==='/api/connection-groups' || url.startsWith('/api/connection-groups/')) {
      if(groupResponse){const response=await groupResponse(url,options);if(response?.ok===false)return response;}
      const id=url.split('/').at(-1),payload=options?.body?JSON.parse(options.body):{};
      if(options?.method==='POST'){const group={id:'group-'+organization.groups.length,name:payload.name};organization.groups.push(group);data={ok:true,group};}
      else if(options?.method==='PATCH'){const group=organization.groups.find(g=>g.id===id);group.name=payload.name;data={ok:true,group};}
      else if(options?.method==='DELETE'){organization.groups=organization.groups.filter(g=>g.id!==id);organization.memberships=organization.memberships.filter(m=>m.groupId!==id);data={ok:true};}
    }
    else if(url==='/api/connection-group-memberships'){
      if(groupResponse){const response=await groupResponse(url,options);if(response?.ok===false)return response;}
      const payload=JSON.parse(options.body);organization.memberships=organization.memberships.filter(m=>m.connectionId!==payload.connectionId);
      if(payload.groupId)organization.memberships.push(payload);data={ok:true};
    }
    else if(url==='/api/connections' && options?.method!=='POST')data={connections:sources,defaultConnectionId:sources.find(item=>item.connected)?.id || null};
    else if(url==='/api/connections/connect' || url==='/api/connections' && options?.method==='POST') {
      if(connectResponse)await connectResponse;
      const payload=JSON.parse(options.body),connection={id:payload.connectionId || 'added-'+sources.length,name:payload.name,type:payload.type,generation:'11111111-1111-4111-8111-111111111111',connected:url.endsWith('/connect')};
      settings.set(connection.id,{...payload,id:connection.id});
      sources=sources.filter(item=>item.id!==connection.id).concat(connection);data={ok:true,connection};
    }
    else if(url==='/api/connections/disconnect'){const {connectionId}=JSON.parse(options.body);sources=sources.map(item=>item.id===connectionId?{...item,connected:false}:item);data={ok:true};}
    else if(url==='/api/connections/test')data={ok:true};
    else if(url.startsWith('/api/connections/')) {
      const id=url.split('/').at(-1);
      if(options?.method==='DELETE'){sources=sources.filter(item=>item.id!==id);settings.delete(id);data={ok:true};}
      else data=detailsResponse?await detailsResponse(id):settings.get(id);
    }
    else if(url.startsWith('/api/databases'))data=metadataResponse?await metadataResponse(url):{databases:['analytics']};
    else if(url.startsWith('/api/tables'))data={tables:Array.from({length:25},(_,i)=>'table_'+i)};
    else if(url.startsWith('/api/columns'))data={columns:[{name:'id',type:'bigint',comment:''}]};
    else if(url==='/api/query')data=queryResponse?await queryResponse:fixture();
    else throw new Error('Unexpected URL '+url);
    return {ok:true,headers:{get:name=>url==='/api/query'&&auditWarning&&name==='X-GridBase-Audit-Warning'?'incomplete':null},json:async()=>data};
  },structuredClone,Event:class {constructor(type){this.type=type;}},Blob,URL,URLSearchParams});
  if(fs.existsSync('public/activity.js'))vm.runInContext(fs.readFileSync('public/activity.js','utf8'),context);
  context.TextEncoder=TextEncoder;context.WorkbenchCore=C;context.window.GridBaseScripts=require('../public/script-execution');
  context.window.crypto=require('node:crypto').webcrypto;
  if(fs.existsSync('public/saved-consoles.js'))vm.runInContext(fs.readFileSync('public/saved-consoles.js','utf8'),context);
  context.window.GridBaseSavedConsoles=context.GridBaseSavedConsoles;
  const copied=[];context.navigator={clipboard:{writeText:async text=>copied.push(text)}};
  if(fs.existsSync('public/result-clipboard.js'))vm.runInContext(fs.readFileSync('public/result-clipboard.js','utf8'),context);
  context.window.GridBaseResultClipboard=context.GridBaseResultClipboard;
  vm.runInContext(fs.readFileSync('public/app.js','utf8'),context);
  return {context,nodes,storage,requests,confirmations,fixture,settings,documents,copied,setSaved:value=>savedResponse=value,setOrganization:value=>{organization=structuredClone(value);},setGroups:value=>{groupResponse=value;},setActivity:value=>{activityResponse=value;},setExport:value=>{exportResponse=value;},setAuditWarning:value=>{auditWarning=value;},setDetails:value=>{detailsResponse=value;},setQuery:value=>{queryResponse=value;},setConnect:value=>{connectResponse=value;},setMetadata:value=>{metadataResponse=value;},get:id=>nodes.get('#'+id),read:code=>vm.runInContext(code,context)};
}
const flush=async()=>{for(let i=0;i<4;i++)await new Promise(setImmediate);};
test('unsupported selected script sends no query and asks no mutation confirmation',async()=>{
  const app=setup();await flush();const e=app.get('sql-editor');e.value='UPDATE fixture SET x=1; BEGIN; UPDATE fixture SET x=2;';e.setSelectionRange(0,e.value.length);await app.context.runQuery();assert.equal(app.requests.filter(r=>r.url==='/api/query').length,0);assert.equal(app.confirmations.length,0);assert.match(app.get('toast').textContent,/unsupported/i);
});
test('MySQL selected user variables still confirm the enclosed DELETE',async()=>{
  const app=setup({connections:[{id:'my',name:'MySQL',type:'mysql'}],confirm:()=>false});await flush();const e=app.get('sql-editor');e.value='SELECT @$$; DELETE FROM fixture; SELECT @$$;';e.setSelectionRange(0,e.value.length);await app.context.runQuery();assert.equal(app.confirmations.length,1);assert.match(app.confirmations[0],/DELETE FROM fixture/);assert.equal(app.requests.filter(r=>r.url==='/api/query').length,0);
});
test('uncertain saved create survives reload and its originating tab cannot close',async()=>{
  const storage=new Map(),app=setup({storage});await flush();
  app.setSaved(async(url,options,docs)=>{if(options.method==='PUT'){const id=url.split('/').at(-1),body=JSON.parse(options.body);docs.set(id,{id,...body,revision:1,updatedAt:1});throw new Error('lost response');}throw new Error('GET unavailable');});
  await app.get('save-console').click();await app.get('saved-form').emit('submit');const id=app.requests.find(r=>r.options?.method==='PUT').url.split('/').at(-1),tabId=app.read('active().id');await app.get('saved-cancel').click();app.context.closeTab(tabId);assert.equal(app.read('active().id'),tabId);assert.match(app.get('toast').textContent,/reconcile/i);
  const next=setup({storage});await flush();for(const [key,value]of app.documents)next.documents.set(key,value);await next.get('save-console').click();await next.get('saved-form').emit('submit');assert.equal(next.read('active().savedConsoleId'),id);assert.equal(next.requests.filter(r=>r.options?.method==='PUT').length,0);assert.equal(next.documents.size,1);
});
test('reload blocks another tab save until the original uncertain intent is reconciled',async()=>{
  const storage=new Map(),app=setup({storage});await flush();app.setSaved(async()=>{throw new Error('unavailable');});await app.get('save-console').click();await app.get('saved-form').emit('submit');await app.get('saved-cancel').click();app.context.addConsole('SELECT 2','Other');
  const next=setup({storage});await flush();await next.get('save-console').click();assert.match(next.get('toast').textContent,/reconcile/i);assert.equal(next.requests.filter(r=>r.url.startsWith('/api/saved-consoles')&&r.options?.method==='PUT').length,0);
});
test('uncertain Save as new preserves the new ID and create revision after reload and exact-ID 404',async()=>{
  const storage=new Map(),app=setup({storage});await flush();await app.get('save-console').click();await app.get('saved-form').emit('submit');const original=app.read('active().savedConsoleId');app.documents.get(original).revision=2;await app.get('save-console').click();await app.get('saved-form').emit('submit');
  app.setSaved(async()=>{throw new Error('unavailable');});await app.get('saved-as-new').click();const wanted=app.requests.findLast(r=>r.options?.method==='PUT').url;assert.notEqual(wanted.split('/').at(-1),original);
  const next=setup({storage});await flush();for(const [key,value]of app.documents)next.documents.set(key,value);await next.get('save-console').click();await next.get('saved-form').emit('submit');await next.get('saved-cancel').click();await next.get('save-console').click();await next.get('saved-form').emit('submit');const retry=next.requests.findLast(r=>r.options?.method==='PUT');assert.equal(retry.url,wanted);assert.equal(JSON.parse(retry.options.body).expectedRevision,0);
});
test('save intent storage failure prevents sending any PUT',async()=>{
  const app=setup();await flush();await app.get('save-console').click();app.context.window.localStorage.setItem=()=>{throw new Error('draft storage unavailable');};await app.get('saved-form').emit('submit');assert.equal(app.requests.filter(r=>r.options?.method==='PUT').length,0);assert.match(app.get('saved-status').textContent,/storage unavailable/);
});
test('Save as new exact-ID 404 permits retry in the same dialog only at its new create ID',async()=>{
  const app=setup();await flush();await app.get('save-console').click();await app.get('saved-form').emit('submit');const old=app.read('active().savedConsoleId');app.documents.get(old).revision=2;await app.get('save-console').click();await app.get('saved-form').emit('submit');
  app.setSaved(async(url,options)=>{if(options.method==='PUT')throw new Error('response lost');return {ok:false,status:404,json:async()=>({error:'Not found'})};});await app.get('saved-as-new').click();const wanted=app.requests.findLast(r=>r.options?.method==='PUT').url,count=app.requests.filter(r=>r.options?.method==='PUT').length;app.setSaved(null);await app.get('saved-form').emit('submit');const retry=app.requests.findLast(r=>r.options?.method==='PUT');assert.equal(app.requests.filter(r=>r.options?.method==='PUT').length,count+1);assert.equal(retry.url,wanted);assert.equal(JSON.parse(retry.options.body).expectedRevision,0);assert.equal(app.documents.has(wanted.split('/').at(-1)),true);
});
test('selected script confirms once, submits statements sequentially and selects each retained result',async()=>{
  const app=setup();await flush();const editor=app.get('sql-editor');editor.value='SELECT 1; UPDATE fixture SET x=2;';editor.setSelectionRange(0,editor.value.length);
  await app.context.runQuery();assert.equal(app.confirmations.length,1);assert.equal(app.requests.filter(r=>r.url==='/api/query').length,2);assert.equal(app.read('active().executions.length'),2);
  assert.ok(app.requests.filter(r=>r.url==='/api/query').every(r=>JSON.parse(r.options.body).expectedGeneration));
  app.get('statement-select').value='0';await app.get('statement-select').emit('change');assert.equal(app.read('active().executionIndex'),0);
});
test('save console persists SQL without execution and reopen focuses a dirty existing tab',async()=>{
  const app=setup();await flush();await app.get('save-console').click();app.get('saved-name').value='Report';await app.get('saved-form').emit('submit');
  assert.equal(app.documents.size,1);assert.equal(app.read('active().savedRevision'),1);assert.equal(app.requests.filter(r=>r.url==='/api/query').length,0);
  const editor=app.get('sql-editor');editor.value='SELECT local_edit';await editor.emit('input');assert.equal(app.read('C.savedDirty(active())'),true);
  await app.get('saved-consoles').click();await app.get('saved-list').querySelectorAll('button').find(b=>b.textContent==='Open').click();assert.equal(editor.value,'SELECT local_edit');
  app.context.persistDrafts();const drafts=C.restoreDrafts(app.storage.get('thrift-query-workbench:drafts:v1:github:1001'));assert.equal(drafts.tabs[0].savedRevision,1);
});
test('save response lost reconciles exact ID and never duplicates or acknowledges newer local SQL',async()=>{
  const app=setup();await flush();let release;
  app.setSaved(async(url,options,docs)=>{const id=url.split('/').at(-1);if(options.method==='PUT'){const body=JSON.parse(options.body);docs.set(id,{id,...body,revision:1,updatedAt:1});return new Promise((r,j)=>{release=()=>j(new Error('lost'));});}return {ok:true,json:async()=>docs.get(id)};});
  await app.get('save-console').click();app.get('saved-name').value='Report';const pending=app.get('saved-form').emit('submit');await flush();app.get('sql-editor').value='SELECT newer';await app.get('sql-editor').emit('input');release();await pending;
  assert.equal(app.documents.size,1);assert.equal(app.read('active().savedRevision'),1);assert.equal(app.read('C.savedDirty(active())'),true);assert.equal(app.get('sql-editor').value,'SELECT newer');
  assert.equal(app.requests.filter(r=>r.options?.method==='PUT').length,1);
});
test('conflicting save preserves SQL and Save as new creates a distinct document',async()=>{
  const app=setup();await flush();await app.get('save-console').click();app.get('saved-name').value='Report';await app.get('saved-form').emit('submit');
  const id=app.read('active().savedConsoleId');app.documents.get(id).revision=2;app.documents.get(id).sql='SELECT server';
  app.get('sql-editor').value='SELECT local';await app.get('sql-editor').emit('input');await app.get('save-console').click();await app.get('saved-form').emit('submit');
  assert.match(app.get('saved-status').textContent,/Conflict/);assert.equal(app.get('sql-editor').value,'SELECT local');await app.get('saved-as-new').click();assert.equal(app.documents.size,2);assert.notEqual(app.read('active().savedConsoleId'),id);assert.equal(app.read('C.savedDirty(active())'),false);
});
test('closing an uncertain save and reopening retains its caller ID after reconciliation finds no document',async()=>{
  const app=setup();await flush();let fail=true;
  app.setSaved(async(url,options)=>{if(options.method==='PUT'&&fail)throw new Error('lost');return {ok:false,status:404,json:async()=>({error:'Not found'})};});
  await app.get('save-console').click();await app.get('saved-form').emit('submit');const first=app.requests.find(r=>r.options?.method==='PUT').url;
  await app.get('saved-cancel').click();app.setSaved(null);await app.get('save-console').click();await app.get('saved-form').emit('submit');assert.equal(app.requests.findLast(r=>r.options?.method==='PUT').url,first);
});
test('saved open response ignored when its dialog is dismissed',async()=>{
  const app=setup();await flush();await app.get('save-console').click();await app.get('saved-form').emit('submit');await app.get('saved-consoles').click();let release;
  app.setSaved(async()=>new Promise(r=>{release=()=>r({ok:true,json:async()=>({...app.documents.values().next().value,id:'another'})});}));
  const pending=app.get('saved-list').querySelectorAll('button').find(b=>b.textContent==='Open').click();await flush();await app.get('saved-list-dialog').emit('cancel');release();await pending;assert.equal(app.read('state.tabs.length'),1);
});
function groupSection(app,id) { return app.get('schema-list').querySelectorAll('section').find(n=>n.dataset.groupId===id); }
test('result copy buttons audit selected result and do not expose row values in audit',async()=>{
  const app=setup();await flush();await app.context.runQuery('SELECT 1');await app.get('copy-row').click();
  assert.deepEqual(app.copied,['1\tNULL']);const request=app.requests.findLast(r=>r.url==='/api/activity/exports');assert.equal(JSON.parse(request.options.body).format,'tsv');assert.equal(JSON.parse(request.options.body).rowCount,1);assert.doesNotMatch(request.options.body,/NULL/);
});
function labelled(root,label) { return root.querySelectorAll('button').find(n=>n.getAttribute('aria-label')===label); }
function sourceName(app,id) { return app.get('schema-list').querySelectorAll('button').find(n=>n.dataset.focus==='source:'+id); }
test('sidebar omits connection captions and exposes each source status without relying on color',async()=>{
  const app=setup({connections:[{id:'pg',name:'Orders',type:'postgresql'},{id:'my',name:'Reports',type:'mysql',connected:false},{id:'hive',name:'Warehouse',type:'hive'}]});await flush();
  assert.equal(app.get('schema-list').querySelectorAll('*').some(n=>n.className==='source-caption'),false);
  for(const [id,type,connected] of [['pg','PostgreSQL',true],['my','MySQL',false],['hive','Spark Thrift / Hive',true]]) {
    const name=sourceName(app,id);assert.equal(name.className.split(' ').includes('is-connected'),connected);
    assert.match(name.title,new RegExp(type.replaceAll('/','\\/')+' · '+(connected?'Connected':'Disconnected')));
    assert.equal(name.getAttribute('aria-label'),name.title);
    assert.equal(name.children.filter(n=>n.tagName==='svg').length,1);
  }
});
test('sidebar connected indicator waits for Connect success and resets after disconnect',async()=>{
  const app=setup({connections:[{id:'pg',name:'Orders',type:'postgresql',connected:false}]});await flush();
  const connected=()=>sourceName(app,'pg').className.split(' ').includes('is-connected');
  assert.equal(connected(),false);
  await app.context.openConnectionManager(app.read("state.connections.get('pg')"));
  await app.context.requestConnection('/api/connections/test');assert.equal(connected(),false,'Test alone does not connect the saved profile');
  await app.context.requestConnection('/api/connections');assert.equal(connected(),false,'Save alone is not Connect');
  await app.context.openConnectionManager(app.read("state.connections.get('pg')"));
  let finish;app.setConnect(new Promise(resolve=>{finish=resolve;}));const pending=app.context.requestConnection('/api/connections/connect');
  assert.equal(connected(),false,'Pending connection must not appear connected');finish();await pending;
  assert.equal(connected(),true);assert.match(sourceName(app,'pg').getAttribute('aria-label'),/Connected/);
  await app.context.disconnectConnection('pg');assert.equal(connected(),false);assert.match(sourceName(app,'pg').getAttribute('aria-label'),/Disconnected/);
});
test('server groups render empty folders, safe labels and account-scoped expansion',async()=>{
  const storage=new Map(),html='<img src=x onerror=alert(1)>';
  const app=setup({storage,groups:[{id:'dev',name:'Dev'},{id:'prod',name:html}],memberships:[{connectionId:'default',groupId:'dev'}]});await flush();
  const dev=groupSection(app,'dev');assert.ok(dev,'Saved groups must render in the explorer');
  assert.ok(groupSection(app,'prod'));assert.equal(dev.querySelectorAll('section').length,1);
  const label=labelled(groupSection(app,'prod'),'Toggle group '+html).children.find(n=>n.tagName==='span');
  assert.equal(label.textContent,html);assert.equal(label.children.length,0);
  await labelled(dev,'Toggle group Dev').click();assert.equal(labelled(groupSection(app,'dev'),'Toggle group Dev').getAttribute('aria-expanded'),'false');
  assert.equal(JSON.parse(storage.get('gridbase:group-expansion:v1:github:1001')).dev,false);
  const bob=setup({storage,accountId:'2002',groups:[{id:'dev',name:'Dev'}]});await flush();
  assert.equal(labelled(groupSection(bob,'dev'),'Toggle group Dev').getAttribute('aria-expanded'),'true');
});
test('group creation rename and deletion refresh server state without deleting connections',async()=>{
  const app=setup();await flush();
  await app.get('new-group').click();app.get('group-name').value='Dev';await app.get('group-form').emit('submit');
  assert.equal(app.get('group-dialog').open,false);assert.ok(groupSection(app,'group-0'));
  await labelled(groupSection(app,'group-0'),'Rename group Dev').click();app.get('group-name').value='Prod';await app.get('group-form').emit('submit');
  assert.ok(labelled(groupSection(app,'group-0'),'Toggle group Prod'));
  await labelled(groupSection(app,'group-0'),'Delete group Prod').click();assert.match(app.get('group-delete-message').textContent,/Ungrouped/);
  await app.get('group-delete-cancel').click();assert.equal(app.requests.some(r=>r.options?.method==='DELETE'),false);
  await labelled(groupSection(app,'group-0'),'Delete group Prod').click();await app.get('group-delete-confirm').click();
  assert.equal(groupSection(app,'group-0'),undefined);assert.equal(app.read('state.connections.size'),1);
  assert.equal(app.requests.some(r=>r.url.startsWith('/api/connections/')&&r.options?.method==='DELETE'),false);
});
test('moving connections never redirects active queries, reloads credentials or reconnects',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'}]});await flush();
  let finish;app.setQuery(new Promise(done=>{finish=done;}));const pending=app.context.runQuery('SELECT 1');
  const before=app.read('active().connectionId'),source=app.read("state.connections.get('default')");
  await labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group').click();app.get('move-group-select').value='dev';await app.get('move-group-form').emit('submit');
  assert.equal(app.read('active().connectionId'),before);assert.equal(app.read("state.connections.get('default')"),source);
  assert.equal(app.read("state.connectionGroupMemberships.get('default')"),'dev');
  assert.equal(app.requests.some(r=>r.url==='/api/connections/default'||r.url.endsWith('/connect')||r.url==='/api/connections'&&r.options?.method==='POST'),false);
  finish(app.fixture());await pending;assert.equal(app.read('active().result.rowCount'),23);
  await labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group').click();app.get('move-group-select').value='';await app.get('move-group-form').emit('submit');
  assert.equal(app.read("state.connectionGroupMemberships.has('default')"),false);
});
test('group search exposes matches through collapsed folders and failed writes preserve state',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'}],memberships:[{connectionId:'default',groupId:'dev'}]});await flush();
  await labelled(groupSection(app,'dev'),'Toggle group Dev').click();
  app.get('object-filter').value='spark';await app.get('object-filter').emit('input');
  assert.ok(labelled(groupSection(app,'dev'),'Move Spark Thrift / Hive to group'));
  app.get('object-filter').value='';await app.get('object-filter').emit('input');
  assert.equal(labelled(groupSection(app,'dev'),'Toggle group Dev').getAttribute('aria-expanded'),'false');
  await app.get('new-group').click();app.get('group-name').value='Prod';app.setGroups(async()=>{throw new Error('Storage unavailable');});await app.get('group-form').emit('submit');
  assert.equal(app.get('group-dialog').open,true);assert.match(app.get('group-form-status').textContent,/Server tidak dapat dijangkau/);
  assert.equal(app.read('state.connectionGroups.length'),1);
});
test('stale group snapshot cannot overwrite newer organization',async()=>{
  const app=setup();await flush();let finish;
  app.setGroups(()=>new Promise(resolve=>{finish=resolve;}));const pending=app.context.loadConnectionGroups();await flush();
  app.setGroups(async()=>({groups:[{id:'new',name:'New'}],memberships:[]}));await app.context.loadConnectionGroups();
  finish({groups:[{id:'old',name:'Old'}],memberships:[]});await pending;
  assert.equal(app.read('state.connectionGroups[0].id'),'new');
});
test('a saved group whose refresh fails cannot be submitted twice and offers recovery',async()=>{
  const app=setup();await flush();let posts=0;
  app.setGroups(async(url,options)=>{if(options?.method){posts++;return;}throw new Error('offline');});
  await app.get('new-group').click();app.get('group-name').value='Dev';await app.get('group-form').emit('submit');
  assert.equal(posts,1);assert.equal(app.get('group-dialog').open,false);
  assert.match(app.get('toast').textContent,/saved.*refresh/i);assert.equal(app.get('new-group').disabled,true);
  assert.ok(app.get('schema-list').querySelectorAll('button').some(n=>n.textContent==='Retry groups'));
});
test('group keyboard disclosure restores focus and does not fetch metadata',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'}]});await flush();const requests=app.requests.length;
  let toggle=labelled(groupSection(app,'dev'),'Toggle group Dev');toggle.focus();await toggle.emit('keydown',{key:'ArrowLeft'});
  toggle=labelled(groupSection(app,'dev'),'Toggle group Dev');assert.equal(toggle.getAttribute('aria-expanded'),'false');assert.equal(app.context.document.activeElement,toggle);
  await toggle.emit('keydown',{key:'ArrowRight'});assert.equal(labelled(groupSection(app,'dev'),'Toggle group Dev').getAttribute('aria-expanded'),'true');
  assert.equal(app.requests.length,requests);
});
test('stale destination errors preserve connection membership and allow cancelling',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'}]});await flush();
  await labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group').click();app.get('move-group-select').value='dev';
  app.setGroups(async()=>{throw new Error('destination deleted');});await app.get('move-group-form').emit('submit');
  assert.equal(app.get('move-group-dialog').open,true);assert.equal(app.read('state.connectionGroupMemberships.size'),0);
  assert.match(app.get('move-group-status').textContent,/Server tidak dapat dijangkau/);
  await app.get('move-group-cancel').click();assert.equal(app.get('move-group-dialog').open,false);
});
test('a deleted move destination refreshes membership and requires an explicit valid choice',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'},{id:'prod',name:'Prod'}],memberships:[{connectionId:'default',groupId:'dev'}]});await flush();
  await labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group').click();
  const current={groups:[{id:'prod',name:'Prod'}],memberships:[]};app.setOrganization(current);
  app.setGroups(async(url,options)=>options?.method?{ok:false,status:404,json:async()=>({error:'Group atau koneksi tidak ditemukan.'})}:current);
  await app.get('move-group-form').emit('submit');
  assert.equal(groupSection(app,'dev'),undefined);assert.equal(app.read('state.connectionGroupMemberships.size'),0);
  assert.equal(app.get('move-group-dialog').open,true);assert.equal(app.get('move-group-select').value,'dev');
  const missing=app.get('move-group-select').children.find(n=>n.value==='dev');assert.ok(missing?.disabled);assert.match(missing.textContent,/unavailable/i);
  assert.equal(app.get('move-group-save').disabled,true);assert.match(app.get('move-group-status').textContent,/choose/i);
  const writes=app.requests.filter(r=>r.options?.method==='PUT').length;await app.get('move-group-form').emit('submit');
  assert.equal(app.requests.filter(r=>r.options?.method==='PUT').length,writes,'Unavailable destination cannot be silently ungrouped or resubmitted');
  app.setGroups(null);app.get('move-group-select').value='prod';await app.get('move-group-select').emit('change');await app.get('move-group-form').emit('submit');
  assert.equal(app.get('move-group-dialog').open,false);assert.equal(app.read("state.connectionGroupMemberships.get('default')"),'prod');
});
test('failed recovery from a rejected move closes the modal and exposes Retry groups',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'}]});await flush();
  await labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group').click();app.get('move-group-select').value='dev';
  app.setGroups(async(url,options)=>{if(options?.method)return {ok:false,status:404,json:async()=>({error:'Not found'})};throw new Error('offline');});
  await app.get('move-group-form').emit('submit');
  assert.equal(app.get('move-group-dialog').open,false);assert.equal(app.get('new-group').disabled,true);
  assert.ok(app.get('schema-list').querySelectorAll('button').some(n=>n.textContent==='Retry groups'));
  app.setOrganization({groups:[],memberships:[]});app.setGroups(null);await app.get('schema-list').querySelectorAll('button').find(n=>n.textContent==='Retry groups').click();
  assert.equal(groupSection(app,'dev'),undefined);assert.equal(app.get('new-group').disabled,false);
});
test('cancelling an unavailable destination allows reopening with the refreshed valid membership',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'}],memberships:[{connectionId:'default',groupId:'dev'}]});await flush();
  await labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group').click();
  const current={groups:[],memberships:[]};app.setOrganization(current);
  app.setGroups(async(url,options)=>options?.method?{ok:false,status:404,json:async()=>({error:'Not found'})}:current);
  await app.get('move-group-form').emit('submit');assert.equal(app.get('move-group-save').disabled,true);
  await app.get('move-group-cancel').click();await labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group').click();
  assert.equal(app.get('move-group-select').value,'');assert.equal(app.get('move-group-save').disabled,false);
});
test('successful group dialogs restore keyboard focus after the final sidebar render',async()=>{
  const app=setup({groups:[{id:'dev',name:'Dev'}]});await flush();
  const rename=labelled(groupSection(app,'dev'),'Rename group Dev');rename.focus();await rename.click();app.get('group-name').value='Development';await app.get('group-form').emit('submit');
  assert.equal(app.context.document.activeElement,labelled(groupSection(app,'dev'),'Rename group Development'));
  await labelled(groupSection(app,'dev'),'Toggle group Development').click();
  const move=labelled(app.get('schema-list'),'Move Spark Thrift / Hive to group');move.focus();await move.click();app.get('move-group-select').value='dev';await app.get('move-group-form').emit('submit');
  assert.equal(app.context.document.activeElement,labelled(groupSection(app,'dev'),'Toggle group Development'));
  assert.equal(labelled(groupSection(app,'dev'),'Toggle group Development').getAttribute('aria-expanded'),'false','Restoring focus does not expand the destination');
  const remove=labelled(groupSection(app,'dev'),'Delete group Development');remove.focus();await remove.click();await app.get('group-delete-confirm').click();
  assert.equal(app.context.document.activeElement,labelled(groupSection(app,'ungrouped'),'Toggle group Ungrouped'));
  assert.ok(app.get('schema-list').contains(app.context.document.activeElement),'Focus must point at a surviving DOM node');
});
test('duplicate group submissions and Escape cancellation are blocked during a write',async()=>{
  const app=setup();await flush();let finish;
  app.setGroups((url,options)=>options?.method?new Promise(resolve=>{finish=resolve;}):Promise.resolve({groups:[{id:'new',name:'Dev'}],memberships:[]}));
  await app.get('new-group').click();app.get('group-name').value='Dev';const pending=app.get('group-form').emit('submit');await flush();
  await app.get('group-form').emit('submit');let cancelled=false;await app.get('group-dialog').emit('cancel',{preventDefault(){cancelled=true;}});
  assert.equal(cancelled,true);assert.equal(app.requests.filter(r=>r.url==='/api/connection-groups'&&r.options?.method==='POST').length,1);
  finish();await pending;assert.equal(app.get('group-dialog').open,false);
});
test('drafts, SQL history and cached connections are private to the verified account',async()=>{
  const storage=new Map();
  const alice=setup({configured:false,storage,accountId:'1001'});await flush();
  alice.read("active().sql='SELECT alice_private'; state.history=[{sql:'SELECT alice_history',ranAt:123,rows:1}]; state.connectionProfiles=[{id:'alice-db',name:'Alice private',type:'postgresql'}]; persistDrafts(); saveHistory(); saveConnections();");
  storage.set('gridbase:connections:v1',JSON.stringify([{id:'unowned',name:'Shared old cache',type:'mysql'}]));
  const bob=setup({configured:false,storage,accountId:'2002'});await flush();
  assert.doesNotMatch(bob.read('JSON.stringify(state)'),/alice_private|alice_history|Alice private|Shared old cache/);
  bob.read("active().sql='SELECT bob_private'; persistDrafts();");
  const restored=setup({offline:true,storage,accountId:'1001'});await flush();
  assert.equal(restored.read('active().sql'),'SELECT alice_private');
  assert.match(restored.read('JSON.stringify(state.history)'),/alice_history/);
  assert.match(restored.read('JSON.stringify(state.connectionProfiles)'),/Alice private/);
});
test('explorer metadata, pagination, sorting/filtering, row detail and draft restoration',async()=>{
  const app=setup();await flush();
  assert.equal(app.get('connection-label').textContent,'Connected');
  await app.context.toggleSchema('analytics');
  assert.equal(app.read("state.connections.get('default').schemaEntries.get('analytics').tables.length"),25);
  await app.context.toggleColumns('analytics','table_1');
  assert.equal(app.read("state.connections.get('default').columns.values().next().value.items[0].type"),'bigint');
  app.context.openTable('analytics','table_1');await flush();
  assert.equal(JSON.parse(app.requests.find(r=>r.url==='/api/query').options.body).sql,'SELECT * FROM `s3tables`.`analytics`.`table_1` LIMIT 50;');
  assert.equal(app.get('results-range').textContent,'1–10 of 23 rows');
  const rows=()=>app.get('results-table-wrap').children[0].children[1].children;
  assert.equal(rows().length,10);
  await app.get('results-next').click();assert.equal(app.get('results-range').textContent,'11–20 of 23 rows');
  await app.get('results-next').click();assert.equal(rows().length,3);assert.equal(app.get('results-next').disabled,true);
  await rows()[0].children[0].children[0].click();assert.equal(app.get('row-detail').open,true);
  await app.get('close-row-detail').click();assert.equal(app.get('row-detail').open,false);
  app.get('result-filter').value='NULL';await app.get('result-filter').emit('input');assert.equal(rows().length,1);assert.equal(rows()[0].children[2].textContent,'NULL');
  app.get('result-filter').value='none-match';await app.get('result-filter').emit('input');assert.equal(app.get('results-table-wrap').hidden,true);assert.match(app.get('result-state').children[1].textContent,/No matching/);
  app.get('result-filter').value='';await app.get('result-filter').emit('input');
  const firstSort=app.get('results-table-wrap').children[0].children[0].children[0].children[1].children[0];await firstSort.click();assert.equal(app.read('active().sort.column'),'id');
  app.context.persistDrafts();const draft=app.storage.get('thrift-query-workbench:drafts:v1:github:1001');assert.ok(draft.includes('table_1'));assert.ok(!draft.includes('rowCount'));
  const reloaded=setup({storage:app.storage});await flush();assert.equal(reloaded.read('active().source.table'),'table_1');assert.equal(reloaded.read('active().result'),undefined);assert.equal(reloaded.get('console-context').textContent,'analytics / table_1');
});
test('row detail prettifies JSON safely without changing grid values or query results',async()=>{
  const app=setup();await flush();
  const payload='{"id":9007199254740993,"nested":[{"html":"<img src=x onerror=alert(1)>"}]}';
  const row={payload,invalid:'{"broken":}',note:'plain text',empty:null};
  app.setQuery({...app.fixture(1),columns:Object.keys(row),rows:[row]});
  await app.context.runQuery('SELECT payload, invalid, note, empty FROM fixture');
  const gridRow=app.get('results-table-wrap').children[0].children[1].children[0];
  assert.equal(gridRow.children[1].textContent,payload);
  await gridRow.children[0].children[0].click();
  assert.equal(app.get('row-detail').open,true);
  const cells=()=>app.get('row-detail-table-wrap').children[0].children[0].children.map(tr=>tr.children[1]);
  assert.equal(cells()[0].textContent,'{\n  "id": 9007199254740993,\n  "nested": [\n    {\n      "html": "<img src=x onerror=alert(1)>"\n    }\n  ]\n}');
  assert.equal(cells()[0].children.length,0);
  assert.equal(cells()[1].textContent,row.invalid);
  assert.equal(cells()[2].textContent,'plain text');
  assert.equal(cells()[3].textContent,'NULL');
  assert.equal(cells()[3].className,'null-value');
  assert.equal(app.read('active().result.rows[0].payload'),payload);
  await app.get('close-row-detail').click();
  await gridRow.emit('dblclick');
  assert.equal(app.get('row-detail').open,true);
  assert.equal(cells()[0].textContent.includes('\n  "nested": ['),true);
  assert.equal(gridRow.children[1].textContent,payload);
});
test('in-flight results stay with their originating console and current statement selection works',async()=>{
  const app=setup();await flush();let resolve;
  app.setQuery(new Promise(r=>{resolve=r;}));
  app.get('sql-editor').value='SELECT 1;\nUPDATE fixture SET id=2;';app.get('sql-editor').setSelectionRange(17,17);
  const origin=app.read('active().id');const pending=app.context.runQuery();
  assert.equal(JSON.parse(app.requests.at(-1).options.body).sql,'UPDATE fixture SET id=2;');
  app.context.addConsole('SELECT 3;','Other');const other=app.read('active().id');
  resolve(app.fixture(4));await pending;
  assert.equal(app.read('active().id'),other);assert.equal(app.read('active().result'),undefined);assert.match(app.get('result-state').children[1].textContent,/Ready/);
  app.context.switchTab(origin);assert.equal(app.read('active().result.rows.length'),4);assert.equal(app.get('results-range').textContent,'1–4 of 4 rows');
  app.context.closeTab(origin);assert.equal(app.read('active().id'),other);assert.equal(app.get('sql-editor').value,'SELECT 3;');
});
test('cancelled UPDATE and DELETE preserve results and history without sending SQL',async()=>{
  const app=setup({confirm:()=>false});await flush();await app.context.runQuery('SELECT 1');
  const prior=app.read('active().result'),history=app.read('JSON.stringify(state.history)'),output=app.get('query-output').textContent;
  const count=app.requests.filter(r=>r.url==='/api/query').length;
  for(const sql of ['UPDATE fixture SET id=2 WHERE id=1','/* remove */\n delete FROM fixture WHERE id=1']) {
    await app.context.runQuery(sql);
    assert.equal(app.requests.filter(r=>r.url==='/api/query').length,count);
    assert.equal(app.read('active().result'),prior);assert.equal(app.read('JSON.stringify(state.history)'),history);
    assert.equal(app.get('query-output').textContent,output);assert.equal(app.read('active().running'),false);
    assert.ok(app.confirmations.at(-1).includes(sql));assert.match(app.confirmations.at(-1),/Spark Thrift/);
  }
  assert.equal(app.confirmations.length,2);
});

for(const [name,sql] of [
  ['dollar-quoted literal','WITH c AS (SELECT $$($$) DELETE FROM fixture;'],
  ['SEARCH clause','WITH RECURSIVE c(id) AS (SELECT 1) SEARCH DEPTH FIRST BY id SET ordering DELETE FROM fixture;'],
  ['CYCLE clause','WITH RECURSIVE c(id) AS (SELECT 1) CYCLE id SET is_cycle USING path UPDATE fixture SET id=2;'],
  ['ANALYSE alias','EXPLAIN ANALYSE DELETE FROM fixture;']
]) test('cancel confirmation blocks PostgreSQL mutation with '+name,async()=>{
  const app=setup({confirm:()=>false,connections:[{id:'pg',name:'PostgreSQL',type:'postgresql'}]});await flush();
  await app.context.runQuery(sql);
  assert.equal(app.requests.filter(r=>r.url==='/api/query').length,0);
  assert.equal(app.confirmations.length,1);assert.ok(app.confirmations[0].includes(sql));
});

test('confirmation precedes execution and sends exactly the selected mutation to its connection',async()=>{
  let app;
  app=setup({confirm:()=>{assert.equal(app.requests.filter(r=>r.url==='/api/query').length,0);return true;}});await flush();
  const editor=app.get('sql-editor');editor.value='SELECT 1;\nUPDATE fixture SET id=2;\nDELETE FROM fixture;';
  editor.setSelectionRange(editor.value.indexOf('UPDATE'),editor.value.indexOf('\nDELETE'));
  await app.get('run-query').click();
  assert.equal(app.confirmations.length,1);assert.match(app.confirmations[0],/UPDATE/);assert.doesNotMatch(app.confirmations[0],/DELETE FROM/);
  assert.deepEqual(JSON.parse(app.requests.findLast(r=>r.url==='/api/query').options.body),{sql:'UPDATE fixture SET id=2;',connectionId:'default',expectedGeneration:'11111111-1111-4111-8111-111111111111'});
});

test('keyboard execution confirms mutating CTEs but not an unrelated current SELECT',async()=>{
  const app=setup({confirm:()=>false});await flush();const editor=app.get('sql-editor');
  const sql='WITH removed AS (DELETE FROM fixture RETURNING *) SELECT * FROM removed;';
  editor.value='SELECT 1;\n'+sql;editor.setSelectionRange(2,2);
  await editor.emit('keydown',{key:'Enter',ctrlKey:true});await flush();
  assert.equal(app.confirmations.length,0);assert.equal(app.requests.filter(r=>r.url==='/api/query').length,1);
  editor.setSelectionRange(editor.value.indexOf('DELETE')+2,editor.value.indexOf('DELETE')+2);
  await editor.emit('keydown',{key:'Enter',metaKey:true});await flush();
  assert.equal(app.confirmations.length,1);assert.ok(app.confirmations[0].includes(sql));
  assert.equal(app.requests.filter(r=>r.url==='/api/query').length,1);
});

test('zero and unknown affected counts, offline and missing configuration are distinct',async()=>{
  const app=setup();await flush();
  for(const [count,expected] of [[0,'0 rows affected.'],[null,'The server did not report an affected-row count.']]){
    app.setQuery({...app.fixture(0),columns:[],updateCount:count});await app.context.runQuery('DELETE FROM fixture WHERE id=-1');
    assert.equal(app.get('result-state').children[2].textContent,expected);assert.equal(app.get('results-pagination').hidden,true);
  }
  const offline=setup({offline:true}),missing=setup({configured:false});await flush();
  assert.equal(offline.get('connection-label').textContent,'Offline');assert.equal(offline.get('run-query').disabled,true);
  assert.equal(missing.get('connection-label').textContent,'Not configured');assert.equal(missing.get('connection-notice').hidden,false);
});

test('editor controls format, indent, rename, completion and errors work through their handlers',async()=>{
  const app=setup();await flush();const editor=app.get('sql-editor');
  editor.value="select 'from  literal' from fixture;";editor.setSelectionRange(0,0);await editor.emit('input');await app.get('format-query').click();
  assert.equal(editor.value,"SELECT 'from  literal'\nFROM fixture;");
  editor.value='SELECT 1';editor.setSelectionRange(0,8);await editor.emit('keydown',{key:'Tab',shiftKey:false});assert.equal(editor.value,'  SELECT 1');
  await editor.emit('keydown',{key:'Tab',shiftKey:true});assert.equal(editor.value,'SELECT 1');
  await app.get('rename-console').click();assert.equal(app.get('rename-dialog').open,true);app.get('console-name').value='My SQL';await app.get('rename-form').emit('submit');assert.equal(app.read('active().name'),'My SQL');
  editor.value='sel';editor.setSelectionRange(3,3);await editor.emit('keydown',{key:' ',code:'Space',ctrlKey:true});assert.equal(app.get('completion-panel').hidden,false);
  app.get('completion-select').value='SELECT';await app.get('completion-select').emit('keydown',{key:'Enter'});assert.equal(editor.value,'SELECT');
  app.setQuery(Promise.reject(new Error('synthetic failure')));await app.context.runQuery('SELECT 1');assert.equal(app.get('result-state').className,'result-state is-error');assert.match(app.get('query-output').textContent,/Execution failed/);
});

test('Ctrl and Cmd slash toggle selected SQL comments without executing and mark saved drafts dirty',async()=>{
  const app=setup();await flush();const editor=app.get('sql-editor');editor.value='SELECT 1;\n  DELETE FROM fixture;';editor.setSelectionRange(0,editor.value.length,'backward');await editor.emit('input');await app.get('save-console').click();await app.get('saved-form').emit('submit');
  let prevented=0;await editor.emit('keydown',{key:'/',code:'Slash',ctrlKey:true,preventDefault(){prevented++;}});
  assert.equal(editor.value,'-- SELECT 1;\n  -- DELETE FROM fixture;');assert.equal(editor.selectionDirection,'backward');assert.equal(app.read('active().sql'),editor.value);assert.equal(app.read('C.savedDirty(active())'),true);assert.equal(prevented,1);assert.equal(app.requests.filter(r=>r.url==='/api/query').length,0);
  app.context.persistDrafts();assert.equal(C.restoreDrafts(app.storage.get('thrift-query-workbench:drafts:v1:github:1001')).tabs[0].sql,editor.value);
  await editor.emit('keydown',{key:'/',code:'Slash',metaKey:true});assert.equal(editor.value,'SELECT 1;\n  DELETE FROM fixture;');assert.equal(app.read('C.savedDirty(active())'),false);
});
test('comment shortcut ignores composition, Alt, Shift and other controls and refuses edits above SQL limit',async()=>{
  const app=setup();await flush();const editor=app.get('sql-editor');editor.value='SELECT 1';editor.setSelectionRange(0,0);await editor.emit('input');
  for(const extra of [{isComposing:true},{altKey:true},{shiftKey:true}]){await editor.emit('keydown',{key:'/',code:'Slash',ctrlKey:true,...extra});assert.equal(editor.value,'SELECT 1');}
  await app.get('result-filter').emit('keydown',{key:'/',ctrlKey:true});assert.equal(editor.value,'SELECT 1');
  editor.value='x'.repeat(20000);editor.setSelectionRange(0,20000);await editor.emit('input');await editor.emit('keydown',{key:'/',code:'Slash',ctrlKey:true});assert.equal(editor.value.length,20000);assert.match(app.get('toast').textContent,/20,000/);
});
test('SQL editing has a keyboard exit and cannot create an unrestorable oversized draft',async()=>{
  const app=setup();await flush();const editor=app.get('sql-editor');
  editor.value='x'.repeat(20000);editor.setSelectionRange(20000,20000);await editor.emit('input');
  await editor.emit('keydown',{key:'Tab'});assert.equal(editor.value.length,20000);assert.equal(app.read('active().sql.length'),20000);
  await editor.emit('keydown',{key:'Enter'});assert.equal(editor.value.length,20000);
  app.context.persistDrafts();assert.equal(C.restoreDrafts(app.storage.get('thrift-query-workbench:drafts:v1:github:1001')).tabs[0].sql.length,20000);
  await editor.emit('keydown',{key:'Escape'});assert.equal(app.get('format-query'),app.context.document.activeElement);
});

test('completion preserves column aliases and replaces full table qualifiers',async()=>{
  const app=setup();await flush();await app.context.toggleSchema('analytics');await app.context.toggleColumns('analytics','table_1');
  const editor=app.get('sql-editor'),select=app.get('completion-select');
  editor.value='SELECT a.i FROM a JOIN b ON a.id=b.id';editor.setSelectionRange(10,10);app.context.showCompletion();
  select.selectedIndex=select.children.findIndex(o=>o.textContent==='id');select.value='`id`';app.context.insertCompletion();
  assert.equal(editor.value,'SELECT a.`id` FROM a JOIN b ON a.id=b.id');
  editor.value='SELECT * FROM analytics.tab';editor.setSelectionRange(editor.value.length,editor.value.length);app.context.showCompletion();
  select.selectedIndex=select.children.findIndex(o=>o.textContent==='analytics.table_1');select.value=select.children[select.selectedIndex].value;app.context.insertCompletion();
  assert.equal(editor.value,'SELECT * FROM `s3tables`.`analytics`.`table_1`');
});

test('20 returned rows remain available across two ten-row result pages',async()=>{
  const app=setup();await flush();app.setQuery(app.fixture(20));
  await app.context.runQuery('SELECT id FROM fixture LIMIT 20');
  assert.equal(app.get('results-range').textContent,'1–10 of 20 rows');
  assert.equal(app.get('results-next').disabled,false);
  await app.get('results-next').click();
  assert.equal(app.get('results-range').textContent,'11–20 of 20 rows');
  assert.equal(app.get('results-next').disabled,true);
  app.setQuery(app.fixture(50));await app.context.runQuery('SELECT id FROM fixture');
  assert.equal(app.get('results-range').textContent,'1–10 of 50 rows');
  assert.equal(app.get('results-page').textContent,'1 / 5');
});

test('two data sources keep consoles, dialect, metadata, query routing and history independent',async()=>{
  const app=setup({connections:[{id:'pg',name:'Orders',type:'postgresql'},{id:'my',name:'Orders',type:'mysql'}]});await flush();
  assert.equal(app.read('state.connections.size'),2);
  await app.context.toggleSchema('analytics','pg');
  await app.context.toggleSchema('analytics','my');
  assert.ok(app.requests.some(r=>r.url.includes('/api/tables?')&&r.url.includes('connectionId=pg')));
  assert.ok(app.requests.some(r=>r.url.includes('/api/tables?')&&r.url.includes('connectionId=my')));
  app.context.openTable('analytics','table_1','pg');await flush();
  const pg=app.read('active().id');
  assert.equal(app.read('active().connectionId'),'pg');
  assert.equal(JSON.parse(app.requests.filter(r=>r.url==='/api/query').at(-1).options.body).sql,'SELECT * FROM "analytics"."table_1" LIMIT 50;');
  app.context.openTable('analytics','table_1','my');await flush();
  const my=app.read('active().id');assert.notEqual(my,pg);assert.equal(app.read('active().connectionId'),'my');
  assert.equal(JSON.parse(app.requests.filter(r=>r.url==='/api/query').at(-1).options.body).connectionId,'my');
  let resolve;app.setQuery(new Promise(r=>{resolve=r;}));
  app.context.switchTab(pg);const pending=app.context.runQuery('UPDATE orders SET id=2');
  app.context.switchTab(my);
  assert.equal(JSON.parse(app.requests.filter(r=>r.url==='/api/query').at(-1).options.body).connectionId,'pg');
  resolve(app.fixture(3));await pending;
  assert.equal(app.read('active().result.rows.length'),23);
  app.context.switchTab(pg);assert.equal(app.read('active().result.rows.length'),3);
  assert.equal(app.read('state.history[0].connectionId'),'pg');
  const restored=setup({storage:app.storage,connections:[{id:'pg',name:'Orders',type:'postgresql'},{id:'my',name:'Orders',type:'mysql'}]});await flush();
  assert.equal(restored.read('active().connectionId'),'pg');
});

test('adding from the left preserves existing consoles and saves no password or JDBC URL',async()=>{
  const app=setup();await flush();
  await app.get('add-connection').click();assert.equal(app.get('connection-dialog').open,true);
  for(const [id,value] of Object.entries({'connection-name':'Other','database-type':'hive','connection-username':'fixture','connection-password':'sensitive-value','connection-jdbc-url':'jdbc:hive2://fixture/db;password=embedded-value'}))app.get(id).value=value;
  await app.context.requestConnection('/api/connections/connect');
  assert.equal(app.read('state.connections.size'),2);
  assert.equal(app.read('state.tabs[0].connectionId'),'default');
  assert.equal(app.read('active().connectionId'),'added-1');
  const saved=app.storage.get('gridbase:connections:v1:github:1001');
  assert.ok(!saved.includes('sensitive-value'));assert.ok(!saved.includes('embedded-value'));assert.ok(!saved.includes('jdbcUrl'));
  assert.equal(app.get('connection-password').value,'');
  await app.context.disconnectConnection('added-1');
  assert.equal(app.get('run-query').disabled,true);
  assert.equal(app.read("state.connections.get('default').connected"),true);
  app.context.switchTab(app.read('state.tabs[0].id'));assert.equal(app.get('run-query').disabled,false);
});

test('a restored console with a missing connection never falls back to another source',async()=>{
  const tab=C.newTab('Missing','DELETE FROM fixture');tab.connectionId='gone';
  const storage=new Map([['thrift-query-workbench:drafts:v1:github:1001',C.serializeDrafts({tabs:[tab],activeId:tab.id})]]);
  const app=setup({storage});await flush();
  assert.equal(app.read('active().connectionId'),'gone');assert.equal(app.get('run-query').disabled,true);
  await app.context.runQuery();assert.equal(app.requests.filter(r=>r.url==='/api/query').length,0);
});

test('reconnect locks disconnect and duplicate submissions until completion',async()=>{
  const app=setup({connections:[{id:'pg',name:'Orders',type:'postgresql'}]});await flush();
  await app.context.openConnectionManager(app.read("state.connections.get('pg')"));
  app.get('connection-password').value='fixture-secret';app.get('connection-username').value='fixture';app.get('connection-host').value='fixture';
  let finish;app.setConnect(new Promise(resolve=>{finish=resolve;}));
  const pending=app.context.requestConnection('/api/connections/connect');
  assert.equal(app.get('disconnect-connection').disabled,true);
  await app.get('disconnect-connection').click();
  await app.context.requestConnection('/api/connections/connect');
  assert.equal(app.requests.filter(r=>r.url==='/api/connections/connect').length,1);
  assert.equal(app.requests.filter(r=>r.url==='/api/connections/disconnect').length,0);
  finish();await pending;
  assert.equal(app.read('active().connectionId'),'pg');assert.equal(app.read('state.connections.size'),1);
});

test('explicitly unbound consoles remain disabled after checking the server and reloading',async()=>{
  const connections=[{id:'pg',name:'Orders',type:'postgresql'},{id:'my',name:'Orders',type:'mysql'}];
  const app=setup({connections});await flush();
  app.get('sql-editor').value='DELETE FROM orders';await app.get('sql-editor').emit('input');
  app.get('console-connection').value='my';await app.get('console-connection').emit('change');
  app.get('console-connection').value='';await app.get('console-connection').emit('change');
  await app.context.checkConnection();
  assert.equal(app.read('active().connectionId'),'');assert.equal(app.get('run-query').disabled,true);
  const reloaded=setup({connections,storage:app.storage});await flush();
  assert.equal(reloaded.read('active().connectionId'),'');assert.equal(reloaded.get('run-query').disabled,true);
  assert.equal(reloaded.get('sql-editor').value,'DELETE FROM orders');
});

test('out-of-order metadata responses cannot cross connections or replace a newer refresh',async()=>{
  const app=setup({connections:[{id:'pg',name:'Orders',type:'postgresql'},{id:'my',name:'Orders',type:'mysql'}]});await flush();
  let finish;const delayed=new Promise(resolve=>{finish=resolve;});
  app.setMetadata(url=>url.includes('connectionId=pg')?delayed:{databases:['mysql_schema']});
  const pending=app.context.refreshMetadata('pg');await app.context.refreshMetadata('my');
  app.setMetadata(()=>({databases:['new_pg_schema']}));await app.context.refreshMetadata('pg');
  finish({databases:['stale_pg_schema']});await pending;
  assert.equal(app.read("state.connections.get('pg').schemas.join(',')"),'new_pg_schema');
  assert.equal(app.read("state.connections.get('my').schemas.join(',')"),'mysql_schema');
});

test('SQLite profiles restore disconnected and Edit fills password and complete JDBC without browser storage secrets',async()=>{
  const app=setup({connections:[{id:'saved',name:'Saved Hive',type:'hive',connected:false}]});await flush();
  assert.equal(app.get('run-query').disabled,true);
  assert.equal(app.requests.filter(r=>r.url.startsWith('/api/databases')).length,0);
  await app.context.openConnectionManager(app.read("state.connections.get('saved')"));
  assert.equal(app.get('connection-password').value,'saved-secret');
  assert.equal(app.get('connection-jdbc-url').value,'jdbc:hive2://fixture/app;token=saved-token');
  assert.equal(app.get('connection-jdbc-wrap').hidden,false);
  app.get('connection-password').value='updated-secret';
  app.get('connection-jdbc-url').value='jdbc:hive2://updated/app;token=updated-token';
  await app.context.requestConnection('/api/connections');
  assert.equal(app.requests.filter(r=>r.url==='/api/connections/connect').length,0);
  assert.equal(app.read('state.connections.size'),1);
  assert.equal(app.read("state.connections.get('saved').connected"),false);
  await app.context.openConnectionManager(app.read("state.connections.get('saved')"));
  assert.equal(app.get('connection-password').value,'updated-secret');
  assert.equal(app.get('connection-jdbc-url').value,'jdbc:hive2://updated/app;token=updated-token');
  for(const value of app.storage.values())assert.doesNotMatch(value,/saved-secret|updated-secret|saved-token|updated-token|jdbc:hive2/);
  app.context.closeConnectionManager();
  assert.equal(app.get('connection-password').value,'');assert.equal(app.get('connection-jdbc-url').value,'');
  await app.context.deleteConnection('saved');
  assert.ok(app.requests.some(r=>r.url==='/api/connections/saved' && r.options?.method==='DELETE'));
  await app.context.checkConnection();assert.equal(app.read('state.connections.size'),0);
});

test('PostgreSQL edit shows its JDBC URL and updates it when host and SSL change',async()=>{
  const app=setup({connections:[{id:'pg',name:'PG',type:'postgresql',connected:false}]});await flush();
  await app.context.openConnectionManager(app.read("state.connections.get('pg')"));
  assert.equal(app.get('connection-jdbc-url').value,'jdbc:postgresql://fixture/app');
  assert.equal(app.get('connection-jdbc-url').readOnly,true);
  app.get('connection-host').value='changed.fixture';await app.get('connection-host').emit('input');
  app.get('connection-ssl').checked=true;await app.get('connection-ssl').emit('input');
  assert.equal(app.get('connection-jdbc-url').value,'jdbc:postgresql://changed.fixture:5432/app?sslmode=require');
  await app.context.requestConnection('/api/connections');
  assert.equal(app.settings.get('pg').host,'changed.fixture');
  assert.equal(app.settings.get('pg').ssl,true);
});

test('late credential responses cannot overwrite another profile or repopulate a closed or new form',async()=>{
  const app=setup({connections:[{id:'a',name:'A',type:'hive',connected:false},{id:'b',name:'B',type:'hive',connected:false}]});await flush();
  let finish;app.setDetails(id=>id==='a'?new Promise(resolve=>{finish=resolve;}):app.settings.get(id));
  let pending=app.context.openConnectionManager(app.read("state.connections.get('a')"));
  assert.equal(app.get('save-connection').disabled,true);
  await app.context.requestConnection('/api/connections');
  assert.equal(app.requests.filter(r=>r.options?.method==='POST').length,0);
  await app.context.editConnection(app.read("state.connections.get('b')"));
  finish({...app.settings.get('a'),password:'late-secret'});await pending;
  assert.equal(app.get('connection-name').value,'B');assert.notEqual(app.get('connection-password').value,'late-secret');
  pending=app.context.editConnection(app.read("state.connections.get('a')"));
  app.context.resetConnectionForm();finish({...app.settings.get('a'),password:'late-secret'});await pending;
  assert.equal(app.get('connection-name').value,'');assert.equal(app.get('connection-password').value,'');
  pending=app.context.editConnection(app.read("state.connections.get('a')"));
  app.context.closeConnectionManager();finish({...app.settings.get('a'),password:'late-secret'});await pending;
  assert.equal(app.get('connection-password').value,'');assert.equal(app.get('connection-jdbc-url').value,'');
});

test('old browser-only profiles request one-time credentials without silently creating a default',async()=>{
  const storage=new Map([['gridbase:connections:v1:github:1001',JSON.stringify([{id:'legacy',type:'hive',name:'Old connection',username:'fixture'}])]]);
  const app=setup({configured:false,storage});await flush();
  await app.context.openConnectionManager(app.read("state.connections.get('legacy')"));
  assert.match(app.get('connection-form-status').textContent,/Isi password dan JDBC URL sekali lagi/);
  assert.equal(app.get('connection-password').value,'');assert.equal(app.get('connection-jdbc-url').value,'');
  assert.equal(app.get('run-query').disabled,true);
});


test('Activity opens own server history using safe text and preserves the SQL console',async()=>{
  const app=setup();await flush();
  assert.equal(app.requests.some(r=>r.url.startsWith('/api/activity')),false);
  app.get('sql-editor').value='SELECT private_draft';await app.get('sql-editor').emit('input');
  app.setActivity(async()=>({events:[{requestId:'request-1',startedAt:'2026-11-14T10:00:00Z',login:'<img src=x onerror=alert(1)>',action:'query.execute',sqlOperation:'SELECT',connectionId:'default',outcome:'pending',durationMs:null,returnedRows:null,affectedRows:null,code:null}],nextCursor:null,isAdmin:false}));
  await app.get('activity-tool').click();await flush();
  assert.equal(app.nodes.get('.workbench').hidden,true);assert.equal(app.get('activity-panel').hidden,false);
  assert.equal(app.get('activity-admin-filters').hidden,true);
  const body=app.get('activity-table').children[1],row=body.children[0];
  assert.equal(row.children[1].textContent,'@<img src=x onerror=alert(1)>');
  assert.equal(row.children[1].children.length,0);assert.match(row.children[4].textContent,/Pending/);
  await row.children[6].children[0].click();assert.match(app.get('activity-detail').textContent,/request-1/);
  await app.get('database-tool').click();
  assert.equal(app.nodes.get('.workbench').hidden,false);assert.equal(app.get('sql-editor').value,'SELECT private_draft');
});

test('Activity displays SQL text safely only for query events and handles historical records',async()=>{
  const app=setup();await flush();
  const sql="UPDATE fixture SET name='<img src=x onerror=alert(1)>'\nWHERE id=1;";
  app.setActivity(async()=>({events:[
    {requestId:'sql',action:'query.execute',sqlText:sql,outcome:'success'},
    {requestId:'old',action:'query.execute',sqlText:null,outcome:'success'},
    {requestId:'other',action:'connection.connect',sqlText:'not SQL activity',outcome:'success'}
  ],nextCursor:null}));
  await app.get('activity-tool').click();await flush();
  const rows=app.get('activity-table').children[1].children;
  await rows[0].children[6].children[0].click();
  assert.ok(app.get('activity-detail').textContent.includes(sql));assert.equal(app.get('activity-detail').children.length,0);
  await rows[1].children[6].children[0].click();assert.match(app.get('activity-detail').textContent,/SQL.*tidak tersedia/i);
  await rows[2].children[6].children[0].click();assert.doesNotMatch(app.get('activity-detail').textContent,/not SQL activity|SQL:\n/);
});

test('Activity admin filters paginate and ignore stale filter responses',async()=>{
  const app=setup({auditAdmin:true});await flush();let resolve;
  app.setActivity(url=>url.includes('cursor=7')?Promise.resolve({events:[],nextCursor:null}):new Promise(done=>{resolve=done;}));
  const open=app.get('activity-tool').click();await flush();
  assert.equal(app.get('activity-admin-filters').hidden,false);
  app.setActivity(async()=>({events:[{requestId:'new',startedAt:'2026-11-14T10:00:00Z',userId:'2002',login:'bob',action:'connection.connect',outcome:'success'}],nextCursor:'7'}));
  app.get('activity-scope').value='all';app.get('activity-user').value='2002';app.get('activity-action').value='connection.connect';
  await app.get('activity-filters').emit('submit');
  assert.match(app.requests.at(-1).url,/scope=all/);assert.match(app.requests.at(-1).url,/userId=2002/);
  resolve({events:[{requestId:'stale',login:'stale-user',action:'auth.login'}],nextCursor:'99'});await open;await flush();
  assert.match(app.get('activity-table').children[1].children[0].children[1].textContent,/bob/);
  await app.get('activity-next').click();assert.match(app.requests.at(-1).url,/cursor=7/);
});

test('export waits for audit of its originating result and blocks downloads on audit failure',async()=>{
  const app=setup();await flush();await app.context.runQuery('SELECT 1');let resolve;
  app.setExport(new Promise(done=>{resolve=done;}));
  const pending=app.context.exportResult('csv');await flush();
  const request=app.requests.findLast(r=>r.url==='/api/activity/exports');assert.ok(request);
  assert.deepEqual(JSON.parse(request.options.body),{queryRequestId:'11111111-1111-4111-8111-111111111111',format:'csv',rowCount:23});
  assert.equal(app.context.document.body.children.filter(n=>n.tagName==='a').length,0);
  app.context.addConsole('SELECT other','Other');resolve({ok:true});await pending;
  assert.equal(app.context.document.body.children.filter(n=>n.tagName==='a').length,1);
  assert.notEqual(app.context.document.body.children.find(n=>n.tagName==='a').download,'Other.csv');
  await app.context.runQuery('SELECT 2');
  app.setExport(Promise.resolve().then(()=>{throw new Error('audit unavailable');}));
  await app.context.exportResult('json');
  assert.equal(app.context.document.body.children.filter(n=>n.tagName==='a').length,1);
  assert.match(app.get('toast').textContent,/ekspor|export/i);
});

test('a completion audit warning remains visible after successful SQL and later requests',async()=>{
  const app=setup();await flush();app.setAuditWarning(true);await app.context.runQuery('UPDATE fixture SET id=2');
  assert.equal(app.read('active().result.rows.length'),23);
  assert.equal(app.get('audit-warning').hidden,false);assert.match(app.get('audit-warning').textContent,/telah selesai/);
  app.setAuditWarning(false);await app.context.runQuery('SELECT 1');assert.equal(app.get('audit-warning').hidden,false);
});
