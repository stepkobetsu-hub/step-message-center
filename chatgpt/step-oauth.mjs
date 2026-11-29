import OAuthProvider from '@cloudflare/workers-oauth-provider';
import gateway from './gateway.mjs';
import {handleMcp} from './mcp.mjs';

const scope = 'step:nonarrival';
const issuer = 'https://step-nonarrival.stepkobetsu.workers.dev';
const resource = issuer + '/mcp';
const portal = 'https://stepkobetsu-hub.github.io';
const authorizePage = portal + '/step-message-center/chatgpt-consent.html?v=20261129-origin';
const verifyUrl = 'https://script.google.com/macros/s/AKfycbypkUc0MqZ07E7pZRglNPeRM56WbCcuWaLpRzi9bVFcPklHDxaaLC7GfzG6ozTGCbEX/exec';
const cookie = '__Host-step-mcp';

function error(status = 403, reason = 'oauth') {
  return new Response('STEP 認証または接続権限を確認してください。 ('+reason+')', {
    status, headers:{'Content-Type':'text/plain;charset=utf-8','Cache-Control':'no-store'}
  });
}

async function staffIdentity(session) {
  if (typeof session !== 'string' || session.length < 16 || session.length > 1024) return null;
  const verified = await fetch(verifyUrl, {
    method:'POST', headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify({action:'verifySystemPortal',systemPortalSessionToken:session})
  });
  if (!verified.ok) return null;
  const data = await verified.json();
  const id = String(data.loginId || data.code || '').trim();
  return data.success === true && id && ['2','3','4'].includes(String(data.permissionLevel).trim()) ? id : null;
}

function staffKey(env, id) {
  const keys = JSON.parse(env.STEP_STAFF_API_KEYS || '{}');
  const key = Object.hasOwn(keys, id) ? keys[id] : null;
  return typeof key === 'string' && /^[a-f0-9]{64}$/.test(key) ? key : null;
}

const authorization = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!['/authorize','/authorize/complete'].includes(url.pathname)) return gateway.fetch(request,env);
    try {
      if (env.STEP_MCP_OAUTH_ENABLED !== 'true') return error(404);
      if (url.pathname === '/authorize' && request.method === 'GET') {
        const oauthRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
        if (oauthRequest.clientId !== 'https://chatgpt.com/oauth/client.json' ||
            oauthRequest.redirectUri !== 'https://chatgpt.com/connector_platform_oauth_redirect' ||
            oauthRequest.resource !== resource || oauthRequest.codeChallengeMethod !== 'S256' ||
            oauthRequest.scope.length !== 1 || oauthRequest.scope[0] !== scope) return error();
        const transaction = crypto.randomUUID();
        await env.OAUTH_KV.put('step-consent:'+transaction,JSON.stringify(oauthRequest),{expirationTtl:300});
        const redirect = new URL(authorizePage);
        redirect.hash = transaction;
        return new Response(null,{status:303,headers:{
          Location:redirect.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
          'Set-Cookie':cookie+'='+transaction+'; Secure; HttpOnly; SameSite=None; Path=/; Max-Age=300'
        }});
      }
      if (request.method !== 'POST' || request.headers.get('Origin') !== portal) return error(403,'origin');
      const body = await request.formData();
      const transaction = body.get('transaction');
      const bound = request.headers.get('Cookie')?.split(';').map(x=>x.trim()).includes(cookie+'='+transaction);
      if (typeof transaction !== 'string' || !/^[a-f0-9-]{36}$/.test(transaction) || !bound) return error(403,'session-cookie');
      const key = 'step-consent:'+transaction;
      const oauthRequest = await env.OAUTH_KV.get(key,'json');
      if (!oauthRequest) return error(403,'expired');
      const session=body.get('session');
      const staffId=await staffIdentity(session);
      if (!staffId || !staffKey(env,staffId)) return error(403,'staff');
      await env.OAUTH_KV.delete(key);
      const grant = await env.OAUTH_PROVIDER.completeAuthorization({
        request:oauthRequest, userId:staffId, scope:[scope], metadata:{}, props:{staffId,session}
      });
      return new Response(null,{status:303,headers:{
        Location:grant.redirectTo,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
        'Set-Cookie':cookie+'=; Secure; HttpOnly; SameSite=None; Path=/; Max-Age=0'
      }});
    } catch { return error(); }
  }
};

const providerOptions = {
  apiRoute:'/mcp',
  apiHandler:{
    async fetch(request, env, ctx) {
      if (env.STEP_MCP_OAUTH_ENABLED !== 'true') return error(404);
      return handleMcp(request, env, false, async (operation,args) => {
        if (!ctx.auth.scope.includes(scope) || !ctx.props?.staffId ||
            ctx.props.staffId !== await staffIdentity(ctx.props.session)) return {ok:false,code:'UNAUTHORIZED'};
        const apiKey=staffKey(env,ctx.props.staffId);
        if (!apiKey) return {ok:false,code:'UNAUTHORIZED'};
        if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(env.STEP_GAS_URL)) return {ok:false,code:'SERVICE_ERROR'};
        const response=await fetch(env.STEP_GAS_URL,{
          method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
          body:JSON.stringify({...args,action:'chatgptNonarrival',operation,apiKey,staffSessionToken:ctx.props.session})
        });
        return response.ok ? response.json() : {ok:false,code:'CHECK_AUDIT'};
      });
    }
  },
  defaultHandler:authorization,
  authorizeEndpoint:'/authorize',
  tokenEndpoint:'/oauth/token',
  scopesSupported:[scope],
  requiredScopes:[scope],
  resourceMetadata:{resource,authorization_servers:[issuer]},
  clientIdMetadataDocumentEnabled:true,
  accessTokenTTL:900,
  refreshTokenTTL:0
};

let provider;
export default {
  fetch(request, env, context) {
    if (env.STEP_MCP_OAUTH_ENABLED !== 'true') return gateway.fetch(request, env);
    provider ??= new OAuthProvider(providerOptions);
    return provider.fetch(request, env, context);
  }
};
