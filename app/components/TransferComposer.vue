<script setup lang="ts">
import { CalendarClock, CircleCheck, Copy, Link, Mail, Settings2, X } from '@lucide/vue'

// The send form, shared by both flows.
//
// A member and a guest are doing the same thing — pick files, pick who gets
// them, send — and the only real difference is how recipients are chosen: a
// member types addresses or shares a link, a guest picks from the team. Keeping
// this in one component means the upload handling, progress display and result
// screen can't drift apart between the two.
//
// Laid out as a single compact panel rather than a page of stacked cards: the
// whole job is meant to read at a glance, with the secondary share options folded
// away until asked for.

const props = defineProps<{
  /** `guest` swaps the free-text recipients for the team picker and hides the
      share options, which guests don't configure. */
  mode: 'member' | 'guest'
  /** The page heading, rendered inside the card rather than above it.
   *
   * It lives in here because the page behind it shows the background photograph
   * unwashed, and a heading loose on top of a photograph is legible or not
   * depending on what the photograph happens to be. Inside, it has the card's
   * own opaque surface under it. The result card replaces the whole thing and
   * carries its own heading, so this disappears exactly when the form does. */
  title?: string
}>()

// The page above still needs to know when the form has been replaced by the
// result, so it can centre the shorter card on the viewport.
const emit = defineEmits<{ 'update:sent': [boolean] }>()

const { t } = useI18n()
const { formatBytes, formatDateTime } = useFormat()
const settings = useSettings()
const notify = useNotify()
const copy = useCopy()

const upload = useTransferUpload()

watch(
  () => upload.state.value === 'done' && Boolean(upload.result.value),
  sent => emit('update:sent', sent)
)

const subject = ref('')
const message = ref('')

const isMember = computed(() => props.mode === 'member')

// --- Delivery ----------------------------------------------------------------
// Either we mail the recipients, or the sender just takes the link and passes it
// on however they like — by chat, SMS, or their own mail client.
type Delivery = 'email' | 'link'
const delivery = ref<Delivery>('email')

const recipientInput = ref('')
const recipients = ref<string[]>([])
const selectedMembers = ref<string[]>([])

// Only fetched for guests — a member has no use for the list, and it would be an
// unnecessary disclosure of the team roster.
//
// `useRequestFetch` rather than `$fetch`: during server rendering a bare `$fetch`
// goes out without the guest's session cookie, the endpoint answers 401, and a
// guest who reloaded /send found nobody to send to.
const requestFetch = useRequestFetch()
const { data: teamMembers } = await useAsyncData(
  'recipients',
  () => requestFetch<{ data: { id: string, name: string, email: string }[] }>('/api/recipients'),
  { immediate: props.mode === 'guest', default: () => ({ data: [] }) }
)

const memberOptions = computed(() =>
  (teamMembers.value?.data || []).map(member => ({
    label: member.name,
    // Shown under the name so a guest can see where the files are actually going.
    description: member.email,
    value: member.id
  })))

function addRecipient() {
  const value = recipientInput.value.trim().toLowerCase()
  if (!value) return

  // Same check as the server's, so an obvious typo is caught before upload
  // rather than after every byte has been transferred.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    notify.error(t('compose.errors.INVALID_RECIPIENT'))
    return
  }

  if (!recipients.value.includes(value)) recipients.value.push(value)
  recipientInput.value = ''
}

function removeRecipient(email: string) {
  recipients.value = recipients.value.filter(entry => entry !== email)
}

// --- Share options -----------------------------------------------------------
const showOptions = ref(false)

const password = ref('')
const layout = ref<'list' | 'gallery'>('list')
// The chosen background belongs to the transfer, not to this page: it is shown
// to the recipient on the download page and nowhere else. Painting it behind the
// composer as a live preview turned the sender's own form into whatever image
// they picked, which made the widget unreadable over a busy photograph.
const background = ref<File | null>(null)

// The member's default background from their account settings, pre-filled so the
// transfer carries it. Picking another image replaces it for this transfer;
// removing it here leaves this one transfer without it and the default itself
// untouched.
const auth = useAuth()
const useDefaultBackground = ref(true)
const defaultBackground = computed(() =>
  (isMember.value && useDefaultBackground.value ? auth.user.value?.background ?? null : null))

// Mirrors RETENTION_OPTIONS on the server; 0 is the unlimited option.
const retentionOptions = computed(() =>
  [1, 3, 7, 14, 30, 60, 90, 0].map(days => ({
    label: days === 0 ? t('retention.unlimited') : t('retention.days', { count: days }, days),
    value: days
  })))

