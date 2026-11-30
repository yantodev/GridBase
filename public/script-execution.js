(function(root,factory){
  const api=factory(typeof module==='object'&&module.exports?require('./workbench-core'):root.WorkbenchCore);
  if(typeof module==='object'&&module.exports)module.exports=api;else root.GridBaseScripts=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(C){
  'use strict';
  function validResult(r){
    if(!r||typeof r!=='object'||typeof r.requestId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.requestId)||!Array.isArray(r.columns)||!Array.isArray(r.rows))return false;
    if(r.columns.some(c=>typeof c!=='string'||!c.length)||new Set(r.columns).size!==r.columns.length||!Number.isSafeInteger(r.rowCount)||r.rowCount!==r.rows.length||!Number.isSafeInteger(r.durationMs)||r.durationMs<0||typeof r.truncated!=='boolean'||!(r.updateCount===null||Number.isSafeInteger(r.updateCount)&&r.updateCount>=0)||r.auditIncomplete!==undefined&&typeof r.auditIncomplete!=='boolean')return false;
    if(r.columns.length===0&&(r.rows.length||r.truncated)||r.columns.length>0&&r.updateCount!==null)return false;
    return r.rows.every(row=>row&&typeof row==='object'&&!Array.isArray(row)&&Object.keys(row).length===r.columns.length&&r.columns.every(c=>Object.hasOwn(row,c)&&(row[c]===null||typeof row[c]==='string')));
  }
  function create({api,getConnection,changed,setToast}) {
    const retained=new Map(),maximum=32*1024*1024;
    let epoch=0;
    const retainedBytes=()=>[...retained.values()].reduce((a,b)=>a+b,0);
    function clear(tab){if(tab.running)return;retained.delete(tab.id);tab.executions=[];tab.executionIndex=0;tab.result=null;tab.error='';tab.output='';}
    async function run(tab,{statements,connectionId,generation}) {
      if(tab.running)return;
      const queue=statements.slice(),e=epoch;if(!queue.length||queue.length>50)return;
      clear(tab);tab.running=true;tab.executions=queue.map(sql=>({sql,status:'skipped'}));tab.executionIndex=0;tab.page=1;tab.filter='';tab.sort=null;tab.dock='results';
      try {
        for(let i=0;i<queue.length;i++) {
          const entry=tab.executions[i];tab.executionIndex=i;tab.result=null;tab.error='';entry.status='running';changed(tab);
          try {
            const source=getConnection(connectionId);
            if(!generation||!source?.connected||source.generation!==generation)throw new Error('Connection changed or disconnected. Refresh before running again.');
            const result=await api('/api/query',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sql:queue[i],connectionId,expectedGeneration:generation})});
            if(e!==epoch)break;
            if(!validResult(result))throw new Error('Invalid query result. Statement outcome may be uncertain.');
            const bytes=C.resultPayloadBytes(result);
            if(retainedBytes()+bytes>maximum){entry.status='not-retained';entry.error='Statement executed, but its result was not retained (32 MiB budget). Clear old results before another run. Earlier writes may remain committed.';tab.error=entry.error;break;}
            retained.set(tab.id,(retained.get(tab.id)||0)+bytes);entry.result=result;entry.status='success';tab.result=result;
            const summary=result.columns.length?`${result.rows.length} rows returned.`:Number.isInteger(result.updateCount)&&result.updateCount>=0?`${result.updateCount} rows affected.`:'Statement completed. Affected-row count unavailable.';
            entry.output=`${result.durationMs} ms\n${summary}\n\n${queue[i]}`;tab.output=entry.output;
            if(result.auditIncomplete){entry.warning='Audit incomplete; later statements were not executed.';tab.error=entry.warning;break;}
          } catch(error){entry.status='failure';entry.error=error.message;tab.error=error.message;tab.output='Execution failed; stopped. Earlier writes may remain committed.\n'+error.message+'\n\n'+queue[i];break;}
          changed(tab);
        }
      } finally {tab.running=false;if(e===epoch){changed(tab);setToast(tab.name+' · '+tab.executions.filter(e=>e.status==='success').length+' completed, '+tab.executions.filter(e=>e.status==='skipped').length+' skipped'+(tab.error?' · stopped':'')+'.');}}
    }
    return {run,clear,retainedBytes,invalidate(){epoch++;retained.clear();}};
  }
  return {create};
});
