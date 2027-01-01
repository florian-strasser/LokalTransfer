import { listProviders, providerStartPath } from '../../../utils/ssoProviders'

// What the sign-in page needs: which providers this instance offers, what to
// call each, and where its button goes. An endpoint rather than public runtime
// config, because the providers are named at runtime.
//
// Unauthenticated by necessity: it is read by the page people sign in on. It
// carries no issuer, no client id and no secret — only what has to be on a
// button. The e-mail domains are not returned either: they would let anyone
// enumerate which organisations use this instance.
export default defineEventHandler((event) => {
  const providers = listProviders(event)
  return {
    data: {
      providers: providers.map(provider => ({
        id: provider.id,
        kind: provider.kind,
        label: provider.label,
        start: providerStartPath(provider)
      })),
      // Whether typing an address can route somebody to their own provider.
      routing: providers.some(provider => provider.domains.length > 0)
    }
  }
})
