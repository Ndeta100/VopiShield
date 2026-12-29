import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from 'jose'
import { z } from 'zod'
import type { SecretFile } from './secret-file'

/** https://developers.openai.com/siwc/token-sharing-open-source/sign-in */
export const OPENAI = {
  issuer: 'https://auth.openai.com',
  authorize: 'https://auth.openai.com/api/accounts/authorize',
  token: 'https://auth.openai.com/api/accounts/oauth/token',
  revoke: 'https://auth.openai.com/api/accounts/oauth/revoke',
  keys: 'https://auth.openai.com/.well-known/jwks.json',
  api: 'https://api.openai.com/v1',
}
export type Endpoints = typeof OPENAI

const PLAN_SCOPE = 'chatgpt.tokens.use.direct'
const SCOPES = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`
/** Only the port of this address may change between sign-ins. */
const CALLBACK = '/auth/callback'
const SIGN_IN_TIMEOUT_MS = 5 * 60_000
const REQUEST_TIMEOUT_MS = 30_000
/** Renews early, so that a token cannot run out during a request. */
const RENEW_BEFORE_MS = 5 * 60_000
/** Refresh errors after which only a new sign-in helps. */
const ENDED = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
])

export const accountSchema = z.object({
  /** Names this computer for OpenAI. Random, and not a secret. */
  hostId: z.string(),
  clientId: z.string().optional(),
  subject: z.string().optional(),
  email: z.string().default(''),
  tokens: z
    .object({
      id: z.string(),
      access: z.string(),
      refresh: z.string(),
      expires: z.number(),
    })
    .optional(),
})
export type Account = z.infer<typeof accountSchema>

const tokenReply = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  id_token: z.string().optional(),
  expires_in: z.number(),
  scope: z.string().optional(),
})

export class AccountError extends Error {
  constructor(
    readonly reason:
      'declined' | 'no-plan' | 'timeout' | 'other' | 'ended' | 'failed',
  ) {
    super(reason)
  }
}

interface Dependencies {
  file: Pick<SecretFile<Account>, 'read' | 'write'>
  fetch: typeof fetch
  openBrowser(url: string): Promise<void>
  endpoints?: Endpoints
}

const base64url = (data: Buffer) => data.toString('base64url')
const page = (text: string) =>
  `<!doctype html><meta charset="utf-8"><title>VopiShield</title>
  <body style="font:600 20px Segoe UI,sans-serif;display:grid;place-items:center;height:90vh;background:#080a14;color:#f4f6fd">${text}</body>`

/** Signs in with ChatGPT and keeps the tokens fresh. */
export class ChatGptAccount {
  readonly #deps: Dependencies
  readonly #endpoints: Endpoints
  #account: Account
  #refreshing: Promise<string> | null = null
  #cancel: (() => void) | null = null
  #saving: Promise<void> = Promise.resolve()

  private constructor(deps: Dependencies, account: Account) {
    this.#deps = deps
    this.#endpoints = deps.endpoints ?? OPENAI
    this.#account = account
  }

  static async open(deps: Dependencies): Promise<ChatGptAccount> {
    const account = await deps.file.read()
    return new ChatGptAccount(
      deps,
      account ?? { hostId: 'urn:uuid:' + randomUUID(), email: '' },
    )
  }

  get signedIn(): boolean {
    return this.#account.tokens !== undefined
  }
  get email(): string {
    return this.#account.email
  }

  /**
   * Signs in to the account used before, or to another one when `other` is set.
   * Resolves to true the first time an account is used here.
   */
  async signIn(other = false): Promise<boolean> {
    this.cancel()
    // The same name must be used again after a failed attempt.
    await this.#save(this.#account)
    // OpenAI ties each registration to one account.
    const { hostId, clientId, subject, email, tokens }: Account = other
      ? { hostId: this.#account.hostId, email: '' }
      : this.#account
    const state = base64url(randomBytes(32))
    const nonce = base64url(randomBytes(32))
    const verifier = base64url(randomBytes(48))
    const callback = await this.#listen(state)
    const { redirect } = callback
    const query = new URLSearchParams({
      client_id: clientId ?? 'dynamic_agent_client',
      ...(clientId ? {} : { agent_name_hint: 'VopiShield' }),
      ext_agent_host_id: hostId,
      ...(clientId && tokens ? { id_token_hint: tokens.id } : {}),
      ...(clientId && email ? { login_hint: email } : {}),
      response_type: 'code',
      redirect_uri: redirect,
      scope: SCOPES,
      resource: this.#endpoints.api,
      state,
      nonce,
      code_challenge_method: 'S256',
      code_challenge: base64url(createHash('sha256').update(verifier).digest()),
    })
    try {
      await this.#deps.openBrowser(`${this.#endpoints.authorize}?${query}`)
    } catch {
      this.cancel()
    }
    const answer = await callback.answer
    const issued = answer.get('client_id') ?? clientId
    const code = answer.get('code')
    // A known account must not be swapped for another registration.
    if (!issued || !code || (clientId && issued !== clientId))
      throw new AccountError('failed')
    const reply = await this.#request({
      grant_type: 'authorization_code',
      client_id: issued,
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
      resource: this.#endpoints.api,
    })
    if (!reply.id_token) throw new AccountError('failed')
    const person = await this.#verify(reply.id_token, issued, nonce)
    if (subject && subject !== person.sub) throw new AccountError('other')
    const allowed = (reply.scope ?? '').split(' ').includes(PLAN_SCOPE)
    await this.#save({
      hostId,
      clientId: issued,
      subject: person.sub,
      email: person.email,
      ...(allowed
        ? {
            tokens: {
              id: reply.id_token,
              access: reply.access_token,
              refresh: reply.refresh_token,
              expires: Date.now() + reply.expires_in * 1000,
            },
          }
        : {}),
    })
    if (!allowed) throw new AccountError('no-plan')
    return clientId === undefined
  }

  /** Gives up waiting for the browser. */
  cancel(): void {
    this.#cancel?.()
  }

  /** Resolves to false when OpenAI could not be told. */
  async signOut(): Promise<boolean> {
    const { tokens, clientId, hostId, subject, email } = this.#account
    // The registration stays, so that signing in again does not add another.
    await this.#save({ hostId, clientId, subject, email })
    if (!tokens || !clientId) return true
    try {
      const { ok } = await this.#deps.fetch(this.#endpoints.revoke, {
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        body: new URLSearchParams({
          token: tokens.refresh,
          token_type_hint: 'refresh_token',
          client_id: clientId,
        }),
      })
      return ok
    } catch {
      return false
    }
  }

  /** A token that is valid now, and not the one OpenAI just rejected. */
  async accessToken(rejected?: string): Promise<string> {
    const { tokens } = this.#account
    if (!tokens) throw new AccountError('ended')
    const fresh = tokens.expires - Date.now() > RENEW_BEFORE_MS
    if (fresh && tokens.access !== rejected) return tokens.access
    // Each refresh token works once, so two calls must share one renewal.
    this.#refreshing ??= this.#refresh(tokens).finally(() => {
      this.#refreshing = null
    })
    return this.#refreshing
  }

  async #refresh(tokens: NonNullable<Account['tokens']>): Promise<string> {
    const account = this.#account
    const reply = await this.#request({
      grant_type: 'refresh_token',
      client_id: account.clientId ?? '',
      refresh_token: tokens.refresh,
      resource: this.#endpoints.api,
    }).catch(async (error: unknown) => {
      if (error instanceof AccountError && error.reason === 'ended')
        await this.#save({ ...account, tokens: undefined })
      throw error
    })
    // The user signed out in the meantime.
    if (this.#account !== account) throw new AccountError('ended')
    await this.#save({
      ...account,
      tokens: {
        id: reply.id_token ?? tokens.id,
        access: reply.access_token,
        refresh: reply.refresh_token,
        expires: Date.now() + reply.expires_in * 1000,
      },
    })
    return reply.access_token
  }

  async #request(fields: Record<string, string>) {
    const response = await this.#deps
      .fetch(this.#endpoints.token, {
        method: 'POST',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        body: new URLSearchParams(fields),
      })
      .catch(() => {
        throw new AccountError('failed')
      })
    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const { error } = (body ?? {}) as { error?: unknown }
      const code =
        typeof error === 'object'
          ? (error as { code?: unknown } | null)?.code
          : error
      throw new AccountError(ENDED.has(String(code)) ? 'ended' : 'failed')
    }
    const parsed = tokenReply.safeParse(body)
    if (!parsed.success) throw new AccountError('failed')
    return parsed.data
  }

  async #verify(token: string, audience: string, nonce: string) {
    try {
      const response = await this.#deps.fetch(this.#endpoints.keys, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      const keys = createLocalJWKSet((await response.json()) as JSONWebKeySet)
      const { payload } = await jwtVerify(token, keys, {
        issuer: this.#endpoints.issuer,
        audience,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp', 'nonce'],
      })
      if (payload['nonce'] !== nonce) throw new Error('Wrong nonce')
      const email = payload['email']
      return {
        sub: String(payload.sub),
        email: typeof email === 'string' ? email : '',
      }
    } catch {
      throw new AccountError('failed')
    }
  }

  /** Waits on this computer only for the browser to come back. */
  async #listen(state: string) {
    let finish!: (query: URLSearchParams) => void
    let fail!: (error: AccountError) => void
    const answer = new Promise<URLSearchParams>((resolve, reject) => {
      finish = resolve
      fail = reject
    })
    // The listener can fail before anyone waits for the answer.
    answer.catch(() => {})
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      const { searchParams: query } = url
      // Other programs may knock too. Only the real answer knows the state.
      if (url.pathname !== CALLBACK || query.get('state') !== state)
        return response.writeHead(404).end()
      const declined = query.has('error')
      response
        .writeHead(200, { 'content-type': 'text/html', connection: 'close' })
        .end(
          page(
            declined
              ? 'Not signed in. You can close this tab.'
              : 'Done. You can close this tab and go back to VopiShield.',
          ),
        )
      if (declined) fail(new AccountError('declined'))
      else finish(query)
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', () => reject(new AccountError('failed')))
      server.listen(0, '127.0.0.1', resolve)
    })
    const timer = setTimeout(
      () => fail(new AccountError('timeout')),
      SIGN_IN_TIMEOUT_MS,
    )
    const cancel = () => fail(new AccountError('declined'))
    this.#cancel = cancel
    void answer
      .catch(() => {})
      .finally(() => {
        clearTimeout(timer)
        server.close()
        if (this.#cancel === cancel) this.#cancel = null
      })
    const { port } = server.address() as AddressInfo
    return { redirect: `http://127.0.0.1:${port}${CALLBACK}`, answer }
  }

  /** In order: an older write must never replace a newer one. */
  #save(account: Account): Promise<void> {
    this.#account = account
    const write = () => this.#deps.file.write(account)
    this.#saving = this.#saving.then(write, write)
    return this.#saving
  }
}
