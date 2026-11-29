import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import gateway from '../chatgpt/gateway.mjs';

const key = 'a'.repeat(64);
const digest = value => createHash('sha256').update(value).digest();
const now = Date.now();
const day = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Tokyo'}).format(now);
const startsAt = day + 'T00:00:00+09:00';
const preview = {operation:'preview', apiKey:key, school:'神領校', name:'架空 太郎', startsAt};
const source = ['Code.gs', 'ScheduledDelivery.gs', 'ChatgptNonarrival.gs']
  .map(file => readFileSync(new URL('../'+file, import.meta.url), 'utf8')).join('\n');

function fixture() {
  const master = [Array(55).fill(''), Array(55).fill('')];
  master[0][7] = '校舎';
  master[0][51] = 'メールアドレス（保護者）';
  Object.assign(master[1], {0:'fake1', 1:1, 4:'架空 太郎', 7:'神領', 51:'fake@example.invalid', 52:'disabled@example.invalid'});
  const rows = [], cache = new Map(), sent = [];
  const props = new Map([
    ['STEP_NONARRIVAL_ENABLED','true'],
    ['STEP_NONARRIVAL_AUDIT_SS_ID','audit'],
    ['STEP_NONARRIVAL_KEY_'+digest(key).toString('hex'),JSON.stringify({loginId:'fake-staff',sessionToken:'fake-session',schools:['神領']})]
  ]);
  const state = {level:'2', failure:false, enabled:[true,false,true,true]};
  const audit = {
    getLastRow:()=>rows.length, appendRow:row=>rows.push(row),
    getDataRange:()=>({getValues:()=>rows}),
    getRange:(row,col)=>({setValues:([v])=>rows[row-1].splice(col-1,v.length,...v)})
  };
  const context = vm.createContext({
    ContentService:{MimeType:{JSON:'json'},createTextOutput:txt=>({setMimeType:()=>JSON.parse(txt)})},
    Utilities:{DigestAlgorithm:{},Charset:{},computeDigest:(_,v)=>Array.from(digest(v)),getUuid:randomUUID,
      formatDate:(date,zone,format)=>{
        const datePart = new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(date);
        const time = new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
        return format==='yyyy-MM-dd' ? datePart : datePart+'T'+time+':00';
      }},
    PropertiesService:{getScriptProperties:()=>({getProperty:id=>props.get(id)})},
    CacheService:{getScriptCache:()=>({put:(k,v)=>cache.set(k,v),get:k=>cache.get(k)})},
    LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
    UrlFetchApp:{fetch:(url,request)=>{
      assert.equal(JSON.parse(request.payload).systemPortalSessionToken,'fake-session');
      return {getResponseCode:()=>200,getContentText:()=>JSON.stringify({success:true,loginId:'fake-staff',permissionLevel:state.level})};
    }},
    SpreadsheetApp:{getActiveSpreadsheet:()=>({getId:()=>'delivery'}),flush(){},
      openById:id=>({getSheetByName:()=>id==='audit'?audit:{getDataRange:()=>({getValues:()=>master})}})},
    MailApp:{sendEmail:(address,subject,body)=>{
      assert.equal(rows.at(-1)[6],'処理中');
      sent.push({address,subject,body});
      if(state.failure)throw new Error('failure with private details');
    }}
  });
  vm.runInContext(source, context);
  context.getSettings_ = () => ({'メール送信方式':'MAILAPP'});
  context.getMailEnabledMap_ = () => ({fake1:state.enabled});
  const call = data => context.doPost({postData:{contents:JSON.stringify({action:'chatgptNonarrival',...data})}});
  const send = (previewId, extra={}) => call({operation:'send',apiKey:key,confirmed:true,previewId,...extra});
  return {master, rows, cache, sent, props, state, call, send, context};
}

test('preview is masked, requires confirmation and uses the existing mail transport exactly once', () => {
  const f = fixture();
  const result = f.call(preview);
  assert.equal(result.ok,true);
  assert.match(result.body,/00:00/);
  assert.deepEqual(result.recipients,['f***@example.invalid']);
  assert.equal(f.sent.length,0);
  assert.equal(f.send(result.previewId,{confirmed:false}).code,'CONFIRMATION_REQUIRED');
  const sent = f.send(result.previewId);
  assert.equal(sent.status,'ACCEPTED');
  assert.deepEqual(f.sent,[{address:'fake@example.invalid',subject:result.subject,body:result.body}]);
  f.cache.clear();
  assert.deepEqual(f.send(result.previewId),sent);
  assert.equal(f.send(f.call(preview).previewId).code,'ALREADY_PROCESSED');
  assert.equal(f.sent.length,1);
});

