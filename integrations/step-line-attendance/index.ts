const SUPA=Deno.env.get('SUPABASE_URL')!;
const SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const GAS='https://script.google.com/macros/s/AKfycbzLgGFzZJvmXyZLT8xN61fqO2ao599f9oMA2xIZV-2es0sc9n4G0KlDX1nkKCm11PKwAQ/exec';
const enc=new TextEncoder();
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
 return /欠席|お休み|休みます|休ませ|休む|休ま[せす]|おやすみ|やすみます|伺え|行けな|行かれな|参加できな|遅刻|遅れ|遅くな|間に合わ|早退|早めに帰|早く帰|途中で帰|早迎え/.test(t);
}
Deno.serve(async(req)=>{
 try{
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
    events.push({type:'message',eventId:e.webhookEventId,messageId:e.message.id,userId:e.source.userId,timestamp:e.timestamp,text:e.message.text.slice(0,2000),displayName:channel==='otemachi'?await profile(e.source.userId,c.profile_token):undefined});
   }else if(e.type==='unsend'&&e.unsend?.messageId){
    events.push({type:'unsend',eventId:e.webhookEventId,messageId:e.unsend.messageId,userId:e.source.userId,timestamp:e.timestamp});
   }
  }
  if(!events.length)return json({ok:true,received:0});
  const response=await fetch(GAS,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({stepLineNoticeV1:true,bridgeKey:c.bridge_key,channel,events}),signal:AbortSignal.timeout(25000)});
  let result;try{result=await response.json()}catch{return json({ok:false},502)}
  if(!response.ok||result?.result!=='ok'||result?.stepLineNotice!==true)return json({ok:false},502);
  return json({ok:true,received:events.length});
 }catch{return json({ok:false},503)}
});