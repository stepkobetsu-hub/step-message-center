import assert from 'node:assert/strict';
import test from 'node:test';
import gateway from '../chatgpt/gateway.mjs';

const fake = {school:'架空校',name:'架空 テスト生徒',startsAt:'2026-11-29T17:00:00+09:00'};
const env = {STEP_MCP_TEST_ENABLED:'true'};
function rpc(method, params, route='/mcp-test', config=env, headers={}) {
  return gateway.fetch(new Request('https://worker.example.invalid'+route,{
    method:'POST', headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...headers},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})
  }),config);
}
async function result(...args) { return (await (await rpc(...args)).json()).result; }
const call = (name,args) => ({name, arguments:args});

test('fixture supports MCP discovery, isolated preview and explicit simulated sending', async t => {
  const outbound=t.mock.method(globalThis,'fetch',()=>{throw new Error('Outbound calls are prohibited in simulation');});
  const init = await result('initialize',{protocolVersion:'2025-11-25'});
  assert.equal(init.protocolVersion,'2025-11-25');
  const {tools}=await result('tools/list');
  assert.equal(tools.length,2);
  assert.equal(tools[1].annotations.readOnlyHint,false);
  const preview = await result('tools/call',call('preview_nonarrival',fake));
  assert.equal(preview.structuredContent.mode,'simulation');
  assert.deepEqual(preview.structuredContent.recipients,['t***@example.invalid']);
  const denied = await result('tools/call',call('send_nonarrival',{previewId:preview.structuredContent.previewId,confirmed:false}));
  assert.equal(denied.structuredContent.code,'CONFIRMATION_REQUIRED');
  const approved = await result('tools/call',call('send_nonarrival',{previewId:preview.structuredContent.previewId,confirmed:true}));
  assert.equal(approved.structuredContent.status,'SIMULATED');
  assert.equal(approved.structuredContent.emailsSent,0);
  assert.equal(outbound.mock.callCount(),0);
});

test('production is disabled by default and never falls through to the fixture', async () => {
  assert.equal((await rpc('tools/list',{},'/mcp')).status,404);
  const config={STEP_MCP_ENABLED:'true',STEP_MCP_PUBLIC_URL:'https://worker.example.invalid/mcp'};
  const denied=await result('tools/call',call('preview_nonarrival',fake),'/mcp',config);
  assert.equal(denied.structuredContent.code,'UNAUTHORIZED');
  assert.match(denied._meta['mcp/www_authenticate'][0],/oauth-protected-resource/);
  assert.equal((await rpc('tools/list',{},'/mcp-test',env,{Origin:'https://untrusted.example.invalid'})).status,403);
});

test('OAuth scopes and verified subject are required before delegating to the existing Apps Script API', async t => {
  const config={STEP_MCP_ENABLED:'true',STEP_MCP_PUBLIC_URL:'https://worker.example.invalid/mcp',
    STEP_OAUTH_ISSUER:'https://issuer.example.invalid',STEP_OAUTH_INTROSPECTION:'https://issuer.example.invalid/introspect',
    STEP_OAUTH_INTROSPECTION_AUTH:'Basic test',STEP_STAFF_API_KEYS:JSON.stringify({'step:test':'a'.repeat(64)}),
    STEP_GAS_URL:'https://script.google.com/macros/s/fake/exec'};
  const identity={active:true,iss:config.STEP_OAUTH_ISSUER,aud:config.STEP_MCP_PUBLIC_URL,sub:'step:test',scope:'step:nonarrival'};
  const upstream=t.mock.method(globalThis,'fetch',async (target,options)=>{
    if(target===config.STEP_OAUTH_INTROSPECTION) return Response.json(identity);
    assert.equal(target,config.STEP_GAS_URL);
    assert.deepEqual(JSON.parse(options.body),{...fake,action:'chatgptNonarrival',operation:'preview',apiKey:'a'.repeat(64)});
    return Response.json({ok:true,provider:'POSTMARK'});
  });
  const args=['tools/call',call('preview_nonarrival',fake),'/mcp',config,{Authorization:'Bearer fake'}];
  assert.equal((await result(...args)).structuredContent.provider,'POSTMARK');
  identity.scope='other';
  assert.equal((await result(...args)).structuredContent.code,'UNAUTHORIZED');
  assert.equal(upstream.mock.callCount(),3);
});
