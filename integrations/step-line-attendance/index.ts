const SUPA=Deno.env.get('SUPABASE_URL')!;
const SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GAS='https://script.google.com/macros/s/AKfycbzLgGFzZJvmXyZLT8xN61fqO2ao599f9oMA2xIZV-2es0sc9n4G0KlDX1nkKCm11PKwAQ/exec';
const enc=new TextEncoder();
const ORIGIN='https://stepkobetsu-hub.github.io';
const STAFF='https://script.google.com/macros/s/AKfycbypkUc0MqZ07E7pZRglNPeRM56WbCcuWaLpRzi9bVFcPklHDxaaLC7GfzG6ozTGCbEX/exec';
const cors={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'content-type, authorization','Vary':'Origin'};
const staffJson=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{...cors,'Content-Type':'application/json','Cache-Control':'no-store, private'}});
async function staffVerified(token:string){
 if(token.length<32||token.length>256)return false;
 const r=await fetch(STAFF,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'verifySystemPortal',systemPortalSessionToken:token}),signal:AbortSignal.timeout(12000)});
 if(!r.ok)return false;const d=await r.json();return d?.success===true&&['2','3','4'].includes(String(d.permissionLevel))&&!!d.code;
}
async function lookupSource(channel:string,input:any){
 if(!Number.isInteger(input.row)||input.row<2||input.row>200000||typeof input.name!=='string'||input.name.length>300||typeof input.receivedLabel!=='string'||input.receivedLabel.length>60)return {error:'INVALID',status:400};
 const c=await config(channel);if(!c)return {error:'UNAVAILABLE',status:503};
 const r=await fetch(GAS,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({stepLineNoticeV1:true,bridgeKey:c.bridge_key,channel,lookupOriginal:true,row:input.row,name:input.name,receivedLabel:input.receivedLabel}),signal:AbortSignal.timeout(20000)});
 const id=await r.json();if(!r.ok||id.result!=='ok'||id.stepLineNotice!==true)return {error:'UNAVAILABLE',status:502};
 if(!id.found||!/^\d{5,40}$/.test(String(id.messageId)))return {error:'NO_MATCH',status:404};
 const data=await fetch(SUPA+'/rest/v1/step_line_attendance_originals?channel=eq.'+channel+'&message_id=eq.'+id.messageId+'&select=original_text,retracted,sender_key',{headers});
 if(!data.ok)return {error:'UNAVAILABLE',status:502};
 const v=(await data.json())[0];
 if(v?.retracted)return {error:'NO_MATCH',status:404};
 return {c,id,v};
}
async function readOriginal(channel:string,input:any){
 if(!await staffVerified(String(input.systemPortalSessionToken||'')))return staffJson({ok:false,code:'LOGIN_REQUIRED'},401);
 const l=await lookupSource(channel,input);if(l.error)return staffJson({ok:false,code:l.error},l.status);
 const meta={displayName:String(l.id.displayName||''),suggestedStudentIds:Array.isArray(l.id.suggestedStudentIds)?l.id.suggestedStudentIds:[],stableSender:!!l.v?.sender_key,canAssign:true};
 if(!l.v||typeof l.v.original_text!=='string')return staffJson({ok:false,code:'NOT_STORED',...meta},404);
 return staffJson({ok:true,text:l.v.original_text,...meta});
}
async function assignStudent(channel:string,input:any){
 if(!await staffVerified(String(input.systemPortalSessionToken||'')))return staffJson({ok:false,code:'LOGIN_REQUIRED'},401);
 const studentId=String(input.studentId||'').trim();if(!/^\d{1,12}$/.test(studentId))return staffJson({ok:false,code:'INVALID'},400);
 const l=await lookupSource(channel,input);if(l.error)return staffJson({ok:false,code:l.error},l.status);
 const r=await fetch(GAS,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({stepLineNoticeV1:true,bridgeKey:l.c.bridge_key,channel,assignStudent:true,row:input.row,name:input.name,receivedLabel:input.receivedLabel,messageId:l.id.messageId,senderKey:l.v?.sender_key||'',studentId}),signal:AbortSignal.timeout(25000)});
 const a=await r.json();if(!r.ok||a.result!=='ok'||a.stepLineNotice!==true)return staffJson({ok:false,code:'UNAVAILABLE'},502);
 if(!a.found||!a.assigned)return staffJson({ok:false,code:a.code||'NO_MATCH'},409);
 return staffJson({ok:true,studentName:a.studentName,school:a.school,stable:a.stable,pending:a.pending,linkedCount:a.linkedCount});
}
async function senderKey(channel:string,uid:string){
 if(!/^U[0-9a-f]{32}$/i.test(uid||''))return '';
 const hash=await crypto.subtle.digest('SHA-256',enc.encode(channel+':'+uid));
 return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
async function saveOriginal(channel:string,e:any){
 const id=String(e.messageId||'');if(!/^\d{5,40}$/.test(id))return true;
 const timestamp=Number(e.timestamp),unsend=e.type==='unsend';
 if(!unsend&&(!Number.isFinite(timestamp)||timestamp<Date.now()-7*86400000||timestamp>Date.now()+300000))return true;
 const row={channel,message_id:id,received_at:new Date(Number.isFinite(timestamp)?timestamp:Date.now()).toISOString(),original_text:unsend?null:String(e.originalText||''),retracted:unsend,sender_key:unsend?null:(e.senderKey||null)};
 const r=await fetch(SUPA+'/rest/v1/step_line_attendance_originals?on_conflict=channel,message_id',{method:'POST',headers:{...headers,Prefer:unsend?'resolution=merge-duplicates,return=minimal':'resolution=ignore-duplicates,return=minimal'},body:JSON.stringify(row)});
 return r.ok;
}
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
const eq=(a:string,b:string)=>{if(a.length!==b.length)return false;let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0};
const headers={'apikey':SERVICE,'Authorization':'Bearer '+SERVICE,'Content-Type':'application/json'};
async function config(channel:string){const r=await fetch(SUPA+'/rest/v1/step_line_attendance_config?channel=eq.'+channel+'&select=channel_secret,bridge_key,profile_token',{headers});if(!r.ok)throw Error('config read');const a=await r.json();return a[0]||null;}
async function profile(uid:string,token:string){if(!token||!/^U[0-9a-f]{32}$/i.test(uid||''))return '';try{const r=await fetch('https://api.line.me/v2/bot/profile/'+encodeURIComponent(uid),{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(5000)});if(!r.ok)return '';const p=await r.json();return String(p.displayName||'').slice(0,100)}catch{return ''}}
async function verify(body:string,signature:string,secret:string){
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const mac=await crypto.subtle.sign('HMAC',key,enc.encode(body));
 return eq(btoa(String.fromCharCode(...new Uint8Array(mac))),signature);
}
function candidate(text:string){
 const t=text.normalize('NFKC').replace(/\s+/g,'');
 return /欠席|お休み|休みます|休ませ|休む|休ま[せす]|おやすみ|やすみます|伺え|行けな|行かれな|参加できな|遅刻|遅れ|遅くな|間に合わ|早退|早めに帰|早く帰|途中で帰|早迎え|(?:出席(?!番号|簿)|参加(?!費|料)|行きます|いきます|伺います|向かいます|到着|登塾|来塾|[0-9一二三四五六七八九十]+時(?:[0-9]+分|半)?|\d{1,2}[:：]\d{2}|(?:第)?[0-9一二三四五六七八九十]+(?:(?:コマ|こま)(?:目|め)?|つ(?:目|め)|時間目))/.test(t);
}
Deno.serve(async(req)=>{
 try{
  const u=new URL(req.url);
  if(['original','assignStudent'].includes(u.searchParams.get('action')||'')){
   if(req.headers.get('origin')!==ORIGIN)return staffJson({ok:false},403);
   if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
   if(req.method!=='POST')return staffJson({ok:false},405);
   const channel=u.searchParams.get('channel')||'main';if(!['main','otemachi'].includes(channel))return staffJson({ok:false},400);
   try{const raw=await req.text();if(raw.length>5000)return staffJson({ok:false},413);const input=JSON.parse(raw);return u.searchParams.get('action')==='assignStudent'?await assignStudent(channel,input):await readOriginal(channel,input);}catch{return staffJson({ok:false,code:'UNAVAILABLE'},503);}
  }
  if(req.method==='GET')return json({ok:true,service:'step-line-attendance-v1'});
  if(req.method!=='POST')return json({ok:false},405);
  const url=new URL(req.url), channel=url.searchParams.get('channel')||'main';
  if(url.searchParams.has('action'))return json({ok:false},404);
  if(!['main','otemachi'].includes(channel))return json({ok:false},400);
  const raw=await req.text();if(raw.length>500000)return json({ok:false},413);
  const c=await config(channel);
  if(!c)return json({ok:false,configured:false},503);
  if(!await verify(raw,req.headers.get('x-line-signature')||'',c.channel_secret))return json({ok:false},401);
  let data;try{data=JSON.parse(raw)}catch{return json({ok:false},400)}
  if(!Array.isArray(data.events))return json({ok:false},400);
  const events=[];
  for(const e of data.events){
   if(e.source?.type!=='user')continue;
   if(e.type==='message'&&e.message?.type==='text'&&typeof e.message.text==='string'&&candidate(e.message.text)){
    events.push({type:'message',eventId:e.webhookEventId,messageId:e.message.id,userId:e.source.userId,timestamp:e.timestamp,text:e.message.text.slice(0,2000),originalText:e.message.text,senderKey:await senderKey(channel,e.source.userId),displayName:channel==='otemachi'?await profile(e.source.userId,c.profile_token):undefined});
   }else if(e.type==='unsend'&&e.unsend?.messageId){
    events.push({type:'unsend',eventId:e.webhookEventId,messageId:e.unsend.messageId,userId:e.source.userId,timestamp:e.timestamp});
   }
  }
  if(!events.length)return json({ok:true,received:0});
  let originalsOK=true;
  for(const e of events){try{if(!await saveOriginal(channel,e))originalsOK=false;}catch{originalsOK=false;}}
  const safeEvents=events.map(({originalText,...e}:any)=>e);
  const response=await fetch(GAS,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({stepLineNoticeV1:true,bridgeKey:c.bridge_key,channel,events:safeEvents}),signal:AbortSignal.timeout(25000)});
  let result;try{result=await response.json()}catch{return json({ok:false},502)}
  if(!response.ok||result?.result!=='ok'||result?.stepLineNotice!==true)return json({ok:false},502);
  return originalsOK?json({ok:true,received:events.length}):json({ok:false,received:events.length},503);
 }catch{return json({ok:false},503)}
});