const retentionDays = ref(settings.value.defaultRetentionDays)

// Mirrors DOWNLOAD_LIMIT_OPTIONS on the server; 0 is no limit. Per file, so
// "once" means every file once, alone or in the zip.
const downloadLimitOptions = computed(() =>
  [0, 1, 2, 3, 5, 10, 25].map(count => ({
    label: count === 0 ? t('compose.downloadLimitNone') : t('compose.downloadLimitCount', { count }, count),
    value: count
  })))

const maxDownloads = ref(0)
// On by default: knowing the files arrived is most of what a sender wants back.
const notifyOnDownload = ref(true)

const layoutOptions = computed(() => [
  { label: t('compose.layoutList'), value: 'list' as const },
  { label: t('compose.layoutGallery'), value: 'gallery' as const }
])

// A short summary on the options toggle, so what's configured is visible without
// opening it.
const optionsSummary = computed(() => {
  const parts: string[] = []
  if (password.value) parts.push(t('compose.optionPassword'))
  if (layout.value === 'gallery') parts.push(t('compose.layoutGallery'))
  if (background.value || defaultBackground.value) parts.push(t('compose.optionBackground'))
  if (maxDownloads.value) parts.push(t('compose.downloadLimitCount', { count: maxDownloads.value }, maxDownloads.value))
  if (!notifyOnDownload.value) parts.push(t('compose.optionNoNotice'))
  return parts.join(' · ')
})

// --- Submit ------------------------------------------------------------------
const hasRecipients = computed(() =>
  (props.mode === 'guest' ? selectedMembers.value.length : recipients.value.length) > 0)

const canSubmit = computed(() => {
  if (upload.files.value.length === 0) return false
  if (upload.isBusy.value) return false
  // A link-only transfer needs nobody; every other mode needs at least one.
  if (isMember.value && delivery.value === 'link') return true
  return hasRecipients.value
})

const recipientSummary = computed(() => {
  if (props.mode === 'guest') {
    return memberOptions.value
      .filter(option => selectedMembers.value.includes(option.value))
      .map(option => option.label)
      .join(', ')
  }
  return recipients.value.join(', ')
})

async function submit() {
  // A half-typed address sitting in the input is clearly meant to be included —
  // requiring Enter first would silently drop it.
  if (isMember.value && delivery.value === 'email' && recipientInput.value.trim()) {
    addRecipient()
  }

  await upload.submit({
    subject: subject.value || null,
    message: message.value || null,
    ...(props.mode === 'guest'
      ? { recipientUserIds: selectedMembers.value }
      : {
          // Link-only sends an empty list; the server treats that as deliberate.
          recipients: delivery.value === 'link' ? [] : recipients.value,
          retentionDays: retentionDays.value,
          password: password.value || null,
          layout: layout.value,
          background: background.value,
          useDefaultBackground: useDefaultBackground.value,
          maxDownloads: maxDownloads.value,
          notifyOnDownload: notifyOnDownload.value
        })
  })
}

function startAnother() {
  upload.reset()
  subject.value = ''
  message.value = ''
  recipients.value = []
  selectedMembers.value = []
  password.value = ''
  layout.value = 'list'
  background.value = null
  useDefaultBackground.value = true
  maxDownloads.value = 0
  notifyOnDownload.value = true
  showOptions.value = false
}

async function copyLink() {
  if (!upload.result.value) return
  await copy(upload.result.value.downloadUrl, t('dashboard.linkCopied'))
}

const progressLabel = computed(() => {
  if (upload.state.value === 'sending') return t('compose.sending')
  if (upload.state.value === 'uploading') {
    return t('compose.uploading', {
      done: upload.uploadedCount.value + 1,
      total: upload.files.value.length
    })
  }
  return ''
})
</script>

