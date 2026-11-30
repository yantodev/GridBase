(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./workbench-core'):root.WorkbenchCore);if(typeof module==='object'&&module.exports)module.exports=api;else root.GridBaseResultClipboard=api;})(typeof globalThis!=='undefined'?globalThis:this,function(C){
  'use strict';
  function mount({root,buttons,exportRequested,getContext,setToast,isCurrent,clipboard=globalThis.navigator?.clipboard,now=()=>Date.now()}){
    let context=null,anchor=null,focus=null,version=0,prepared=null,pending=false;
    function reset(){version++;prepared=null;context=null;anchor=null;focus=null;buttons.prepared.hidden=true;}
    function selected(){return anchor&&focus?{r0:Math.min(anchor.r,focus.r),r1:Math.max(anchor.r,focus.r),c0:Math.min(anchor.c,focus.c),c1:Math.max(anchor.c,focus.c)}:null;}
    function paint(){const range=selected();for(const cell of root.querySelectorAll('[data-cell]')){const r=Number(cell.dataset.row),c=Number(cell.dataset.col);const active=focus&&focus.r===r&&focus.c===c;cell.tabIndex=active?0:-1;cell.setAttribute('aria-selected',String(Boolean(range&&r>=range.r0&&r<=range.r1&&c>=range.c0&&c<=range.c1)));}}
    function select(r,c,extend=false){if(!context?.rows.length||!context.columns.length)return;version++;prepared=null;buttons.prepared.hidden=true;focus={r:Math.max(0,Math.min(context.rows.length-1,r)),c:Math.max(0,Math.min(context.columns.length-1,c))};if(!extend||!anchor)anchor={...focus};paint();}
    function bind(next){reset();context=next;if(next?.rows.length&&next.columns.length)select(0,0);}
    function snapshot(mode){
      const current=getContext();if(!context||!current||current.tabId!==context.tabId||current.revision!==context.revision)throw new Error('Select a current result first.');
      let range=selected();if(!range)throw new Error('Select result cells first.');
      if(mode==='allFiltered')range={r0:0,r1:current.allRows.length-1,c0:0,c1:current.columns.length-1};
      if(mode==='row')range={r0:focus.r,r1:focus.r,c0:0,c1:current.columns.length-1};
      const source=mode==='allFiltered'?current.allRows:current.rows;
      const columns=current.columns.slice(range.c0,range.c1+1),rows=source.slice(range.r0,range.r1+1).map(item=>item.row);
      const text=C.toTsv(columns,rows,{headers:mode==='headers',singleCell:mode!=='headers'&&rows.length===1&&columns.length===1});
      if(new TextEncoder().encode(text).byteLength>8*1024*1024)throw new Error('Copy exceeds 8 MiB. Narrow the selection or use an export.');
      return {tabId:current.tabId,revision:current.revision,requestId:current.requestId,version,text,count:rows.length,expires:now()+60000};
    }
    const current=s=>s&&s.version===version&&isCurrent(s);
    async function write(snapshot,fresh){
      try{if(!clipboard?.writeText)throw new Error('Clipboard API unavailable. Use a secure browser context.');await clipboard.writeText(snapshot.text);if(current(snapshot)){prepared=null;buttons.prepared.hidden=true;setToast('Copied '+snapshot.count+' row(s). Paste as plain text in spreadsheets to avoid formula interpretation.');}}
      catch(error){if(!current(snapshot))return;if(fresh){prepared=null;buttons.prepared.hidden=true;setToast('Clipboard permission denied: '+error.message);}else{prepared=snapshot;buttons.prepared.hidden=false;setToast('Clipboard permission or activation required. Click Copy prepared selection within 60 seconds.');}}
    }
    async function copy(mode){
      if(pending)return;
      if(mode==='prepared'){
        const item=prepared;if(!current(item)||now()>item.expires){prepared=null;buttons.prepared.hidden=true;setToast('Prepared selection expired or changed. Copy a new selection.');return;}
        pending=true;try{await write(item,true);}finally{pending=false;}return;
      }
      let item;try{item=snapshot(mode);}catch(error){setToast(error.message);return;}
      prepared=null;buttons.prepared.hidden=true;pending=true;
      try{await exportRequested(item.requestId,'tsv',item.count);if(current(item)&&now()<=item.expires)await write(item,false);}
      catch(error){setToast('Copy cancelled: '+error.message);}finally{pending=false;}
    }
    root.addEventListener('click',event=>{const cell=event.target.closest?.('[data-cell]');if(cell&&root.contains(cell))select(Number(cell.dataset.row),Number(cell.dataset.col),event.shiftKey);});
    root.addEventListener('keydown',event=>{
      const cell=event.target.closest?.('[data-cell]');if(!cell||!root.contains(cell))return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='c'){event.preventDefault();copy('selection');return;}
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){event.preventDefault();anchor={r:0,c:0};select(context.rows.length-1,context.columns.length-1,true);return;}
      const moves={ArrowDown:[1,0],ArrowUp:[-1,0],ArrowLeft:[0,-1],ArrowRight:[0,1]},move=moves[event.key];
      if(move){event.preventDefault();select(Number(cell.dataset.row)+move[0],Number(cell.dataset.col)+move[1],event.shiftKey);const next=[...root.querySelectorAll('[data-cell]')].find(n=>Number(n.dataset.row)===focus.r&&Number(n.dataset.col)===focus.c);next?.focus();}
    });
    for(const [mode,button]of Object.entries(buttons))button.addEventListener('click',()=>copy(mode));
    return {bind,reset,invalidate:reset,copy};
  }
  return {mount};
});
