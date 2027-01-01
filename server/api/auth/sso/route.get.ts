import { providerForEmail, providerStartPath } from '../../../utils/ssoProviders'

// Which provider signs in this address, if any — so somebody typing a work
// address is offered their own organisation's button rather than having to know
// which of several is theirs.
//
// It answers only about the address it was given, and only ever with a provider
// that is already listed on the page. An endpoint that said whether an address
// had an *account* here would be a way to enumerate the people who use this
// instance. This says nothing about accounts.
export default defineEventHandler((event) => {
  const provider = providerForEmail(String(getQuery(event).email || ''), event)
  if (!provider) return { data: { provider: null } }
  return {
    data: {
      provider: { id: provider.id, kind: provider.kind, label: provider.label, start: providerStartPath(provider) }
    }
  }
})
