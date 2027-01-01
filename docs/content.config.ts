import { defineContentConfig, defineCollection } from '@nuxt/content'

export default defineContentConfig({
  collections: {
    // `content` holds the legal pages. They are served at /privacy-policy and
    // /site-notice by real page components, so their content paths deliberately
    // do not match their routes.
    content: defineCollection({ type: 'page', source: 'legal/*.md' }),
    docs: defineCollection({ type: 'page', source: 'docs/*.md' }),
    api: defineCollection({ type: 'page', source: 'api/*.md' }),
    // Not written for this site: the repository's own CHANGELOG.md, reached
    // through a symlink in `content/` so the page and the file cannot disagree.
    // As in LokalBoards. Pointing the collection's `cwd` at the repository root
    // instead would have the dev server's watcher walk node_modules and .output
    // above this directory until it runs out of file handles.
    changelog: defineCollection({ type: 'page', source: 'changelog.md' })
  }
})
