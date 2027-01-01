// The two content menus, in the shape both the sidebar and the small-screen menu
// want them. Shared rather than queried twice: the `useAsyncData` keys match in
// both callers, so the data is fetched once and reused.
//
// Everything here runs synchronously. A composable that awaits and then calls
// `useRoute()` loses the Nuxt context on the way, so the waiting is left to the
// caller: `await ready` in a `<script setup>`, where Nuxt keeps the context
// across the await.
export const useDocsNavigation = () => {
  const route = useRoute()

  // Neither menu is alphabetical. Both read in the order you would meet them —
  // install, send something, receive something, then the options — rather than
  // opening on "API keys". The numeric prefixes on the files carry that order
  // and are stripped from the paths.
  const docs = useAsyncData('nav-docs', () => queryCollectionNavigation('docs'))
  const api = useAsyncData('nav-api', () => queryCollectionNavigation('api'))

  const sections = computed(() => [
    {
      title: 'Documentation',
      to: '/docs',
      items: docs.data.value?.[0]?.children ?? []
    },
    {
      title: 'API reference',
      to: '/api',
      items: api.data.value?.[0]?.children ?? []
    },
    // A page rather than a menu: it has no children, and the sidebar renders it
    // as a heading that is its own link.
    {
      title: 'Changelog',
      to: '/changelog',
      items: []
    }
  ])

  // The content paths and the router's disagree about trailing slashes, so they
  // are compared without one.
  const trim = (path: string) => path.replace(/\/+$/, '') || '/'
  const isCurrent = (path: string) => trim(path) === trim(route.path)

  const inDocs = computed(() => /^\/(docs|api|changelog)(\/|$)/.test(route.path))

  // Awaited by the caller so the menus are in the server-rendered HTML rather
  // than appearing after hydration.
  const ready = Promise.all([docs, api])

  return { sections, isCurrent, inDocs, ready }
}
