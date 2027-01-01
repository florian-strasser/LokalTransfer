<script setup lang="ts">
import { KeyRound, Mail, MailCheck, User } from '@lucide/vue'

definePageMeta({ layout: 'blank' })

const { t } = useI18n()
const route = useRoute()
const { fetchSession } = useAuth()
const { apiErrorMessage } = useApiError()

useSeoMeta({ title: t('login.title') })

// Two ways in, side by side: staff sign in with a password, outside contacts ask
// for a one-time link. There is no third tab for signing up — accounts only
// exist because an administrator created them, which is what stops strangers
// putting files on the server.
const tab = ref<'member' | 'guest'>('member')

const email = ref('')
const password = ref('')
const guestEmail = ref('')

const loading = ref(false)
const errorMessage = ref<string | null>(null)
const linkSent = ref(false)

// Set once the password was right and the account asks for a code as well: the
// form gives way to the code (see TwoFactorCode).
const awaitingCode = ref(false)

// --- Single sign-on ----------------------------------------------------------
// Which identity providers this instance offers, asked of the server so the
// buttons render with the page rather than appearing a moment later.
interface SsoProvider { id: string, kind: 'oidc' | 'saml', label: string, start: string }
const { data: sso } = await useFetch<{ data: { providers: SsoProvider[], routing: boolean } }>('/api/auth/sso/config')
const providers = computed(() => sso.value?.data.providers ?? [])

// The SSO endpoints have nowhere to report to but this page: they are visited by
// a redirect, not a fetch, so a failure comes back as a query parameter and is
// shown here like any other sign-in failure.
onMounted(async () => {
  const reason = String(route.query.sso_error || '')
  if (!reason) return
  const key = `sso.errors.${reason}`
  errorMessage.value = t(key) === key ? t('common.unknownError') : t(key)
  // Cleared from the URL, so a reload does not repeat it.
  await navigateTo('/', { replace: true })
})

// Where several providers each say which e-mail domains they sign in, typing an
// address offers the right one first. The lookup says nothing about whether an
// account exists — only which provider handles that domain.
const routed = ref<SsoProvider | null>(null)
let routeTimer: ReturnType<typeof setTimeout> | undefined

watch(email, (value) => {
  if (!sso.value?.data.routing) return
  clearTimeout(routeTimer)
  routed.value = null
  if (!value.includes('@')) return
  routeTimer = setTimeout(async () => {
    try {
      const answer = await $fetch<{ data: { provider: SsoProvider | null } }>('/api/auth/sso/route', { query: { email: value } })
      routed.value = answer.data.provider
    } catch {
      routed.value = null
    }
  }, 400)
})

onBeforeUnmount(() => clearTimeout(routeTimer))

async function finishSignIn() {
  // Force a refetch: the cached session state is "signed out" at this point.
  const user = await fetchSession(true)

  // Honour the destination the guard captured, but only if it's a path on this
  // site — an absolute URL here would be an open redirect.
  const redirect = String(route.query.redirect || '')
  const safeRedirect = redirect.startsWith('/') && !redirect.startsWith('//') ? redirect : null

  await navigateTo(safeRedirect || (user?.type === 'guest' ? '/send' : '/dashboard'))
}

// Back to the password, which a new code needs.
function startOver() {
  awaitingCode.value = false
  password.value = ''
}

async function signIn() {
  loading.value = true
  errorMessage.value = null

  try {
    const answer = await $fetch<{ data?: { twoFactor?: boolean } }>('/api/auth/sign-in', {
      method: 'POST',
      body: { email: email.value, password: password.value }
    })

    if (answer?.data?.twoFactor) {
      awaitingCode.value = true
      return
    }

    await finishSignIn()
  } catch (error) {
    errorMessage.value = apiErrorMessage(error, 'login.errors')
  } finally {
    loading.value = false
  }
}

