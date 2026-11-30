(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WorkbenchCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const KEYWORDS = new Set(('SELECT FROM WHERE GROUP BY ORDER HAVING LIMIT OFFSET JOIN LEFT RIGHT INNER OUTER FULL CROSS ON AS AND OR NOT NULL IS IN LIKE BETWEEN DISTINCT WITH UNION ALL CASE WHEN THEN ELSE END ASC DESC CREATE TABLE VIEW IF EXISTS INSERT INTO VALUES UPDATE SET DELETE MERGE USING MATCHED ALTER ADD DROP TRUNCATE SHOW DESCRIBE EXPLAIN TRUE FALSE OVER PARTITION COUNT SUM AVG MIN MAX CURRENT_DATE CURRENT_DATABASE').split(' '));
  function tokens(sql,databaseType='postgresql') {
    const out = [];
    for (let i=0; i<sql.length;) {
      const start=i, char=sql[i];
      let kind='symbol',valid=true;
      if (sql.startsWith('--',i)) { kind='comment'; i+=2;while(i<sql.length && !/[\r\n]/.test(sql[i]))i++; }
      else if (sql.startsWith('/*',i)) { kind='comment'; const end=sql.indexOf('*/',i+2);valid=end>=0;i=end<0?sql.length:end+2; }
      else if (databaseType==='postgresql' && char==='$' && (i===0||!/[\w$@]/.test(sql[i-1])) && /^\$(?:[a-zA-Z_][\w]*)?\$/.test(sql.slice(i))) {
        kind='string'; const delimiter=sql.slice(i).match(/^\$(?:[a-zA-Z_][\w]*)?\$/)[0];
        const end=sql.indexOf(delimiter,i+delimiter.length);valid=end>=0;i=end<0?sql.length:end+delimiter.length;
      }
      else if (char === "'" || char === '"' || char === '`') {
        kind=char==='`'?'identifier':'string'; i++;valid=false;
        while(i<sql.length) {
          if(sql[i]==='\\' && char!=='`') {i=Math.min(sql.length,i+2);continue;}
          if(sql[i]===char) {if(sql[i+1]===char){i+=2;continue;}i++;valid=true;break;} i++;
        }
      } else if (/\s/.test(char)) {kind='space'; while(i<sql.length && /\s/.test(sql[i]))i++;}
      else if (/[a-zA-Z_]/.test(char)) {kind='word';while(i<sql.length && /[\w$]/.test(sql[i]))i++;}
      else if (/\d/.test(char)) {kind='number';while(i<sql.length && /[\d.]/.test(sql[i]))i++;}
      else i++;
      out.push({kind,text:sql.slice(start,i),start,end:i,valid});
    }
    return out;
  }
  function statementRanges(sql,databaseType='postgresql') {
    const out=[];let start=0,hasCode=false;
    for(const token of tokens(sql,databaseType)) {
      if(token.kind!=='space' && token.kind!=='comment' && token.text!==';')hasCode=true;
      if(token.kind==='symbol' && token.text===';') {
        if(hasCode)out.push({start,end:token.end});start=token.end;hasCode=false;
      }
    }
    if(hasCode)out.push({start,end:sql.length});
    return out;
  }
  function executionSql(sql,start=0,end=start) {
    if(start!==end && sql.slice(start,end).trim())return sql.slice(start,end).trim();
    const ranges=statementRanges(sql);
    const current=ranges.find(r=>start>=r.start && start<r.end) || ranges.find(r=>r.start>=start) || ranges.at(-1);
    return current?sql.slice(current.start,current.end).trim():'';
  }
  function toggleLineComments(sql,start=0,end=start) {
    start=Math.max(0,Math.min(sql.length,start));end=Math.max(start,Math.min(sql.length,end));
    const lines=[];let offset=0;
    for(const match of sql.matchAll(/\r\n|\r|\n/g)){lines.push({start:offset,end:match.index,next:match.index+match[0].length});offset=match.index+match[0].length;}
    lines.push({start:offset,end:sql.length,next:sql.length});
    const lineAt=position=>lines.findIndex((line,index)=>position<line.next||index===lines.length-1);
    const selected=lines.slice(lineAt(start),lineAt(end>start?end-1:end)+1);
    const nonblank=selected.filter(line=>/\S/.test(sql.slice(line.start,line.end)));
    if(!nonblank.length&&start!==end)return null;
    const targets=nonblank.length?nonblank:selected;
    const uncomment=nonblank.length>0&&nonblank.every(line=>/^[ \t]*--/.test(sql.slice(line.start,line.end)));
    const edits=targets.map(line=>{
      const text=sql.slice(line.start,line.end),at=line.start+text.match(/^[ \t]*/)[0].length;
      return {at,end:uncomment?at+2+(sql[at+2]===' '?1:0):at,text:uncomment?'':'-- '};
    });
    const first=selected[0].start,last=selected.at(-1).end;
    let text='',cursor=first;
    for(const edit of edits){text+=sql.slice(cursor,edit.at)+edit.text;cursor=edit.end;}
    text+=sql.slice(cursor,last);
    const map=position=>{
      let delta=0;
      for(const edit of edits){if(position<edit.at)break;if(position<=edit.end)return edit.at+delta+edit.text.length;delta+=edit.text.length-(edit.end-edit.at);}
      return position+delta;
    };
    return {start:first,end:last,text,selectionStart:map(start),selectionEnd:map(end)};
  }
  function executionPlan(sql,start=0,end=start,databaseType='postgresql') {
    if(typeof sql!=='string'||sql.length>20000||sql.includes('\0'))throw new Error('SQL maximum is 20,000 characters.');
    const selected=start!==end,text=selected?sql.slice(start,end):sql;
    if(tokens(text,databaseType).some(t=>!t.valid))throw new Error('Unterminated SQL quote or comment.');
    const ranges=statementRanges(text,databaseType);
    let plan;
    if(!selected) {
      const current=ranges.find(r=>start>=r.start&&start<r.end)||ranges.find(r=>r.start>=start)||ranges.at(-1);
      plan=current?[text.slice(current.start,current.end).trim()]:[];
    } else {
      if(ranges.length>50)throw new Error('Select at most 50 statements.');
      plan=ranges.map(r=>text.slice(r.start,r.end).trim());
    }
    for(const statement of plan){
      const code=tokens(statement,databaseType).map(t=>t.kind==='comment'?' ':t.kind==='string'||t.kind==='identifier'?'?'.repeat(t.text.length):t.text).join('');
      if(!/^(select|with|show|describe|desc|explain|create|insert|update|delete|merge|alter|drop|truncate)\b/i.test(code.trim()))throw new Error('Unsupported SQL command in selection.');
      if(/(^|[\r\n])\s*!/.test(code))throw new Error('Unsupported client command in selection.');
    }
    return plan;
  }
  function mutationOperations(sql,databaseType='postgresql') {
    const code=tokens(sql,databaseType).filter(t=>t.kind!=='space' && t.kind!=='comment');
    const word=i=>code[i]?.kind==='word'?code[i].text.toUpperCase():'';
    const pairs=new Map(),stack=[],operations=new Set();
    code.forEach((t,i)=>{
      if(t.kind==='symbol' && t.text==='(')stack.push(i);
      else if(t.kind==='symbol' && t.text===')' && stack.length)pairs.set(stack.pop(),i);
    });
    function scan(start,end) {
      const command=word(start);
      if(command==='EXPLAIN') {
        let i=start+1,analyze=false;
        if(pairs.has(i)) {
          const close=pairs.get(i);
          for(let j=i+1;j<close;j++)if(/^(ANALYZE|ANALYSE)$/.test(word(j)))analyze=!/^(FALSE|OFF|0)$/i.test(code[j+1]?.text || '');
          i=close+1;
        } else {
          while(i<end && !/^(SELECT|WITH|INSERT|UPDATE|DELETE|MERGE)$/.test(word(i))) {
            if(/^(ANALYZE|ANALYSE)$/.test(word(i)))analyze=true;
            i++;
          }
        }
        if(analyze)scan(i,end);
        return;
      }
      if(command==='UPDATE' || command==='DELETE')operations.add(command);
      if(command!=='WITH')return;
      let i=start+1;
      if(word(i)==='RECURSIVE')i++;
      while(i<end) {
        i++; // CTE name (possibly quoted).
        if(pairs.has(i))i=pairs.get(i)+1; // Optional column list.
        if(word(i)!=='AS')return;
        i++;
        if(word(i)==='NOT')i++;
        if(word(i)==='MATERIALIZED')i++;
        if(!pairs.has(i))return;
        const close=pairs.get(i);scan(i+1,close);i=close+1;
        // Recursive CTE decorations precede the next CTE or main command.
        if(word(i)==='SEARCH') {
          while(i<end && word(i)!=='SET')i++;
          i+=2; // SET generated_order_column.
        }
        if(word(i)==='CYCLE') {
          while(i<end && word(i)!=='USING')i++;
          i+=2; // USING generated_path_column.
        }
        if(code[i]?.text!==',')break;
        i++;
      }
      scan(i,end);
    }
    let start=0;
    for(let i=0;i<=code.length;i++)if(i===code.length || code[i].kind==='symbol' && code[i].text===';') {scan(start,i);start=i+1;}
    return [...operations];
  }
  function escapeHtml(value) {return String(value).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function highlightSql(sql) {
    return tokens(sql).map(t=>{
      const kind=t.kind==='word' && KEYWORDS.has(t.text.toUpperCase())?'keyword':t.kind;
      const value=escapeHtml(t.text);
      return ['keyword','string','comment','number','identifier'].includes(kind)?`<span class="sql-${kind}">${value}</span>`:value;
    }).join('');
  }
  function formatSql(sql) {
    let out='',pendingSpace=false;
    const lineWords=new Set(['SELECT','FROM','WHERE','HAVING','LIMIT','UNION','JOIN','LEFT','RIGHT','INNER','OUTER','GROUP','ORDER','VALUES','SET']);
    for(const t of tokens(sql)) {
      if(t.kind==='space'){pendingSpace=true;continue;}
      const word=t.kind==='word'?t.text.toUpperCase():'';
      if(lineWords.has(word) && out.trim())out=out.trimEnd()+'\n';
      else if(pendingSpace && out && !out.endsWith('\n'))out+=' ';
      out+=t.kind==='word' && KEYWORDS.has(word)?word:t.text;
      if(t.kind==='comment' && t.text.startsWith('--'))out+='\n';
      pendingSpace=false;
    }
    return out.trim();
  }
  function quoteIdentifier(value,databaseType='hive'){
    const quote=databaseType==='postgresql'?'"':'`';
    return quote+String(value).replaceAll(quote,quote+quote)+quote;
  }
  function qualifiedTable(namespace,table,databaseType='hive'){
    const parts=databaseType==='hive'?['s3tables',namespace,table]:[namespace,table];
    return parts.map(value=>quoteIdentifier(value,databaseType)).join('.');
  }
  function tableSql(namespace,table,databaseType='hive'){return `SELECT * FROM ${qualifiedTable(namespace,table,databaseType)} LIMIT 50;`;}
  let sequence=0;
  function newTab(name='Console',sql='') {return {id:'sql-'+Date.now().toString(36)+'-'+(++sequence),name,sql};}
  function restoreDrafts(raw) {
    try {
      const data=JSON.parse(raw),seen=new Set();
      const tabs=(Array.isArray(data?.tabs)?data.tabs:[]).filter(t=>{
        if(!t || typeof t.id!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(t.id) || seen.has(t.id) || typeof t.sql!=='string' || t.sql.length>20000)return false;
        seen.add(t.id);return true;
      }).slice(0,20).map(t=>({id:t.id,name:typeof t.name==='string'&&t.name.trim()?t.name.slice(0,80):'Console',sql:t.sql,
        ...(typeof t.connectionId==='string' && (t.connectionId==='' || /^[a-zA-Z0-9_-]{1,100}$/.test(t.connectionId))?{connectionId:t.connectionId}:{}),
        ...savedMetadata(t),
        ...pendingSaveMetadata(t),
        ...(t.source && typeof t.source.namespace==='string' && typeof t.source.table==='string'?{source:{namespace:t.source.namespace,table:t.source.table}}:{})}));
      if(tabs.length)return {tabs,activeId:tabs.some(t=>t.id===data.activeId)?data.activeId:tabs[0].id};
    }catch{/* Corrupt or unavailable storage starts a clean console. */}
    const tab=newTab('Console 1', 'SELECT CURRENT_DATE AS today;');
    return {tabs:[tab],activeId:tab.id};
  }
  function savedSnapshot(tab){return {name:tab.name,sql:tab.sql,connectionId:tab.connectionId||null};}
  function savedMetadata(tab){
    const s=tab.savedSnapshot;
    return typeof tab.savedConsoleId==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(tab.savedConsoleId)&&Number.isSafeInteger(tab.savedRevision)&&tab.savedRevision>0&&s&&typeof s.name==='string'&&s.name.length<=80&&typeof s.sql==='string'&&s.sql.length<=20000&&(s.connectionId===null||typeof s.connectionId==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(s.connectionId))
      ?{savedConsoleId:tab.savedConsoleId,savedRevision:tab.savedRevision,savedSnapshot:savedSnapshot(s)}:{};
  }
  function savedDirty(tab){return Boolean(tab.savedConsoleId)&&JSON.stringify(savedSnapshot(tab))!==JSON.stringify(tab.savedSnapshot);}
  function pendingSaveMetadata(tab){
    const p=tab.pendingSave,id=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v);
    return p&&id(p.id)&&typeof p.name==='string'&&p.name.length>0&&p.name.length<=80&&typeof p.originalName==='string'&&p.originalName.length<=80&&typeof p.sql==='string'&&p.sql.length<=20000&&(p.connectionId===null||id(p.connectionId))&&Number.isSafeInteger(p.expectedRevision)&&p.expectedRevision>=0&&typeof p.reconcileRequired==='boolean'
      ?{pendingSave:{id:p.id,tabId:tab.id,name:p.name,originalName:p.originalName,sql:p.sql,connectionId:p.connectionId,expectedRevision:p.expectedRevision,reconcileRequired:p.reconcileRequired}}:{};
  }
  function serializeDrafts(state){return JSON.stringify({activeId:state.activeId,tabs:state.tabs.map(t=>({id:t.id,name:t.name,sql:t.sql,...savedMetadata(t),...pendingSaveMetadata(t),...(typeof t.connectionId==='string'?{connectionId:t.connectionId}:{}),...(t.source?{source:t.source}:{})}))});}
  function compareValues(a,b) {
    if(a==null)return b==null?0:1;
    if(b==null)return -1;
    const av=String(a),bv=String(b),decimal=/^([+-]?)(\d+)(?:\.(\d*))?$/;
    const am=av.match(decimal),bm=bv.match(decimal);
    if(am && bm) {
      const ai=am[2].replace(/^0+/, '')||'0',bi=bm[2].replace(/^0+/, '')||'0';
      const af=(am[3]||'').replace(/0+$/, ''),bf=(bm[3]||'').replace(/0+$/, '');
      const an=am[1]==='-'&&(ai!=='0'||af!==''),bn=bm[1]==='-'&&(bi!=='0'||bf!=='');
      if(an!==bn)return an?-1:1;
      const width=Math.max(af.length,bf.length);
      const order=ai.length-bi.length || ai.localeCompare(bi) || af.padEnd(width,'0').localeCompare(bf.padEnd(width,'0'));
      return an?-order:order;
    }
    return av.localeCompare(bv,'en',{numeric:true,sensitivity:'base'});
  }
  function viewRows(result,filter='',sort=null) {
    const needle=filter.toLocaleLowerCase();
    const rows=result.rows.map((row,index)=>({row,index})).filter(({row})=>!needle || result.columns.some(c=>String(row[c]??'NULL').toLocaleLowerCase().includes(needle)));
    if(sort)rows.sort((a,b)=>{
      const av=a.row[sort.column],bv=b.row[sort.column];
      const order=compareValues(av,bv);
      return order*sort.direction || a.index-b.index;
    });
    return rows;
  }
  function formatDetailValue(value) {
    const text=value==null?'NULL':String(value),json=text.trim();
    if(!json.startsWith('{') && !json.startsWith('['))return text;
    try { JSON.parse(text); } catch { return text; }
    // Format original tokens: parsing and reserializing would round large numbers
    // and could drop duplicate keys or reorder numeric object keys.
    const parts=json.match(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:]+/g);
    const out=[];let depth=0;
    const newline=()=>out.push('\n','  '.repeat(depth));
    parts.forEach((part,index)=>{
      if(part==='{' || part==='[') {
        out.push(part);depth++;
        if(parts[index+1]!=='}' && parts[index+1]!==']')newline();
      } else if(part==='}' || part===']') {
        depth--;
        if(parts[index-1]!=='{' && parts[index-1]!=='[')newline();
        out.push(part);
      } else if(part===',') {out.push(part);newline();}
      else if(part===':')out.push(': ');
      else out.push(part);
    });
    return out.join('');
  }
  function toCsv(columns,rows) {
    const cell=v=>{const s=v==null?'':String(v);return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
    return [columns,...rows.map(r=>columns.map(c=>r[c]))].map(r=>r.map(cell).join(',')).join('\r\n');
  }
  function resultPayloadBytes(result){return new TextEncoder().encode(JSON.stringify(result)).byteLength;}
  function toTsv(columns,rows,{headers=false,singleCell=false}={}){
    const value=v=>v==null?'NULL':String(v);
    if(singleCell&&rows.length===1&&columns.length===1&&!headers)return value(rows[0][columns[0]]);
    const cell=v=>{const s=value(v);return /[\t\r\n"]/.test(s)?'"'+s.replaceAll('"','""')+'"':s;};
    return [...(headers?[columns]:[]),...rows.map(row=>columns.map(c=>row[c]))].map(row=>row.map(cell).join('\t')).join('\r\n');
  }
  return {tokens,statementRanges,executionSql,toggleLineComments,executionPlan,mutationOperations,escapeHtml,highlightSql,formatSql,quoteIdentifier,qualifiedTable,tableSql,newTab,restoreDrafts,serializeDrafts,savedSnapshot,savedDirty,viewRows,formatDetailValue,toCsv,toTsv,resultPayloadBytes,KEYWORDS};
});
