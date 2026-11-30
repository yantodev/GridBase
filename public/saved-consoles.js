(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.GridBaseSavedConsoles=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  function mount({api,readActive,openDocument,markSaved,setToast,deleted=()=>{},readPending=()=>null,pendingChanged=()=>{}}){
    const $=id=>document.querySelector('#'+id),path=id=>'/api/saved-consoles/'+encodeURIComponent(id);
    let epoch=0,listEpoch=0,pending=false,snapshot=null,uncertain=null,conflict=null;
    const callerIds=new Map();
    const valid=d=>d&&typeof d.id==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(d.id)&&typeof d.name==='string'&&d.name.length<=80&&typeof d.sql==='string'&&d.sql.length<=20000&&Number.isSafeInteger(d.revision)&&d.revision>0&&(d.connectionId===null||typeof d.connectionId==='string');
    const equal=(d,s)=>d.name===s.name&&d.sql===s.sql&&d.connectionId===(s.connectionId||null);
    const busy=value=>{pending=value;$('saved-submit').disabled=value;$('saved-as-new').disabled=value;$('saved-server-copy').disabled=value;$('saved-cancel').disabled=value;};
    function hide(){if(pending)return;$('saved-dialog').close();snapshot=null;conflict=null;}
    function conflicts(message){$('saved-status').textContent=message;$('saved-as-new').hidden=false;$('saved-server-copy').hidden=false;}
    function acknowledge(s,detail){markSaved(s.tabId,detail,s);uncertain=null;conflict=null;$('saved-dialog').close();setToast(detail.auditIncomplete?'Console saved; audit incomplete. Check Activity before retrying.':'Console saved.');}
    async function reconcile(e){
      const item=uncertain;if(!item)return false;
      try{const detail=await api(path(item.id));if(e!==epoch)return false;if(!valid(detail))throw new Error('Invalid saved console response.');
        if(equal(detail,item)&&detail.revision===item.expectedRevision+1){acknowledge(item,{...detail,auditIncomplete:true});return true;}
        conflict=detail;pendingChanged(item.tabId,null);uncertain=null;conflicts('Server copy differs. Local SQL is unchanged. Open a separate server copy or Save as new.');
      }catch(error){if(e!==epoch)return false;if(error.status===404){const retry={...item,reconcileRequired:false};pendingChanged(item.tabId,retry);if(snapshot?.tabId===item.tabId)snapshot.pendingSave=retry;uncertain=null;conflict=null;$('saved-status').textContent='No saved copy found. Review and Save again using the same console ID.';}else{$('saved-status').textContent='Save outcome uncertain. Retry reconciliation before another save. '+error.message;}}
      return false;
    }
    async function submit(asNew=false){
      if(pending||!snapshot)return;
      const e=epoch;busy(true);
      try{
        if(uncertain){await reconcile(e);return;}
        if(conflict&&!asNew){conflicts('Choose Open server copy or Save as new. Local SQL was kept.');return;}
        const name=$('saved-name').value.trim();if(!name||name.length>80||/[\x00-\x1f\x7f-\x9f]/.test(name)){throw new Error('Enter a name of 1–80 characters without controls.');}
        const retry=snapshot.pendingSave;
        const item={...snapshot,originalName:snapshot.name,name,id:asNew?window.crypto.randomUUID():retry?.id||snapshot.savedConsoleId||snapshot.pendingSavedId||window.crypto.randomUUID(),expectedRevision:asNew?0:retry?.expectedRevision??snapshot.savedRevision??0};
        snapshot.pendingSavedId=item.id;callerIds.set(item.tabId,item.id);
        const body={name:item.name,sql:item.sql,connectionId:item.connectionId||null,expectedRevision:item.expectedRevision};
        uncertain=item;conflict=null;pendingChanged(item.tabId,{...item,reconcileRequired:true});
        try{const reply=await api(path(item.id),{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(e!==epoch)return;
          if(!valid(reply.console)||reply.console.id!==item.id||!equal(reply.console,item)||reply.console.revision!==item.expectedRevision+1)throw new Error('Invalid save response.');
          acknowledge(item,{...reply.console,auditIncomplete:reply.auditIncomplete});
        }catch(error){if(e!==epoch)return;if(error.status===412){pendingChanged(item.tabId,null);uncertain=null;conflict={id:item.id};conflicts('Conflict: server console changed. Local SQL is unchanged. Open server copy or Save as new.');}
          else if(error.status>=400&&error.status<500){pendingChanged(item.tabId,null);uncertain=null;throw error;}
          else await reconcile(e);
        }
      }catch(error){if(e===epoch)$('saved-status').textContent=error.message;}
      finally{if(e===epoch)busy(false);}
    }
    async function save(){if(pending)return;const current=readActive();if(!current)return;
      uncertain=uncertain||readPending();
      if(uncertain&&uncertain.tabId!==current.tabId){setToast('Reconcile the previous console save before saving another.');return;}
      snapshot={...current,pendingSavedId:current.pendingSave?.id||callerIds.get(current.tabId)};$('saved-name').value=current.name;$('saved-status').textContent=uncertain?'Previous save is uncertain. Save will reconcile its exact ID.':'';$('saved-as-new').hidden=true;$('saved-server-copy').hidden=true;$('saved-dialog').showModal();$('saved-name').focus();}
    async function show(){
      if(pending)return;const e=epoch,l=++listEpoch;$('saved-list-dialog').showModal();$('saved-list-status').textContent='Loading…';$('saved-list').replaceChildren();
      try{const data=await api('/api/saved-consoles');if(e!==epoch||l!==listEpoch)return;if(!Array.isArray(data.consoles))throw new Error('Invalid console list.');
        for(const summary of data.consoles){const row=document.createElement('div'),label=document.createElement('span');label.textContent=summary.name;row.append(label);
          for(const action of ['Open','Delete']){const button=document.createElement('button');button.type='button';button.textContent=action;button.className='text-button';button.addEventListener('click',async()=>{
            if(pending)return;busy(true);try{
              if(action==='Open'){const detail=await api(path(summary.id));if(e!==epoch||l!==listEpoch)return;if(!valid(detail))throw new Error('Invalid console.');openDocument(detail);$('saved-list-dialog').close();}
              else if(window.confirm('Delete saved console “'+summary.name+'”? Open SQL drafts will be kept.')){await api(path(summary.id),{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:summary.revision})});if(e!==epoch)return;deleted(summary.id);row.hidden=true;}
            }catch(error){if(e===epoch)$('saved-list-status').textContent=error.status===412?'Console changed. Refresh the list before deleting.':error.message;}finally{if(e===epoch)busy(false);}
          });row.append(button);}$('saved-list').append(row);
        }$('saved-list-status').textContent=data.consoles.length?'':'No saved consoles. Use Save in the editor.';
      }catch(error){if(e===epoch)$('saved-list-status').textContent=error.message+' Use Refresh to retry.';}
    }
    $('saved-form').addEventListener('submit',event=>{event.preventDefault();return submit();});$('saved-as-new').addEventListener('click',()=>submit(true));
    $('saved-server-copy').addEventListener('click',async()=>{if(pending||!conflict)return;const e=epoch;busy(true);try{const detail=await api(path(conflict.id));if(e===epoch&&valid(detail)){openDocument(detail,true);$('saved-dialog').close();}}catch(error){$('saved-status').textContent=error.message;}finally{if(e===epoch)busy(false);}});
    $('saved-cancel').addEventListener('click',hide);$('saved-dialog').addEventListener('cancel',event=>{event.preventDefault();hide();});
    $('saved-list-close').addEventListener('click',()=>{listEpoch++;$('saved-list-dialog').close();});$('saved-list-dialog').addEventListener('cancel',()=>{listEpoch++;});$('saved-list-refresh').addEventListener('click',show);
    function invalidate(){epoch++;listEpoch++;pending=false;snapshot=null;uncertain=null;conflict=null;callerIds.clear();$('saved-dialog').close();$('saved-list-dialog').close();}
    return {save,show,invalidate,canClose:id=>!(pending&&snapshot?.tabId===id||uncertain?.tabId===id||readPending()?.tabId===id)};
  }
  return {mount};
});