async function requestMagicLink() {
  loading.value = true
  errorMessage.value = null

  try {
    await $fetch('/api/auth/magic-link/request', {
      method: 'POST',
      body: { email: guestEmail.value }
    })
    // Shown whether or not the address is on file — the endpoint deliberately
    // gives the same answer either way, and the UI must not undo that.
    linkSent.value = true
  } catch (error) {
    errorMessage.value = apiErrorMessage(error, 'login.errors')
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div>
    <AppBackground />

    <!-- Nothing above the card: the sign-in form is the entire page, centred by
         the blank layout. The logo and tagline that used to sit here pushed it
         off-centre and told anyone who found the URL what software the server
         runs — which is the same reason there is no header. -->
    <div class="mx-auto max-w-md">
      <ContentBox translucent>
        <div class="space-y-6">
          <SegmentedControl
            v-model="tab"
            :items="[
              { label: t('login.tabMember'), value: 'member', icon: User },
              { label: t('login.tabGuest'), value: 'guest', icon: Mail }
            ]"
          />

          <TwoFactorCode
            v-if="tab === 'member' && awaitingCode"
            :email="email"
            @done="finishSignIn"
            @back="startOver"
          />

          <form
            v-else-if="tab === 'member'"
            class="space-y-4"
            @submit.prevent="signIn"
          >
            <FormField :label="t('common.email')">
              <input
                v-model="email"
                type="email"
                autocomplete="username"
                required
                class="form-control"
              >
            </FormField>

            <FormField :label="t('common.password')">
              <input
                v-model="password"
                type="password"
                autocomplete="current-password"
                required
                class="form-control"
              >
            </FormField>

            <AppAlert
              v-if="errorMessage"
              :description="errorMessage"
            />

            <AppButton
              type="submit"
              :label="t('login.submit')"
              :loading="loading"
              block
              size="lg"
            />

            <!-- Single sign-on, when the instance is set up for it. Below the
                 password rather than above it: an instance can have both, and
                 the people who use the password form are the ones who have no
                 other way in. Plain links, not fetches: the provider answers
                 with a redirect to its own sign-in page. -->
            <div
              v-if="providers.length"
              class="space-y-2"
            >
              <div class="flex items-center gap-3 text-xs text-muted">
                <span class="h-px grow bg-accented" />
                {{ t('sso.or') }}
                <span class="h-px grow bg-accented" />
              </div>
              <!-- The one that matches the address being typed, first and
                   filled in: with several providers the right one is the only
                   one that matters. -->
              <AppButton
                v-if="routed"
                :to="routed.start"
                external
                :icon="KeyRound"
                :label="routed.label"
                block
                size="lg"
              />
              <template
                v-for="provider in providers"
                :key="provider.id"
              >
                <AppButton
                  v-if="!routed || routed.id !== provider.id"
                  :to="provider.start"
                  external
                  :icon="KeyRound"
                  :label="provider.label"
                  color="neutral"
                  variant="subtle"
                  block
                  size="lg"
                />
              </template>
            </div>

            <div class="text-center">
              <NuxtLink
                to="/lost-password"
                class="text-sm text-muted transition-colors hover:text-default"
              >
                {{ t('login.forgotPassword') }}
              </NuxtLink>
            </div>
          </form>

          <div v-else>
            <div
              v-if="linkSent"
              class="space-y-4"
            >
              <AppAlert
                :icon="MailCheck"
                :description="t('login.linkSent')"
              />
              <AppButton
                :label="t('common.back')"
                color="neutral"
                variant="ghost"
                block
                @click="linkSent = false"
              />
            </div>

            <form
              v-else
              class="space-y-4"
              @submit.prevent="requestMagicLink"
            >
              <p class="text-sm text-muted">
                {{ t('login.guestIntro') }}
              </p>

              <FormField :label="t('common.email')">
                <input
                  v-model="guestEmail"
                  type="email"
                  autocomplete="email"
                  required
                  class="form-control"
                >
              </FormField>

              <AppAlert
                v-if="errorMessage"
                :description="errorMessage"
              />

              <AppButton
                type="submit"
                :label="t('login.requestLink')"
                :loading="loading"
                block
                size="lg"
              />
            </form>
          </div>
        </div>
      </ContentBox>

      <p class="mt-6 text-center text-xs text-dimmed">
        {{ t('login.noSignup') }}
      </p>
    </div>
  </div>
</template>