<template>
  <!-- Result ------------------------------------------------------------- -->
  <div
    v-if="upload.state.value === 'done' && upload.result.value"
    class="rounded-2xl border border-default bg-default/90 p-6 shadow-xl backdrop-blur-md sm:p-8"
  >
    <div class="space-y-5 text-center">
      <!-- `mx-auto`: an svg is a block, and `text-center` moves only inline
           content. The same goes for every icon standing above centred text. -->
      <CircleCheck
        class="mx-auto size-12 text-primary"
        aria-hidden="true"
      />

      <div>
        <h2 class="text-lg font-semibold text-highlighted">
          {{ mode === 'guest' ? t('compose.guestSent') : t('compose.sent') }}
        </h2>
        <p
          v-if="recipientSummary"
          class="mt-1 text-sm text-muted"
        >
          {{ t('compose.sentTo', { recipients: recipientSummary }) }}
        </p>
        <p
          v-else
          class="mt-1 text-sm text-muted"
        >
          {{ t('compose.sentLink') }}
        </p>
      </div>

      <!-- The sender always gets the link on screen. For a link-only transfer
           it's the only copy there is, since nothing was e-mailed. -->
      <div
        v-if="isMember"
        class="text-left"
      >
        <FormField
          :label="t('compose.downloadLink')"
        >
          <div class="field-group">
            <input
              :value="upload.result.value.downloadUrl"
              readonly
              class="form-control"
              @focus="(e: FocusEvent) => (e.target as HTMLInputElement).select()"
            >
            <AppButton
              :icon="Copy"
              color="neutral"
              variant="subtle"
              size="lg"
              :aria-label="t('dashboard.copyLink')"
              @click="copyLink"
            />
          </div>
        </FormField>

        <!-- Centred like the rest of the card: it is a remark about the
             transfer, not a hint belonging to the field above it. -->
        <p
          v-if="upload.result.value.expiresAt"
          class="mt-2 text-center text-sm text-muted"
        >
          {{ t('download.expires', { date: formatDateTime(upload.result.value.expiresAt) }) }}
        </p>
      </div>

      <AppButton
        :label="t('compose.newAnother')"
        color="neutral"
        variant="subtle"
        block
        @click="startAnother"
      />
    </div>
  </div>

  <!-- Form --------------------------------------------------------------- -->
  <div
    v-else
    class="rounded-2xl border border-default bg-default/90 shadow-xl backdrop-blur-md"
  >
    <div class="space-y-4 p-5 sm:p-6">
      <h1
        v-if="title"
        class="text-lg font-semibold text-highlighted"
      >
        {{ title }}
      </h1>

      <!-- Files come first: it's the one thing every transfer needs. -->
      <FileDropzone
        :files="upload.files.value"
        :max-files="upload.maxFiles"
        :max-file-size-mb="settings.maxFileSizeMb"
        :disabled="upload.isBusy.value"
        compact
        @add="upload.addFiles"
        @remove="upload.removeFile"
      />

      <hr class="border-default">

      <!-- Delivery: mail it, or take the link. -->
      <div
        v-if="isMember"
        class="space-y-3"
      >
        <SegmentedControl
          v-model="delivery"
          :items="[
            { label: t('compose.deliveryEmail'), value: 'email', icon: Mail },
            { label: t('compose.deliveryLink'), value: 'link', icon: Link }
          ]"
          :disabled="upload.isBusy.value"
        />

        <FormField
          v-if="delivery === 'email'"
          :label="t('compose.recipients')"
        >
          <input
            v-model="recipientInput"
            type="email"
            :placeholder="t('compose.recipientsPlaceholder')"
            :disabled="upload.isBusy.value"
            class="form-control"
            @keydown.enter.prevent="addRecipient"
            @blur="addRecipient"
          >

          <div
            v-if="recipients.length"
            class="mt-2 flex flex-wrap gap-1.5"
          >
            <AppBadge
              v-for="email in recipients"
              :key="email"
            >
              {{ email }}
              <!-- A cross inside the tag rather than a full button, which would
                   make the tag as tall as a button. -->
              <button
                type="button"
                class="-mr-0.5 cursor-pointer rounded-sm p-0.5 text-muted transition-colors hover:bg-accented hover:text-highlighted disabled:cursor-not-allowed"
                :disabled="upload.isBusy.value"
                :aria-label="t('compose.removeFile')"
                @click="removeRecipient(email)"
              >
                <X
                  class="size-3"
                  aria-hidden="true"
                />
              </button>
            </AppBadge>
          </div>
        </FormField>

        <p
          v-else
          class="rounded-lg bg-elevated px-3 py-2 text-sm text-muted"
        >
          {{ t('compose.deliveryLinkHint') }}
        </p>
      </div>

      <!-- Guests pick from the team instead. -->
      <!-- A div, not a label: the menu is a button and a list of buttons, and a
           label around them would pass every click on its words to the menu's
           own button. -->
      <FormField
        v-else
        as="div"
        :label="t('compose.recipientPicker')"
        :description="t('compose.recipientPickerHint')"
        required
      >
        <SelectMenu
          v-model="selectedMembers"
          :options="memberOptions"
          multiple
          :disabled="upload.isBusy.value"
          :placeholder="t('compose.recipientPicker')"
        />
      </FormField>

      <input
        v-model="subject"
        :placeholder="t('compose.subjectPlaceholder')"
        :disabled="upload.isBusy.value"
        maxlength="255"
        class="form-control"
      >

      <textarea
        v-model="message"
        :placeholder="t('compose.messagePlaceholder')"
        :disabled="upload.isBusy.value"
        rows="2"
        maxlength="5000"
        class="form-control field-grows"
      />
    </div>

    <!-- Footer: retention, the options drawer, and the send button. -->
    <div class="space-y-3 border-t border-default p-5 sm:p-6">
      <div
        v-if="isMember"
        class="flex items-center gap-2"
      >
        <div class="relative flex-1">
          <CalendarClock
            class="pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2 text-muted"
            aria-hidden="true"
          />
          <!-- `pl-11!`: .form-control is unlayered and sets its own padding, so
               only an important utility can make room for the icon. -->
          <select
            v-model="retentionDays"
            :disabled="upload.isBusy.value"
            :aria-label="t('compose.retention')"
            class="form-control pl-11!"
          >
            <option
              v-for="option in retentionOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </div>
        <!-- Open, the drawer's button takes the accent tint: it is a toggle, and
             its state should be visible without reading aria-expanded. -->
        <AppButton
          :icon="Settings2"
          :color="showOptions ? 'primary' : 'neutral'"
          variant="subtle"
          size="lg"
          :disabled="upload.isBusy.value"
          :aria-label="t('compose.options')"
          :aria-expanded="showOptions"
          @click="showOptions = !showOptions"
        />
      </div>

      <p
        v-if="isMember && optionsSummary && !showOptions"
        class="text-xs text-muted"
      >
        {{ optionsSummary }}
      </p>

      <!-- Share options, folded away until wanted. -->
      <div
        v-if="isMember && showOptions"
        class="space-y-4 rounded-lg bg-elevated p-4"
      >
        <FormField
          :label="t('compose.password')"
          :description="t('compose.passwordHint')"
        >
          <input
            v-model="password"
            type="password"
            autocomplete="new-password"
            :placeholder="t('compose.passwordPlaceholder')"
            :disabled="upload.isBusy.value"
            class="form-control"
          >
        </FormField>

        <FormField
          :label="t('compose.layout')"
          :description="t('compose.layoutHint')"
        >
          <select
            v-model="layout"
            :disabled="upload.isBusy.value"
            class="form-control"
          >
            <option
              v-for="option in layoutOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </FormField>

        <FormField
          as="div"
          :label="t('compose.background')"
          :description="auth.user.value?.background ? t('compose.backgroundHintDefault') : t('compose.backgroundHint')"
        >
          <ImageDropzone
            v-model="background"
            :src="defaultBackground"
            :label="t('compose.backgroundChoose')"
            :hint="t('compose.backgroundDropHint')"
            :remove-label="t('compose.backgroundRemove')"
            :disabled="upload.isBusy.value"
            @remove="useDefaultBackground = false"
          />
        </FormField>

        <FormField
          :label="t('compose.downloadLimit')"
          :description="t('compose.downloadLimitHint')"
        >
          <select
            v-model="maxDownloads"
            :disabled="upload.isBusy.value"
            class="form-control"
          >
            <option
              v-for="option in downloadLimitOptions"
              :key="option.value"
              :value="option.value"
            >
              {{ option.label }}
            </option>
          </select>
        </FormField>

        <InputCheckbox
          v-model="notifyOnDownload"
          :label="t('compose.notifyOnDownload')"
          :description="t('compose.notifyOnDownloadHint')"
          :disabled="upload.isBusy.value"
        />
      </div>

      <AppAlert
        v-if="upload.errorMessage.value"
        :description="upload.errorMessage.value"
      />

      <!-- While a transfer runs, the overall figure is the thing worth looking
           at — so it gets the room, as a ring, with the per-file bars still in
           the list above for the detail. -->
      <div
        v-if="upload.isBusy.value"
        class="flex flex-col items-center gap-3 py-2"
      >
        <AppProgressRing :model-value="upload.overallProgress.value" />
        <p class="text-sm text-muted">
          {{ progressLabel }}
        </p>
      </div>

      <AppButton
        :label="t('compose.send')"
        :loading="upload.isBusy.value"
        :disabled="!canSubmit"
        size="lg"
        block
        @click="submit"
      />

      <p
        v-if="upload.files.value.length"
        class="text-center text-xs text-muted"
      >
        {{ t('compose.totalSize', {
          count: upload.files.value.length,
          size: formatBytes(upload.totalSize.value)
        }, upload.files.value.length) }}
      </p>
    </div>
  </div>
</template>
