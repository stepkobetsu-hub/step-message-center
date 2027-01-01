
// STEP保護者LINEの欠席・遅刻・早退候補（署名確認サーバー経由のみ）
const STEP_LINE_NOTICE_LOG_='LINE欠席取込';
const STEP_LINE_MARKER_='LINE取込ID';
function stepLineHex_(bytes){return bytes.map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2)}).join('');}
function stepLineBridgeKey_(){return PropertiesService.getScriptProperties().getProperty('STEP_LINE_BRIDGE_KEY')||'';}
function stepLineBridgeValid_(provided){const p=PropertiesService.getScriptProperties(), current=stepLineBridgeKey_(), legacy=p.getProperty('STEP_LINE_BRIDGE_LEGACY')||'';return !!((current&&stepLineEqual_(provided,current))||(legacy&&stepLineEqual_(provided,legacy)));}
function stepLineEqual_(a,b){if(typeof a!=='string'||a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;}
function stepLineNormalize_(s){return String(s||'').normalize('NFKC').replace(/髙/g,'高').replace(/﨑/g,'崎').replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-0x60)).replace(/[\s　]/g,'');}
function stepLineKind_(text){
 const t=stepLineNormalize_(text), kinds=[];
 if(/欠席|お休み|休みます|休ませ|休む|休ま[せす]|おやすみ|やすみます|伺え|行けな|行かれな|参加できな/.test(t))kinds.push('欠席');
 if(/遅刻|遅れ|遅くな|間に合わ/.test(t))kinds.push('遅刻');
 if(/早退|早めに帰|早く帰|途中で帰|早迎え/.test(t))kinds.push('早退');
 // 時刻・コマ・出席の表現は確定ではなく、遅刻の可能性として扱う。
 if(!kinds.length&&/(?:出席(?!番号|簿)|参加(?!費|料)|行きます|いきます|伺います|向かいます|到着|登塾|来塾|[0-9一二三四五六七八九十]+時(?:[0-9]+分|半)?|\d{1,2}[:：]\d{2}|(?:第)?[0-9一二三四五六七八九十]+(?:(?:コマ|こま)(?:目|め)?|つ(?:目|め)|時間目))/.test(t))kinds.push('遅刻候補');
 return kinds.join('・');
}
function stepLineDay_(timestamp,text){
 const received=new Date(timestamp);
 const today=Utilities.formatDate(received,'Asia/Tokyo','yyyy-MM-dd').split('-').map(Number);
 const t=String(text||'').normalize('NFKC');
 let y=today[0],m=today[1],d=today[2],delta=/明後日|あさって/.test(t)?2:/明日|あした/.test(t)?1:/昨日|きのう/.test(t)?-1:0;
 const md=t.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/)||t.match(/(?:(\d{4})[\/-])?(\d{1,2})[\/-](\d{1,2})(?!\d)/);
 if(md){y=Number(md[1]||y);m=Number(md[2]);d=Number(md[3]);delta=0;}
 const result=new Date(Date.UTC(y,m-1,d+delta,3));
 if(md&&(result.getUTCMonth()!==m-1||result.getUTCDate()!==d))return new Date(Date.UTC(today[0],today[1]-1,today[2],3));
 return result;
}
function stepLineSafeCell_(s){return String(s||'').replace(/^[=+\-@\t\r]/,c=>"'"+c).slice(0,500);}
function stepLineProfile_(uid,channel){
 if(channel!=='main'||!/^U[0-9a-f]{32}$/i.test(uid||''))return '';
 try{
  const r=UrlFetchApp.fetch('https://api.line.me/v2/bot/profile/'+uid,{headers:{Authorization:'Bearer '+LINE_TOKEN},muteHttpExceptions:true});
  if(r.getResponseCode()===200)return String(JSON.parse(r.getContentText()).displayName||'').slice(0,100);
 }catch(e){}
 return '';
}
function stepLineRoster_(){
 try{
  const sh=SpreadsheetApp.openById('1CIJkTlYUcUkbb8jBdFc6L8D5ubTGsxwNxFv01ten-Zk').getSheetByName('☆マスタ');
  const v=sh.getDataRange().getValues(), sc=v[0].indexOf('校舎');
  if(sc<0)return [];
  return v.slice(1).filter(r=>String(r[1])==='1'&&r[0]&&r[4]).map(r=>({id:String(r[0]),name:String(r[4]),kana:String(r[5]||''),school:String(r[sc]||'').replace(/^神領$/,'神領校').replace(/^大手$/,'大手町校')}));
 }catch(e){return [];}
}
function stepLineLinkProp_(channel,senderKey,display){
 if(/^[0-9a-f]{64}$/.test(String(senderKey||'')))return 'STEP_LINE_BIND_'+channel+'_'+senderKey;
 const name=stepLineNormalize_(display);if(!name)return '';
 return 'STEP_LINE_PENDING_'+channel+'_'+stepLineHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,name,Utilities.Charset.UTF_8));
}
function stepLineLinkedIds_(channel,senderKey,display){
 const key=stepLineLinkProp_(channel,senderKey,display);if(!key)return [];
 try{const a=JSON.parse(PropertiesService.getScriptProperties().getProperty(key)||'[]');return Array.isArray(a)?a.map(String):[];}catch(e){return [];}
}
function stepLineSaveLinked_(channel,senderKey,display,id){
 const key=stepLineLinkProp_(channel,senderKey,display);if(!key)return [];
 const ids=Array.from(new Set(stepLineLinkedIds_(channel,senderKey,display).concat(String(id))));
 if(ids.length>20)throw Error('LINE mapping limit');
 PropertiesService.getScriptProperties().setProperty(key,JSON.stringify(ids));return ids;
}
function stepLineMatch_(text,display,roster,previousRows,linkedIds,pendingIds){
 const t=stepLineNormalize_(text),p=stepLineNormalize_(display);
 const keys=s=>[stepLineNormalize_(s.name),stepLineNormalize_(s.kana)].filter(k=>k.length>=3);
 const inText=roster.filter(s=>keys(s).some(k=>t.includes(k)));
 if(inText.length===1)return inText[0];
 if(inText.length>1)return null;
 const ids=Array.isArray(linkedIds)?linkedIds:[];
 if(ids.length){const active=roster.filter(s=>ids.includes(String(s.id)));return active.length===1&&ids.length===1?active[0]:null;}
 // 過去受信分は送信者IDがないため、表示名だけの仮登録から自動断定しない。
 if(Array.isArray(pendingIds)&&pendingIds.length)return null;
 const profile=roster.filter(s=>keys(s).some(k=>p===k||[k+'母',k+'父',k+'ママ',k+'パパ',k+'保護者'].includes(p)));
 if(profile.length===1)return profile[0];
 if(profile.length>1)return null;
 if(p){
  const byPast=roster.filter(s=>previousRows.some(r=>stepLineNormalize_(r[8])===p&&stepLineNormalize_(r[1])===stepLineNormalize_(s.name)));
  if(byPast.length===1)return byPast[0];
 }
 return null;
}
function stepLineLookupOriginalId_(p){
 const n=Number(p.row);if(!Number.isInteger(n)||n<2||n>200000)return {result:'error',stepLineNotice:true};
 const sh=SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_NAME);
 if(n>sh.getLastRow())return {result:'ok',stepLineNotice:true,found:false};
 const v=sh.getRange(n,1,1,16).getValues()[0], marker=String(v[15]||''), hit=marker.match(/^LINE:(main|otemachi):(\d{5,40})(?::\d{4}-\d{2}-\d{2})?$/);
 if(!hit||hit[1]!==p.channel||String(v[1]||'')!==String(p.name||'')||!(v[0] instanceof Date)||Utilities.formatDate(v[0],'Asia/Tokyo','yyyy/MM/dd H:mm:ss')+'着'!==String(p.receivedLabel||''))return {result:'ok',stepLineNotice:true,found:false};
 const log=SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(STEP_LINE_NOTICE_LOG_);
 const cell=log?log.getRange(1,1,Math.max(1,log.getLastRow()),1).createTextFinder(marker).matchEntireCell(true).findNext():null;
 const logRow=cell?cell.getRow():0, record=logRow?log.getRange(logRow,1,1,9).getValues()[0]:[];
 const displayName=String(record[3]||'');
 return {result:'ok',stepLineNotice:true,found:true,messageId:hit[2],displayName:displayName,logRow:logRow,suggestedStudentIds:stepLineLinkedIds_(p.channel,'',displayName)};
}
function stepLineAssign_(p){
 const lock=LockService.getScriptLock();if(!lock.tryLock(10000))return {result:'error',stepLineNotice:true};
 try{
  const lookup=stepLineLookupOriginalId_(p);
  if(!lookup.found||lookup.messageId!==String(p.messageId||''))return {result:'ok',stepLineNotice:true,found:false};
  const student=stepLineRoster_().find(s=>s.id===String(p.studentId||''));
  if(!student)return {result:'ok',stepLineNotice:true,found:true,assigned:false,code:'STUDENT_NOT_ACTIVE'};
  const stable=/^[0-9a-f]{64}$/.test(String(p.senderKey||''));
  const display=lookup.displayName||'';
  const ids=stepLineSaveLinked_(p.channel,stable?p.senderKey:'',display,student.id);
  const ss=SpreadsheetApp.openById(SPREADSHEET_ID),sheet=ss.getSheetByName(SHEET_NAME);
  sheet.getRange(Number(p.row),2,1,2).setValues([[stepLineSafeCell_(student.name),stepLineSafeCell_(student.school)]]);
  if(lookup.logRow){const log=ss.getSheetByName(STEP_LINE_NOTICE_LOG_);log.getRange(lookup.logRow,5).setValue(stepLineSafeCell_(student.name));log.getRange(lookup.logRow,8).setValue(stable?'スタッフ指定・送信者ID登録':display?'スタッフ指定・表示名仮登録':'スタッフ指定・今回のみ');}
  SpreadsheetApp.flush();
  return {result:'ok',stepLineNotice:true,found:true,assigned:true,studentName:student.name,school:student.school,stable:stable,pending:!stable&&!!display,linkedCount:ids.length};
 }finally{lock.releaseLock();}

}
// 1メッセージの対象日を、日付単位で保持する。通常の1日分は従来と同じID。
function stepLineDateKey_(v){return v instanceof Date&&!isNaN(v.getTime())?Utilities.formatDate(v,'Asia/Tokyo','yyyy-MM-dd'):'';}
function stepLineNoticeDates_(e){
 const allowed=['欠席','遅刻','早退','授業変更','出席・訂正','要確認'];
 const data=Array.isArray(e.aiNotices)&&e.aiNotices.length?e.aiNotices:[{kind:e.aiKind,date:e.aiDate}];
 const result=new Map();
 for(const n of data){
  if(!n||!allowed.includes(n.kind))continue;
  const key=String(n.date||''), d=/^\d{4}-\d{2}-\d{2}$/.test(key)?new Date(key+'T12:00:00+09:00'):null;
  if(!d||isNaN(d.getTime())||stepLineDateKey_(d)!==key)continue;
  const prior=result.get(key);
  result.set(key,{date:key,day:d,kind:prior&&prior.kind!==n.kind?'要確認':n.kind,ai:true});
 }
 if(result.size)return Array.from(result.values()).sort((a,b)=>a.date.localeCompare(b.date));
 const kind=allowed.includes(e.aiKind)?e.aiKind:stepLineKind_(e.text);
 if(!kind)return [];
 const day=stepLineDay_(Number(e.timestamp),e.text);
 return [{date:stepLineDateKey_(day),day:day,kind:kind,ai:allowed.includes(e.aiKind)}];
}
function stepLineIsMessageMarker_(marker,base){return marker===base||(marker.startsWith(base+':')&&/^\d{4}-\d{2}-\d{2}$/.test(marker.slice(base.length+1)));}
function stepLineReceive_(p){
 if(!stepLineBridgeValid_(p.bridgeKey))return {result:'error',stepLineNotice:true};
 if(!['main','otemachi'].includes(p.channel))return {result:'error',stepLineNotice:true};
 if(p.lookupOriginal===true)return stepLineLookupOriginalId_(p);
 if(p.assignStudent===true)return stepLineAssign_(p);
 if(!Array.isArray(p.events)||p.events.length>100)return {result:'error',stepLineNotice:true};
 const lock=LockService.getScriptLock();if(!lock.tryLock(10000))return {result:'error',stepLineNotice:true};
 try{
  const ss=SpreadsheetApp.openById(SPREADSHEET_ID),sheet=ss.getSheetByName(SHEET_NAME);
  let log=ss.getSheetByName(STEP_LINE_NOTICE_LOG_);
  if(!log){log=ss.insertSheet(STEP_LINE_NOTICE_LOG_);log.appendRow(['LINE取込ID','受信日時','公式LINE','送信者表示名','照合生徒','対象日','内容候補','照合状況','転記状態']);log.setFrozenRows(1);}
  const marker=sheet.getRange(1,16);
  if(!marker.getValue())marker.setValue(STEP_LINE_MARKER_);
  if(marker.getValue()!==STEP_LINE_MARKER_)throw Error('LINE marker column conflict');
  const prev=sheet.getDataRange().getValues(),roster=stepLineRoster_();
  const logRows=log.getDataRange().getValues();
  const known=new Map(logRows.slice(1).map((r,i)=>[String(r[0]),{row:i+2,state:r[8],date:stepLineDateKey_(r[5])}]));
  const markers=new Map(prev.slice(1).map((r,i)=>[String(r[15]||''),{row:i+2,date:stepLineDateKey_(r[3])}]).filter(r=>r[0]));
  const channelLabel=p.channel==='main'?'本体公式LINE':'大手町校公式LINE';
  let count=0;
  for(const e of p.events){
   if(!e||!['message','unsend'].includes(e.type)||!/^\d{5,40}$/.test(String(e.messageId||'')))continue;
   const base='LINE:'+p.channel+':'+e.messageId, old=known.get(base);
   if(e.type==='unsend'){
    // 1通の取消しでは日付別の全行を取り消し、再配信による復活も防止する。
    for(const [id,info] of Array.from(markers.entries()))if(stepLineIsMessageMarker_(id,base)){sheet.getRange(info.row,1,1,16).clearContent();markers.delete(id);}
    for(const [id,info] of Array.from(known.entries()))if(stepLineIsMessageMarker_(id,base)){log.getRange(info.row,2,1,8).clearContent();log.getRange(info.row,9).setValue('送信取消');known.set(id,{row:info.row,state:'送信取消',date:''});}
    if(!old){log.appendRow([base,'','','','','','','','送信取消']);known.set(base,{row:log.getLastRow(),state:'送信取消',date:''});}
    continue;
   }
   if(old&&old.state==='送信取消')continue;
   if(!Number.isFinite(Number(e.timestamp))||Number(e.timestamp)<Date.now()-7*86400000||Number(e.timestamp)>Date.now()+300000)continue;
   const notices=stepLineNoticeDates_(e);
   if(!notices.length)continue;
   // 旧版で既に転記済みの場合も同じ日付は重複させず、追加日付のみ転記。
   let baseDate=markers.get(base)?.date||old?.date||'';
   if(!markers.has(base)&&!old)baseDate=notices[0].date;
   const pending=notices.map(n=>({notice:n,id:n.date===baseDate?base:base+':'+n.date})).filter(x=>!known.has(x.id));
   if(!pending.length)continue;
   const display=p.channel==='otemachi'?String(e.displayName||'').slice(0,100):stepLineProfile_(e.userId,p.channel);
   const senderKey=/^[0-9a-f]{64}$/.test(String(e.senderKey||''))?e.senderKey:'', linkedIds=senderKey?stepLineLinkedIds_(p.channel,senderKey,''):[], pendingIds=stepLineLinkedIds_(p.channel,'',display);
   const student=stepLineMatch_(e.text,display,roster,prev,linkedIds,pendingIds);
   const received=new Date(Number(e.timestamp));
   const name=student?student.name:'公式LINE（生徒名要確認）';
   const school=student?student.school:(p.channel==='otemachi'?'大手町校':'校舎要確認');
   for(const {notice:n,id} of pending){
    if(!markers.has(id)){
     const row=[received,stepLineSafeCell_(name),stepLineSafeCell_(school),n.day,'','公式LINEチャットの受信内容を確認してください',n.kind+'（公式LINE・要確認）',channelLabel+'：'+(n.ai?'AI判定・':'')+'LINEの原文を確認してから判断してください。','','','','','','','',id];
     sheet.appendRow(row);markers.set(id,{row:sheet.getLastRow(),date:n.date});
    }
    log.appendRow([id,received,channelLabel,stepLineSafeCell_(display),stepLineSafeCell_(student?student.name:''),n.day,n.kind,student?(linkedIds.includes(student.id)?'登録済み送信者・要確認':'氏名候補一致・要確認'):(pendingIds.length?'仮登録候補あり・生徒名要確認':'生徒名要確認'),'転記済']);
    known.set(id,{row:log.getLastRow(),state:'転記済',date:n.date});count++;
   }
  }
  SpreadsheetApp.flush();
  return {result:'ok',stepLineNotice:true,count:count};
 }finally{lock.releaseLock();}
}
