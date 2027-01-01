<script setup lang="ts">
// The second step of signing in: the code that was just e-mailed. It takes the
// place of the password form in the same card, so the page does not change under
// the person between the two steps. As in LokalBoards.

const props = defineProps<{
  /** The address the code went to: the one just typed, so nothing the server
      says is needed to show it. */
  email: string
}>()

const emit = defineEmits<{
  done: []
  back: []
}>()

const { t } = useI18n()
const notify = useNotify()
const { apiErrorMessage, errorCode } = useApiError()

const code = ref('')
const busy = ref(false)
const errorMessage = ref<string | null>(null)
const field = ref<HTMLInputElement | null>(null)

onMounted(() => field.value?.focus())

async function submit() {
  if (busy.value) return
  busy.value = true
  errorMessage.value = null
  try {
    await $fetch('/api/auth/two-factor/verify', { method: 'POST', body: { code: code.value } })
    emit('done')
  } catch (error) {
    code.value = ''
    // A code that has run out, or was tried too often, cannot be helped from
    // here: the password is needed again for a new one.
    if (errorCode(error) === 'TWO_FACTOR_EXPIRED') {
      notify.error(apiErrorMessage(error, 'login.errors'))
      emit('back')
      return
    }
    errorMessage.value = apiErrorMessage(error, 'login.errors')
    field.value?.focus()
  } finally {
    busy.value = false
  }
}

async function resend() {
  errorMessage.value = null
  try {
    await $fetch('/api/auth/two-factor/resend', { method: 'POST' })
    notify.success(t('twoFactor.resent'))
    field.value?.focus()
  } catch (error) {
    const reason = errorCode(error)
    if (reason === 'TWO_FACTOR_EXPIRED' || reason === 'TWO_FACTOR_SEND_LIMIT') {
      notify.error(apiErrorMessage(error, 'login.errors'))
      emit('back')
      return
    }
    errorMessage.value = apiErrorMessage(error, 'login.errors')
  }
}
</script>

<template>
  <form
    class="space-y-4"
    data-two-factor
    @submit.prevent="submit"
  >
    <p class="text-sm text-default">
      {{ t('twoFactor.sent', { email: props.email }) }}
    </p>

    <FormField :label="t('twoFactor.code')">
      <!-- one-time-code lets a phone offer the code from the mail as it
           arrives; numeric brings up the number pad. -->
      <input
        ref="field"
        v-model="code"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength="9"
        required
        class="form-control text-center text-xl tracking-[0.4em] tabular-nums"
      >
    </FormField>

    <AppAlert
      v-if="errorMessage"
      :description="errorMessage"
    />

    <AppButton
      type="submit"
      :label="t('login.submit')"
      :loading="busy"
      block
      size="lg"
    />

    <div class="flex items-center justify-between gap-4 text-sm">
      <button
        type="button"
        class="cursor-pointer text-muted transition-colors hover:text-default"
        @click="emit('back')"
      >
        {{ t('common.back') }}
      </button>
      <button
        type="button"
        class="cursor-pointer text-muted transition-colors hover:text-default"
        @click="resend"
      >
        {{ t('twoFactor.resend') }}
      </button>
    </div>
  </form>
</template>
