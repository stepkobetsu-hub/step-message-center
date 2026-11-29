import OAuthProvider from '@cloudflare/workers-oauth-provider';
import gateway from './gateway.mjs';
import {handleMcp} from './mcp.mjs';

const scope = 'step:nonarrival';
const issuer = 'https://step-nonarrival.stepkobetsu.workers.dev';
const resource = issuer + '/mcp';
const portal = 'https://stepkobetsu-hub.github.io';
const authorizePage = portal + '/step-message-center/chatgpt-consent.html?v=20261129-firstparty';
const verifyUrl = 'https://script.google.com/macros/s/AKfycbypkUc0MqZ07E7pZRglNPeRM56WbCcuWaLpRzi9bVFcPklHDxaaLC7GfzG6ozTGCbEX/exec';
const cookie = '__Host-step-mcp';
const cookieSettings = '; Secure; HttpOnly; SameSite=Lax; Path=/';
const consentTtl=900;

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

const encoder=new TextEncoder();
async function relayKey(proof,secret) {
  const material=await crypto.subtle.digest('SHA-256',encoder.encode('step-oauth-relay:'+proof+':'+secret));
  return crypto.subtle.importKey('raw',material,'AES-GCM',false,['encrypt','decrypt']);
}

async function sealSession(proof,relay,session,secret) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(relay)},
    await relayKey(proof,secret),encoder.encode(session));
  return {iv:Array.from(iv),payload:Array.from(new Uint8Array(encrypted))};
}

async function openSession(proof,relay,sealed,secret) {
  const decoded=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(sealed.iv),additionalData:encoder.encode(relay)},
    await relayKey(proof,secret),new Uint8Array(sealed.payload));
  return new TextDecoder().decode(decoded);
}