test('access control, campus scope and ambiguous or inactive master rows fail closed', () => {
  const f = fixture();
  assert.equal(f.call({...preview,apiKey:'b'.repeat(64)}).code,'UNAUTHORIZED');
  assert.equal(f.call({...preview,school:'大手町校'}).code,'FORBIDDEN');
  f.state.level='1';
  assert.equal(f.call(preview).code,'UNAUTHORIZED');
  f.state.level='2';
  f.master[1][1]=0;
  assert.equal(f.call(preview).code,'NO_MATCH');
  f.master[1][1]=1;
  const second=f.master[1].slice();
  second[0]='fake2';
  f.master.push(second);
  assert.equal(f.call(preview).code,'AMBIGUOUS');
  assert.equal(f.sent.length,0);
});

test('changes and expired previews are rejected, and indeterminate sends are never replayed', () => {
  const f = fixture();
  const draft=f.call(preview);
  f.state.enabled[1]=true;
  assert.equal(f.send(draft.previewId).code,'PREVIEW_CHANGED');
  f.cache.clear();
  assert.equal(f.send(draft.previewId).code,'PREVIEW_EXPIRED');
  f.state.enabled[1]=false;
  f.state.failure=true;
  const next=f.call(preview);
  const result=f.send(next.previewId);
  assert.equal(result.status,'FAILED_OR_UNKNOWN');
  assert.doesNotMatch(JSON.stringify(result),/private details|example.invalid/);
  assert.deepEqual(f.send(next.previewId),result);
  assert.equal(f.sent.length,1);
});

test('gateway requires Bearer authentication and forwards only the dedicated send fields', async t => {
  const url='https://gateway.example.invalid/send';
  const env={STEP_GAS_URL:'https://script.google.com/macros/s/fake/exec'};
  const upstream=t.mock.method(globalThis,'fetch',async (target,options)=>{
    assert.equal(target,env.STEP_GAS_URL);
    assert.deepEqual(JSON.parse(options.body),{action:'chatgptNonarrival',operation:'send',apiKey:key,confirmed:true,previewId:'fake'});
    return Response.json({ok:true,status:'ACCEPTED'});
  });
  assert.equal((await gateway.fetch(new Request(url,{method:'POST'}),env)).status,401);
  const response=await gateway.fetch(new Request(url,{method:'POST',headers:{Authorization:'Bearer '+key},
    body:JSON.stringify({confirmed:true,previewId:'fake',action:'sendSelected',studentIds:['fake2']})}),env);
  assert.equal((await response.json()).status,'ACCEPTED');
  assert.equal(upstream.mock.callCount(),1);
});

test('Postmark needs the live adapter and delegates to the same transport as ordinary delivery', () => {
  const f = fixture();
  f.props.set('POSTMARK_MC_PRODUCTION_ENABLED','true');
  assert.equal(f.call(preview).code,'SERVICE_ERROR');
  f.context.sendStepMailViaPostmarkBridge_=()=>{};
  f.context.mcPostmarkEligible_=()=>true;
  const calls=[];
  f.context.sendStepMail_=(...args)=>{
    calls.push(args);
    return {accepted:true,provider:'POSTMARK'};
  };
  const draft=f.call(preview);
  assert.equal(draft.provider,'POSTMARK');
  assert.equal(f.send(draft.previewId).status,'ACCEPTED');
  assert.equal(calls[0].length,6);
  assert.equal(calls[0][5].templateId,'mada');
});

test('OAuth keys require a live STEP session and reject a mismatched staff identity', () => {
  const f=fixture();
  const property='STEP_NONARRIVAL_KEY_'+digest(key).toString('hex');
  f.props.set(property,JSON.stringify({loginId:'fake-staff',allowOauthSession:true,schools:['神領']}));
  assert.equal(f.call(preview).code,'UNAUTHORIZED');
  assert.equal(f.call({...preview,staffSessionToken:'fake-session'}).ok,true);
  f.props.set(property,JSON.stringify({loginId:'other-staff',allowOauthSession:true,schools:['神領']}));
  assert.equal(f.call({...preview,staffSessionToken:'fake-session'}).code,'UNAUTHORIZED');
  assert.equal(f.sent.length,0);
});
