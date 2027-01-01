<template>
  <!-- The documentation's layout, to the letter: this is a page of the same
       manual, with the same sidebar beside it. As in LokalBoards. -->
  <main
    role="main"
    class="container pt-30 pb-10 sm:pb-14"
  >
    <div class="flex flex-col gap-10 md:flex-row md:items-start md:gap-12">
      <DocsNav />
      <ContentWrapper>
        <div class="wysiwyg">
          <h1>Changelog</h1>
          <p>
            Every release of LokalTransfer, newest first. This is the
            repository's own <code>CHANGELOG.md</code> — the same file the source
            ships with, rendered here rather than copied, so the two cannot drift
            apart.
          </p>
        </div>
        <ContentRenderer
          v-if="doc"
          :value="doc"
          class="wysiwyg changelog-copy mt-10"
        />
      </ContentWrapper>
    </div>
  </main>
</template>

<script setup lang="ts">
const { data: raw } = await useAsyncData('changelog', () =>
  queryCollection('changelog').first())

// The file opens with its own "# Changelog", which would stand as a second
// heading under the page's. The page keeps its own, with the sentence beneath it,
// and drops the file's.
//
// An entry can be several paragraphs under one bullet, and the parser flattens
// those into one run of text with `br` between them — no CSS can put the space
// back, since a browser ignores every box property on a `<br>`. Splitting the
// list item's children on those breaks and wrapping each run in a paragraph
// restores what the Markdown said, before anything is rendered. As LokalBoards'
// changelog page does.
type Node = string | [string, Record<string, unknown>, ...Node[]]

const asParagraphs = (node: Node): Node => {
  if (!Array.isArray(node)) return node
  const [tag, props, ...children] = node
  const walked = children.map(asParagraphs)
  if (tag !== 'li') return [tag, props, ...walked]

  const runs: Node[][] = [[]]
  for (const child of walked) {
    if (Array.isArray(child) && child[0] === 'br') runs.push([])
    else runs[runs.length - 1]!.push(child)
  }
  const kept = runs.filter(run => run.length)
  if (kept.length < 2) return [tag, props, ...walked]
  return [tag, props, ...kept.map(run => ['p', {}, ...run] as Node)]
}

const doc = computed(() => {
  const value = raw.value as { body?: { value?: Node[] } } | null | undefined
  if (!value?.body?.value) return value
  return {
    ...value,
    body: {
      ...value.body,
      value: value.body.value
        .filter(node => !(Array.isArray(node) && node[0] === 'h1'))
        .map(asParagraphs)
    }
  }
})

if (!raw.value) {
  throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
}

usePageMeta({
  title: 'Changelog',
  description: 'Every release of LokalTransfer, with what changed in each and why.'
})
</script>
