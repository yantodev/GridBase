const test=require('node:test');
const assert=require('node:assert/strict');
const C=require('../public/workbench-core');
const S=require('../public/script-execution');
const result=(text='1')=>({requestId:'11111111-1111-4111-8111-111111111111',columns:['id'],rows:[{id:text}],rowCount:1,durationMs:1,truncated:false,updateCount:null});
const turn=()=>new Promise(setImmediate);
test('script captures statements and generation, awaits each response, retains earlier success on failure',async()=>{
  const calls=[];let release;
  const runner=S.create({api:async(url,o)=>{calls.push(JSON.parse(o.body));if(calls.length===1)return new Promise(r=>release=r);throw new Error('uncertain');},getConnection:()=>({connected:true,generation:'g1'}),changed(){},setToast(){}});
  const tab={id:'a'},statements=['SELECT 1;','UPDATE fixture SET x=2;','DELETE FROM fixture;'];
  const pending=runner.run(tab,{statements,connectionId:'pg',generation:'g1'});await turn();assert.equal(calls.length,1);statements[1]='SELECT hijacked';release(result());await pending;
  assert.deepEqual(calls.map(c=>c.sql),['SELECT 1;','UPDATE fixture SET x=2;']);assert.ok(calls.every(c=>c.connectionId==='pg'&&c.expectedGeneration==='g1'));
  assert.equal(tab.executions[0].status,'success');assert.match(tab.executions[1].error,/uncertain/);assert.equal(tab.executions[2].status,'skipped');assert.equal(tab.running,false);
  assert.ok(runner.retainedBytes()>0);runner.clear(tab);assert.equal(runner.retainedBytes(),0);
});
test('profile replacement and incomplete audit stop remaining statements without retry',async()=>{
  for(const incomplete of [false,true]){
    let source={connected:true,generation:'g1'},count=0;
    const runner=S.create({api:async()=>{count++;source={connected:true,generation:'g2'};return {...result(),auditIncomplete:incomplete};},getConnection:()=>source,changed(){},setToast(){}});
    const tab={id:'a'};await runner.run(tab,{statements:['SELECT 1','SELECT 2'],connectionId:'pg',generation:'g1'});
    assert.equal(count,1);assert.notEqual(tab.executions[1].status,'success');assert.ok(tab.executions[0].result);
  }
});
test('aggregate retained result budget is exact and overflow is executed but not retained',async()=>{
  const big=result('x'.repeat(16*1024*1024-500)),bytes=C.resultPayloadBytes(big);let count=0;
  const runner=S.create({api:async()=>{count++;return big;},getConnection:()=>({connected:true,generation:'g1'}),changed(){},setToast(){}});
  const a={id:'a'},b={id:'b'},c={id:'c'};
  for(const tab of [a,b,c])await runner.run(tab,{statements:['SELECT 1','SELECT 2'],connectionId:'pg',generation:'g1'});
  assert.equal(a.executions[1].status,'success');assert.equal(b.executions[0].status,'not-retained');assert.match(b.error,/executed.*not retained/i);assert.equal(b.executions[1].status,'skipped');
  assert.equal(runner.retainedBytes(),bytes*2);runner.clear(a);assert.equal(runner.retainedBytes(),0);
});
test('malformed results cannot be retained or allow later SQL',async()=>{
  let calls=0;const runner=S.create({api:async()=>{calls++;return {columns:[],rows:'bad'};},getConnection:()=>({connected:true,generation:'g1'}),changed(){},setToast(){}});
  const tab={id:'a'};await runner.run(tab,{statements:['SELECT 1','SELECT 2'],connectionId:'pg',generation:'g1'});assert.equal(calls,1);assert.equal(runner.retainedBytes(),0);assert.match(tab.error,/invalid/i);
});
test('invalid query response contract stops queued writes and retains earlier success',async()=>{
  const variants=[r=>({...r,requestId:'not-a-query-id'}),r=>({...r,rows:[{id:{unexpected:'object'}}]}),r=>({...r,rows:[{}]}),r=>({...r,rowCount:2}),r=>({...r,durationMs:-1}),r=>({...r,truncated:'false'}),r=>({...r,updateCount:undefined}),r=>({...r,auditIncomplete:'false'}),r=>({...r,columns:['id','id']}),r=>({...r,rows:[{id:'1',extra:'x'}]})];
  for(const change of variants){let calls=0;const runner=S.create({api:async()=>++calls===1?result():change(result()),getConnection:()=>({connected:true,generation:'g1'}),changed(){},setToast(){}});const tab={id:'a'};
    await runner.run(tab,{statements:['SELECT 1','SELECT 2','DELETE FROM fixture'],connectionId:'pg',generation:'g1'});
    assert.equal(calls,2);assert.equal(tab.executions[0].status,'success');assert.equal(tab.executions[1].status,'failure');assert.equal(tab.executions[2].status,'skipped');assert.match(tab.error,/invalid.*uncertain/i);
  }
});
test('session invalidation drops late results and stops queued queries',async()=>{
  let release,calls=0;const runner=S.create({api:async()=>{calls++;return new Promise(r=>release=r);},getConnection:()=>({connected:true,generation:'g1'}),changed(){},setToast(){}});
  const tab={id:'a'};const pending=runner.run(tab,{statements:['SELECT 1','SELECT 2'],connectionId:'pg',generation:'g1'});runner.invalidate();release(result());await pending;assert.equal(calls,1);assert.equal(runner.retainedBytes(),0);assert.equal(tab.result,null);
});