async function sealTicket(data,secret) {
  const sealed=await sealSession('consent-ticket','step-oauth-consent',JSON.stringify(data),secret);
  return btoa(String.fromCharCode(...sealed.iv,...sealed.payload)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

async function openTicket(ticket,secret) {
  try {
    const bytes=Uint8Array.from(atob(ticket.replace(/-/g,'+').replace(/_/g,'/')),char=>char.charCodeAt(0));
    const decoded=await openSession('consent-ticket','step-oauth-consent',{iv:bytes.slice(0,12),payload:bytes.slice(12)},secret);
    const data=JSON.parse(decoded);
    return data.expiresAt>Date.now()?data:null;
  } catch { return null; }
}

function hasBrowserProof(request,proof) {
  return request.headers.get('Cookie')?.split(';').some(entry=>entry.trim()===cookie+'='+proof);
}

const authorization = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!['/authorize','/authorize/start','/authorize/complete','/authorize/return'].includes(url.pathname)) return gateway.fetch(request,env);
    try {
      if (env.STEP_MCP_OAUTH_ENABLED !== 'true' || !env.STEP_STAFF_API_KEYS) return error(404);
      if (url.pathname === '/authorize' && request.method === 'GET') {
        const oauthRequest = await env.OAUTH_PROVIDER.parseAuthRequest(request);
        if (oauthRequest.clientId !== 'https://chatgpt.com/oauth/client.json' ||
            oauthRequest.redirectUri !== 'https://chatgpt.com/connector_platform_oauth_redirect' ||
            oauthRequest.resource !== resource || oauthRequest.codeChallengeMethod !== 'S256' ||
            oauthRequest.scope.length !== 1 || oauthRequest.scope[0] !== scope) return error();
        const proof=crypto.randomUUID();
        const ticket=await sealTicket({oauthRequest,proof,expiresAt:Date.now()+consentTtl*1000},env.STEP_STAFF_API_KEYS);
        return new Response('<!doctype html><html lang="ja"><meta charset="utf-8"><title>STEP への接続</title>'+
          '<main><h1>STEP スタッフ認証へ進む</h1><p>続行すると、STEP の接続承認画面を開きます。</p>'+
          '<form method="post" action="/authorize/start"><input type="hidden" name="ticket" value="'+ticket+'">'+
          '<button type="submit">STEP の承認画面へ進む</button></form></main></html>',{headers:{
          'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'strict-origin',
          'Content-Security-Policy':"default-src 'none'; form-action 'self' https://stepkobetsu-hub.github.io; frame-ancestors 'none'; base-uri 'none'",
          'Set-Cookie':cookie+'='+proof+cookieSettings+'; Max-Age='+consentTtl
        }});
      }
      if (url.pathname==='/authorize/start') {
        if (request.method!=='POST' || request.headers.get('Origin')!==issuer) return error(403,'origin');
        const ticket=(await request.formData()).get('ticket');
        if (typeof ticket!=='string' || !/^[A-Za-z0-9_-]{40,4096}$/.test(ticket)) return error(403,'invalid');
        const pending=await openTicket(ticket,env.STEP_STAFF_API_KEYS);
        if (!pending) return error(403,'expired');
        if (!hasBrowserProof(request,pending.proof)) return error(403,'session-cookie');
        const redirect=new URL(authorizePage);
        redirect.hash=ticket;
        return new Response(null,{status:303,headers:{Location:redirect.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
      }
      if (url.pathname === '/authorize/complete') {
        if (request.method !== 'POST' || request.headers.get('Origin') !== portal) return error(403,'origin');
        const body=await request.formData();
        const transaction=body.get('transaction');
        const session=body.get('session');
        if (typeof transaction!=='string' || !/^[A-Za-z0-9_-]{40,4096}$/.test(transaction) ||
            typeof session!=='string' || session.length<16 || session.length>1024) return error(403,'invalid');
        const pending=await openTicket(transaction,env.STEP_STAFF_API_KEYS);
        if (!pending) return error(403,'expired');
        const relay=crypto.randomUUID();
        const encrypted=await sealSession(pending.proof,relay,session,env.STEP_STAFF_API_KEYS);
        await env.OAUTH_KV.put('step-relay:'+relay,JSON.stringify({transaction,encrypted}),{expirationTtl:60});
        const next='/authorize/return?relay='+relay;
        return new Response('<!doctype html><html lang="ja"><meta charset="utf-8">'+
          '<meta http-equiv="refresh" content="0;url='+next+'"><title>STEP 接続を完了</title>'+
          '<main><a href="'+next+'">STEP 接続を完了する</a></main></html>',{headers:{
          'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
          'Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
        }});
      }
      if (url.pathname!=='/authorize/return' || request.method!=='GET') return error(403,'method');
      const relay=url.searchParams.get('relay') || '';
      if (!/^[a-f0-9-]{36}$/.test(relay)) return error(403,'invalid');
      const relayKey='step-relay:'+relay;
      const handoff=await env.OAUTH_KV.get(relayKey,'json');
      if (!handoff) return error(403,'expired');
      const pending=await openTicket(handoff.transaction,env.STEP_STAFF_API_KEYS);
      if (!pending) return error(403,'expired');
      if (!hasBrowserProof(request,pending.proof)) return error(403,'session-cookie');
      const oauthRequest=pending.oauthRequest;
      const session=await openSession(pending.proof,relay,handoff.encrypted,env.STEP_STAFF_API_KEYS);
      await env.OAUTH_KV.delete(relayKey);
      const staffId=await staffIdentity(session);
      if (!staffId || !staffKey(env,staffId)) return error(403,'staff');
      const grant = await env.OAUTH_PROVIDER.completeAuthorization({
        request:oauthRequest, userId:staffId, scope:[scope], metadata:{}, props:{staffId,session}
      });
      return new Response(null,{status:303,headers:{
        Location:grant.redirectTo,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
        'Set-Cookie':cookie+'='+cookieSettings+'; Max-Age=0'
      }});
    } catch { return error(); }
  }
};

const providerOptions = {
  apiRoute:'/mcp',
  apiHandler:{
    async fetch(request, env, ctx) {
      if (env.STEP_MCP_OAUTH_ENABLED !== 'true' || !env.STEP_STAFF_API_KEYS) return error(404);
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
