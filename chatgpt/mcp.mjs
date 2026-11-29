const version = '2025-11-25';
const auth = [{ type: 'oauth2', scopes: ['step:nonarrival'] }];
const schemas = {
  preview: {
    school: { type: 'string', description: '校舎名' },
    name: { type: 'string', description: '生徒のフルネーム' },
    startsAt: { type: 'string', description: '日本時間 yyyy-MM-ddTHH:mm:00+09:00' }
  },
  send: {
    previewId: { type: 'string' },
    confirmed: { type: 'boolean', const: true }
  }
};
const definitions = [
  ['preview_nonarrival', '校舎・氏名・授業開始時刻で未到着連絡を確認します。返された本文と宛先を表示してください。', 'preview'],
  ['send_nonarrival', 'プレビュー表示後に利用者が明示承認した場合だけ、同じプレビューIDで送信します。通信失敗時に自動再送しません。', 'send']
];

function tools(test) {
  return definitions.map(([name, description, operation]) => ({
    name, description: (test ? '架空データの試験専用。 ' : '') + description,
    inputSchema: { type:'object', properties:schemas[operation], required:Object.keys(schemas[operation]), additionalProperties:false },
    annotations: { readOnlyHint:operation==='preview', destructiveHint:operation==='send', idempotentHint:true, openWorldHint:!test },
    _meta: { securitySchemes:test ? [{type:'noauth'}] : auth }
  }));
}

async function production(request, env, operation, args) {
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ') || !env.STEP_OAUTH_INTROSPECTION || !env.STEP_OAUTH_INTROSPECTION_AUTH ||
      !env.STEP_MCP_PUBLIC_URL || !env.STEP_STAFF_API_KEYS) return {ok:false, code:'UNAUTHORIZED'};
  const identity = await fetch(env.STEP_OAUTH_INTROSPECTION, {
    method:'POST', redirect:'error',
    headers:{Authorization:env.STEP_OAUTH_INTROSPECTION_AUTH},
    body:new URLSearchParams({token:authorization.slice(7), token_type_hint:'access_token'})
  });
  if (!identity.ok) return {ok:false, code:'UNAUTHORIZED'};
  const token = await identity.json();
  if (token.active!==true || token.iss!==env.STEP_OAUTH_ISSUER ||
      ![token.aud].flat().includes(env.STEP_MCP_PUBLIC_URL) || typeof token.sub!=='string' ||
      !String(token.scope||'').split(' ').includes('step:nonarrival')) return {ok:false, code:'UNAUTHORIZED'};
  const keys = JSON.parse(env.STEP_STAFF_API_KEYS);
  const key = Object.hasOwn(keys, token.sub) ? keys[token.sub] : null;
  if (typeof key!=='string' || !/^[a-f0-9]{64}$/.test(key)) return {ok:false, code:'UNAUTHORIZED'};
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(env.STEP_GAS_URL)) throw Error('Invalid Apps Script URL');
  const upstream = await fetch(env.STEP_GAS_URL, {
    method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify({...args, action:'chatgptNonarrival', operation, apiKey:key})
  });
  if (!upstream.ok) throw Error('Apps Script request failed');
  const result = await upstream.json();
  if (typeof result.ok!=='boolean') throw Error('Invalid Apps Script result');
  return result;
}

export async function handleMcp(request, env, test = false, dispatch) {
  const origin = request.headers.get('Origin');
  if (origin && origin!=='https://chatgpt.com') return new Response(null,{status:403});
  if (request.method!=='POST') return new Response(null,{status:405,headers:{Allow:'POST'}});
  let message;
  try {
    const body = await request.text();
    if (body.length>8192) return new Response(null,{status:413});
    message=JSON.parse(body);
  } catch {
    return Response.json({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}},{status:400});
  }
  if (message?.jsonrpc!=='2.0' || typeof message.method!=='string') {
    return Response.json({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid request'}},{status:400});
  }
  if (!Object.hasOwn(message,'id')) return new Response(null,{status:202});
  const reply = result => Response.json({jsonrpc:'2.0',id:message.id,result},{headers:{'Cache-Control':'no-store'}});
  if (message.method==='initialize') return reply({
    protocolVersion: ['2025-11-25','2025-06-18','2025-03-26'].includes(message.params?.protocolVersion) ? message.params.protocolVersion : version,
    capabilities:{tools:{}}, serverInfo:{name:test?'step-nonarrival-test':'step-nonarrival',version:'1.0.0'},
    instructions:'まずプレビューを表示し、利用者から明示承認を得た場合だけ送信を呼び出してください。'
  });
  if (message.method==='ping') return reply({});
  if (message.method==='tools/list') return reply({tools:tools(test)});
  if (message.method!=='tools/call') return Response.json({jsonrpc:'2.0',id:message.id,error:{code:-32601,message:'Method not found'}});
  const match=definitions.find(([name])=>name===message.params?.name);
  const input=message.params?.arguments;
  let result={ok:false,code:'INVALID_INPUT'};
  if (match && input && typeof input==='object') {
    const operation=match[2];
    const properties=schemas[operation];
    const fields=Object.keys(properties);
    if (fields.every(k=>typeof input[k]===properties[k].type && (typeof input[k]!=='string'||input[k].length<=100))) {
      if (operation==='send' && input.confirmed!==true) result={ok:false,code:'CONFIRMATION_REQUIRED'};
      else {
        const args=Object.fromEntries(fields.map(k=>[k,input[k]]));
        try { result=test ? testDelivery(operation,args) : await (dispatch ? dispatch(operation,args) : production(request,env,operation,args)); }
        catch { result={ok:false,code:'CHECK_AUDIT'}; }
      }
    }
  }
  const output={content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result,isError:!result.ok};
  if (!test && result.code==='UNAUTHORIZED' && env.STEP_MCP_PUBLIC_URL) {
    output._meta={'mcp/www_authenticate':[`Bearer resource_metadata="${new URL('/.well-known/oauth-protected-resource/mcp',env.STEP_MCP_PUBLIC_URL)}"`]};
  }
  return reply(output);
}

function testDelivery(operation, args) {
  const previewId='fixture-step-nonarrival';
  if (operation==='send') return args.previewId===previewId
    ? {ok:true, mode:'simulation', status:'SIMULATED', requestId:previewId, emailsSent:0}
    : {ok:false,code:'PREVIEW_EXPIRED'};
  if (!['架空校','神領校'].includes(args.school) || args.name!=='架空 テスト生徒') return {ok:false,code:'NO_MATCH'};
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+09:00$/.test(args.startsAt) || !Number.isFinite(Date.parse(args.startsAt))) return {ok:false,code:'INVALID_INPUT'};
  return {ok:true, mode:'simulation', previewId, school:args.school, name:'架空 テスト生徒',
    startsAt:args.startsAt, provider:'SIMULATION', recipients:['t***@example.invalid'],
    subject:'授業未到着のご連絡（試験）', body:'架空 テスト生徒さんが授業開始時刻に到着していません。'};
}
