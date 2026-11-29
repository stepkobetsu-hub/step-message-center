import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {registerHooks} from 'node:module';

registerHooks({
  resolve(specifier,context,next) {
    if (specifier==='cloudflare:workers') {
      return {url:'data:text/javascript,export class WorkerEntrypoint {}',shortCircuit:true};
    }
    return next(specifier,context);
  }
});
globalThis.Cloudflare={compatibilityFlags:{global_fetch_strictly_public:true}};
const {default:worker}=await import('./step-oauth.mjs');

const issuer='https://step-nonarrival.stepkobetsu.workers.dev';
const portal='https://stepkobetsu-hub.github.io';
const resource=issuer+'/mcp';
const client='https://chatgpt.com/oauth/client.json';
const callback='https://chatgpt.com/connector_platform_oauth_redirect';
const session='fake-step-staff-session';
const fakeApiKey='a'.repeat(64);
const codeVerifier=randomBytes(32).toString('base64url');
const challenge=createHash('sha256').update(codeVerifier).digest('base64url');
const jsonHeaders={'Content-Type':'application/json',Accept:'application/json, text/event-stream'};

test('STEP session consent, PKCE and authenticated MCP preview/send use fixture services only',async t=>{
  let active=true;
  const calls=[];
  const values=new Map();
  const kv={
    async get(key,options) {
      const entry=values.get(key);
      return (options==='json'||options?.type==='json') && entry ? JSON.parse(entry.value) : entry?.value??null;
    },
    async put(key,value,options) { values.set(key,{value,metadata:options?.metadata}); },
    async delete(key) { values.delete(key); },
    async list({prefix=''}) {
      return {list_complete:true,keys:[...values].filter(([key])=>key.startsWith(prefix))
        .map(([name,entry])=>({name,metadata:entry.metadata}))};
    }
  };
  const env={OAUTH_KV:kv,STEP_MCP_OAUTH_ENABLED:'true',STEP_STAFF_API_KEYS:JSON.stringify({'fixture-staff':fakeApiKey}),
    STEP_GAS_URL:'https://script.google.com/macros/s/fixture/exec'};
  t.mock.method(globalThis,'fetch',async (target,init)=>{
      const request=new Request(target,init);
      const url=new URL(request.url);
      if (url.href===client) return Response.json({
        client_id:client,client_name:'Fixture ChatGPT',redirect_uris:[callback],
        token_endpoint_auth_method:'none',grant_types:['authorization_code'],response_types:['code']
      });
      if (url.hostname!=='script.google.com') return new Response(null,{status:404});
      const input=await request.json();
      if (input.action==='verifySystemPortal') {
        assert.equal(input.systemPortalSessionToken,session);
        return Response.json({success:active,loginId:'fixture-staff',permissionLevel:'2'});
      }
      assert.equal(input.apiKey,fakeApiKey);
      assert.equal(input.staffSessionToken,session);
      assert.equal(input.action,'chatgptNonarrival');
      calls.push(input.operation);
      return Response.json(input.operation==='preview'
        ? {ok:true,previewId:'fixture-preview',provider:'POSTMARK',recipients:['f***@example.invalid']}
        : {ok:true,status:'SIMULATED',emailsSent:0});
  });
  const context={waitUntil(){},passThroughOnException(){}};
  const call=(path,init)=>worker.fetch(new Request(issuer+path,{redirect:'manual',...init}),env,context);
  const unauthenticated=await call('/mcp',{method:'POST',headers:jsonHeaders,
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
  assert.equal(unauthenticated.status,401);
  assert.match(unauthenticated.headers.get('WWW-Authenticate'),/resource_metadata/);
  const discovery=await call('/.well-known/oauth-authorization-server');
  assert.equal(discovery.status,200);
  assert.ok((await discovery.json()).code_challenge_methods_supported.includes('S256'));
  const authReq=new URLSearchParams({client_id:client,redirect_uri:callback,response_type:'code',
    resource,scope:'step:nonarrival',state:'fixture-state',code_challenge:challenge,code_challenge_method:'S256'});
  const start=await call('/authorize?'+authReq);
  assert.equal(start.status,200);
  const cookie=start.headers.get('Set-Cookie').split(';')[0];
  const ticket=(await start.text()).match(/name="ticket" value="([^"]+)"/)[1];
  const launch={method:'POST',body:new URLSearchParams({ticket})};
  const noProof=await call('/authorize/start',{...launch,headers:{Origin:issuer}});
  assert.equal(noProof.status,403);
  const firstParty=await call('/authorize/start',{...launch,headers:{Origin:issuer,Cookie:cookie}});
  assert.equal(firstParty.status,303);
  const handoff=new URL(firstParty.headers.get('Location'));
  assert.equal(handoff.origin,portal);
  const consent={method:'POST',body:new URLSearchParams({session,transaction:handoff.hash.slice(1)})};
  const received=await call('/authorize/complete',{...consent,headers:{Origin:portal}});
  assert.equal(received.status,200);
  const returnPath=new URL((await received.text()).match(/href="([^"]+)"/)[1],issuer);
  const refused=await call(returnPath.pathname+returnPath.search);
  assert.equal(refused.status,403);
  const granted=await call(returnPath.pathname+returnPath.search,{headers:{Cookie:cookie}});
  assert.equal(granted.status,303,await granted.text());
  const done=new URL(granted.headers.get('Location'));
  assert.equal(done.searchParams.get('state'),'fixture-state');
  assert.equal(done.searchParams.get('iss'),issuer);
  const exchange=await call('/oauth/token',{method:'POST',body:new URLSearchParams({
    grant_type:'authorization_code',code:done.searchParams.get('code'),redirect_uri:callback,client_id:client,
    code_verifier:codeVerifier,resource
  })});
  assert.equal(exchange.status,200,await exchange.clone().text());
  const tok=await exchange.json();
  const rpc=async(name,args)=>call('/mcp',{method:'POST',headers:{...jsonHeaders,Authorization:'Bearer '+tok.access_token},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  const draft=await rpc('preview_nonarrival',{school:'架空校',name:'架空 テスト生徒',startsAt:'2026-11-29T17:00:00+09:00'});
  assert.equal((await draft.json()).result.structuredContent.provider,'POSTMARK');
  const denied=await rpc('send_nonarrival',{previewId:'fixture-preview',confirmed:false});
  assert.equal((await denied.json()).result.structuredContent.code,'CONFIRMATION_REQUIRED');
  const sent=await rpc('send_nonarrival',{previewId:'fixture-preview',confirmed:true});
  assert.equal((await sent.json()).result.structuredContent.emailsSent,0);
  active=false;
  const loggedOut=await rpc('send_nonarrival',{previewId:'fixture-preview',confirmed:true});
  assert.equal((await loggedOut.json()).result.structuredContent.code,'UNAUTHORIZED');
  assert.deepEqual(calls,['preview','send']);
});
