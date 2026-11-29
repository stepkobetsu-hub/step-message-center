import { handleMcp } from './mcp.mjs';

const actions = new Map([['/preview', 'preview'], ['/send', 'send']]);

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/mcp-test' && env.STEP_MCP_TEST_ENABLED === 'true') {
      return handleMcp(request, env, true);
    }
    if (pathname === '/mcp' && env.STEP_MCP_ENABLED === 'true') {
      return handleMcp(request, env);
    }
    if (pathname === '/.well-known/oauth-protected-resource/mcp' && env.STEP_MCP_ENABLED === 'true' &&
        env.STEP_MCP_PUBLIC_URL && env.STEP_OAUTH_ISSUER && request.method === 'GET') {
      return Response.json({
        resource: env.STEP_MCP_PUBLIC_URL,
        authorization_servers: [env.STEP_OAUTH_ISSUER],
        scopes_supported: ['step:nonarrival'],
        bearer_methods_supported: ['header']
      });
    }
    const operation = actions.get(pathname);
    if (!operation || request.method !== 'POST') return Response.json({code: 'NOT_FOUND'}, {status: 404});
    const apiKey = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('Authorization') || '')?.[1];
    if (!apiKey) return Response.json({code: 'UNAUTHORIZED'}, {status: 401});
    let fields;
    try {
      const body = await request.text();
      if (body.length > 4096) throw new Error();
      const input = JSON.parse(body);
      fields = operation === 'preview'
        ? {school: input.school, name: input.name, startsAt: input.startsAt}
        : {previewId: input.previewId, confirmed: input.confirmed};
    } catch {
      return Response.json({code: 'INVALID_INPUT'}, {status: 400});
    }
    try {
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(env.STEP_GAS_URL)) throw new Error();
      const upstream = await fetch(env.STEP_GAS_URL, {
        method: 'POST',
        headers: {'Content-Type': 'text/plain;charset=utf-8'},
        body: JSON.stringify({...fields, action: 'chatgptNonarrival', operation, apiKey})
      });
      if (!upstream.ok) throw new Error();
      const result = await upstream.json();
      if (typeof result.ok !== 'boolean') throw new Error();
      return Response.json(result, {headers: {'Cache-Control': 'no-store'}, status: result.code === 'UNAUTHORIZED' ? 401 : 200});
    } catch {
      return Response.json({ok: false, code: 'CHECK_AUDIT', message: '応答を確認できません。送信操作の場合は監査ログを確認してください。'},
        {headers: {'Cache-Control': 'no-store'}, status: 502});
    }
  }
};
