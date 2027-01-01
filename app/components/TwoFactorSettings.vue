<script setup lang="ts">
import { Shield, ShieldCheck } from '@lucide/vue'

// Two-factor sign-in for one's own account. Switching it either way takes a code
// from the account's mailbox (see server/api/auth/two-factor/change.post.ts):
// on, so nobody locks themselves out with an address that does not work; off,
// so a session left open somewhere cannot take it away. As in LokalBoards.

interface Status {
  own: boolean
  required: 'instance' | 'admin' | null
  enabled: boolean
  email: string
  available: boolean
  hasPassword: boolean
}

const { t } = useI18n()
const notify = useNotify()
const { apiErrorMessage, errorCode } = useApiError()

const requestFetch = useRequestFetch()
const { data } = await useAsyncData('two-factor-status', () =>
  requestFetch<{ data: Status }>('/api/auth/two-factor/status'))
const status = ref<Status | null>(data.value?.data ?? null)

// While a code is on its way: true to switch on, false to switch off.
const pending = ref<boolean | null>(null)
const code = ref('')
const busy = ref(false)
const errorMessage = ref<string | null>(null)
const field = ref<HTMLInputElement | null>(null)

const stateText = computed(() => {
  if (!status.value) return ''
  if (status.value.required === 'instance') return t('twoFactor.requiredInstance')
  if (status.value.required === 'admin') return t('twoFactor.requiredAdmin')
  return status.value.own ? t('twoFactor.stateOn') : t('twoFactor.stateOff')
})

function apply(own: boolean) {
  if (!status.value) return
  status.value.own = own
  status.value.enabled = own || status.value.required !== null
}

async function ask(on: boolean) {
  errorMessage.value = null
  busy.value = true
  try {
    const answer = await $fetch<{ data: { sent?: boolean, own?: boolean } }>('/api/auth/two-factor/change', {
      method: 'POST',
      body: { on }
    })
    if (answer.data.sent) {
      pending.value = on
      code.value = ''
      await nextTick()
      field.value?.focus()
    } else if (typeof answer.data.own === 'boolean') {
      // It already was the way asked for — from another tab, say.
      apply(answer.data.own)
      pending.value = null
    }
  } catch (error) {
    errorMessage.value = apiErrorMessage(error, 'login.errors')
  } finally {
    busy.value = false
  }
}

async function confirm() {
  if (pending.value === null) return
  errorMessage.value = null
  busy.value = true
  try {
    const answer = await $fetch<{ data: { own: boolean } }>('/api/auth/two-factor/change', {
      method: 'POST',
      body: { on: pending.value, code: code.value }
    })
    apply(answer.data.own)
    pending.value = null
    code.value = ''
    notify.success(answer.data.own ? t('twoFactor.switchedOn') : t('twoFactor.switchedOff'))
  } catch (error) {
    code.value = ''
    errorMessage.value = apiErrorMessage(error, 'login.errors')
    if (errorCode(error) === 'TWO_FACTOR_EXPIRED') pending.value = null
    else field.value?.focus()
  } finally {
    busy.value = false
  }
}

function cancel() {
  pending.value = null
  code.value = ''
  errorMessage.value = null
}
</script>

<template>
  <ContentBox v-if="status">
    <template #header>
      <h2 class="font-medium text-highlighted">
        {{ t('twoFactor.title') }}
      </h2>
      <p
        v-if="status.hasPassword"
        class="mt-1 text-sm text-muted"
      >
        {{ t('twoFactor.intro', { email: status.email }) }}
      </p>
    </template>

    <p
      v-if="!status.hasPassword"
      class="text-sm text-muted"
    >
      {{ t('twoFactor.sso') }}
    </p>

    <div
      v-else
      class="space-y-4"
    >
      <div class="flex flex-wrap items-center gap-3">
        <ShieldCheck
          v-if="status.enabled"
          class="size-5 shrink-0 text-primary"
          aria-hidden="true"
        />
        <Shield
          v-else
          class="size-5 shrink-0 text-muted"
          aria-hidden="true"
        />
        <p
          class="min-w-0 grow text-sm text-default"
          data-two-factor-state
        >
          {{ stateText }}
        </p>
        <AppButton
          v-if="!status.required && pending === null && status.own"
          :label="t('twoFactor.switchOff')"
          color="neutral"
          variant="subtle"
          :loading="busy"
          @click="ask(false)"
        />
        <AppButton
          v-else-if="!status.required && pending === null"
          :label="t('twoFactor.switchOn')"
          :disabled="!status.available"
          :loading="busy"
          @click="ask(true)"
        />
      </div>

      <p
        v-if="!status.enabled && !status.available"
        class="text-sm text-muted"
      >
        {{ t('twoFactor.unavailable') }}
      </p>

      <form
        v-if="pending !== null"
        class="space-y-3"
        @submit.prevent="confirm"
      >
        <p class="text-sm text-default">
          {{ pending ? t('twoFactor.confirmOn', { email: status.email }) : t('twoFactor.confirmOff', { email: status.email }) }}
        </p>
        <div class="flex flex-wrap items-stretch gap-3">
          <input
            ref="field"
            v-model="code"
            type="text"
            inputmode="numeric"
            autocomplete="one-time-code"
            maxlength="9"
            required
            :aria-label="t('twoFactor.code')"
            class="form-control w-44! text-center text-lg tracking-[0.3em] tabular-nums"
          >
          <AppButton
            type="submit"
            :label="t('twoFactor.confirm')"
            :loading="busy"
            size="lg"
          />
        </div>
        <div class="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <button
            type="button"
            class="cursor-pointer text-muted transition-colors hover:text-default"
            @click="cancel"
          >
            {{ t('common.cancel') }}
          </button>
          <button
            type="button"
            class="cursor-pointer text-muted transition-colors hover:text-default"
            @click="ask(pending)"
          >
            {{ t('twoFactor.resend') }}
          </button>
        </div>
      </form>

      <AppAlert
        v-if="errorMessage"
        :description="errorMessage"
      />
    </div>
  </ContentBox>
</template>
