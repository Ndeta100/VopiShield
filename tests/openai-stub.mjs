/**
 * Plays the parts of OpenAI that VopiShield uses, as strict as its
 * documentation: https://developers.openai.com/siwc/token-sharing-open-source
 */
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { exportJWK, SignJWT } from 'jose'

const PLAN = 'chatgpt.tokens.use.direct'
const FORBIDDEN = [
  ...['background', 'conversation', 'max_output_tokens', 'max_tool_calls'],
  ...['metadata', 'moderation', 'prompt', 'safety_identifier', 'temperature'],
  ...['top_p', 'truncation', 'user', 'previous_response_id'],
]

export async function startOpenAi() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  })
  const jwk = { ...(await exportJWK(publicKey)), kid: 'one', alg: 'RS256' }
  const logins = new Map()
  const stub = {
    url: '',
    /** Changes one answer: {scope, nonce, deny, expires, token, stream}. */
    next: {},
    /** What was sent to /responses. */
    requests: [],
    counts: { refresh: 0, revoke: 0, authorize: 0 },
    refresh: '',
    access: '',
    authorized: [],
    /** Answers with output items for the input of a request. */
    answer: () => [say('Hello')],
    close: () =>
      new Promise((resolve) => {
        server.close(resolve)
        // Clients keep their connections open for a while.
        server.closeAllConnections()
      }),
  }
  const issue = async (clientId, nonce, idToken = true) => {
    stub.refresh = 'refresh-' + randomUUID()
    stub.access = 'access-' + randomUUID()
    const id = await new SignJWT({ email: 'person@example.com', nonce })
      .setProtectedHeader({ alg: 'RS256', kid: 'one' })
      .setIssuer(stub.url)
      .setAudience(clientId)
      .setSubject(stub.next.subject ?? 'person-1')
      .setExpirationTime('1h')
      .sign(privateKey)
    return {
      access_token: stub.access,
      refresh_token: stub.refresh,
      ...(idToken ? { id_token: id } : {}),
      token_type: 'Bearer',
      expires_in: stub.next.expires ?? 3600,
      scope: stub.next.scope ?? `openid profile email offline_access ${PLAN}`,
    }
  }
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (data) => (text += data))
    request.on('end', () => {
      handle(request, response, text).catch((error) => {
        response.writeHead(400, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ error: { message: error.message } }))
      })
    })
  })
  async function handle(request, response, text) {
    const url = new URL(request.url, stub.url)
    const query = url.searchParams
    const json = (value, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    const demand = (ok, message) => {
      if (!ok) throw Error(message)
    }
    if (url.pathname === '/authorize') {
      stub.counts.authorize++
      stub.authorized.push(Object.fromEntries(query))
      const redirect = new URL(query.get('redirect_uri'))
      demand(redirect.hostname === '127.0.0.1', 'loopback')
      demand(redirect.pathname === '/auth/callback', 'path')
      demand(query.get('resource') === stub.url + '/v1', 'resource')
      demand(/^urn:uuid:/.test(query.get('ext_agent_host_id')), 'host')
      demand(query.get('code_challenge_method') === 'S256', 'pkce')
      demand(query.get('scope').includes(PLAN), 'scope')
      const known = query.get('client_id')
      const fresh = known === 'dynamic_agent_client'
      demand(fresh === query.has('agent_name_hint'), 'name hint')
      const client = fresh ? 'oaiapp_' + randomUUID() : known
      const code = randomUUID()
      logins.set(code, {
        client,
        redirect: redirect.href,
        challenge: query.get('code_challenge'),
        nonce: stub.next.nonce ?? query.get('nonce'),
      })
      if (stub.next.deny) redirect.searchParams.set('error', 'access_denied')
      else redirect.searchParams.set('code', code)
      if (fresh) redirect.searchParams.set('client_id', client)
      redirect.searchParams.set('state', query.get('state'))
      return response.writeHead(302, { location: redirect.href }).end()
    }
    if (url.pathname === '/keys') return json({ keys: [jwk] })
    const form = new URLSearchParams(text)
    if (url.pathname === '/token') {
      demand(form.get('resource') === stub.url + '/v1', 'resource')
      if (form.get('grant_type') === 'refresh_token') {
        stub.counts.refresh++
        if (form.get('refresh_token') !== stub.refresh)
          return json({ error: 'refresh_token_reused' }, 400)
        return json(await issue(form.get('client_id'), undefined, false))
      }
      const login = logins.get(form.get('code'))
      logins.delete(form.get('code'))
      demand(login, 'code')
      demand(form.get('client_id') === login.client, 'client')
      demand(form.get('redirect_uri') === login.redirect, 'redirect')
      const hash = createHash('sha256').update(form.get('code_verifier'))
      demand(hash.digest('base64url') === login.challenge, 'verifier')
      return json(await issue(login.client, login.nonce))
    }
    if (url.pathname === '/revoke') {
      stub.counts.revoke++
      return response.writeHead(200).end()
    }
    if (request.headers.authorization !== 'Bearer ' + stub.access)
      return json({ detail: 'Not signed in' }, 401)
    if (url.pathname === '/v1/models')
      return json({
        models: [
          { slug: 'internal', visibility: 'hide', display_name: 'No' },
          { slug: 'gpt-test', visibility: 'list', display_name: 'Test' },
        ],
      })
    demand(url.pathname === '/v1/responses', 'path')
    const body = JSON.parse(text)
    demand(body.store === false && body.stream === true, 'store and stream')
    demand(body.model === 'gpt-test', 'model')
    demand(Array.isArray(body.input), 'input')
    demand(!FORBIDDEN.some((key) => key in body), 'unsupported field')
    demand(
      body.tools.every(({ type }) => type === 'namespace'),
      'tools need a namespace',
    )
    // Every result needs its call, and every call its result.
    const ids = (type) =>
      body.input.filter((item) => item.type === type).map((i) => i.call_id)
    demand(
      ids('function_call').join() === ids('function_call_output').join(),
      'unpaired tool call',
    )
    stub.requests.push(body)
    if (stub.next.error)
      return json({ error: { code: stub.next.error } }, stub.next.status)
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (event) =>
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    for (const item of await stub.answer(body.input)) {
      const words = item.content?.[0].text.match(/\S+\s*/g) ?? []
      for (const delta of words) {
        send({ type: 'response.output_text.delta', delta })
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      send({ type: 'response.output_item.done', item })
    }
    if (stub.next.stream === 'broken') return response.end()
    if (stub.next.stream === 'limit')
      send({
        type: 'response.failed',
        response: {
          error: { code: 'subscription_sharing_usage_limit_exceeded' },
        },
      })
    else send({ type: 'response.completed', response: {} })
    response.end()
  }
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  stub.url = `http://127.0.0.1:${server.address().port}`
  stub.endpoints = {
    issuer: stub.url,
    authorize: stub.url + '/authorize',
    token: stub.url + '/token',
    revoke: stub.url + '/revoke',
    keys: stub.url + '/keys',
    api: stub.url + '/v1',
  }
  return stub
}

export const say = (text) => ({
  type: 'message',
  role: 'assistant',
  content: [{ type: 'output_text', text }],
})
export const use = (name, input) => ({
  type: 'function_call',
  namespace: 'vopishield',
  id: 'fc_' + randomUUID(),
  call_id: 'call_' + randomUUID(),
  name,
  arguments: JSON.stringify(input),
})
