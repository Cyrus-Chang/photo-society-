<script setup lang="ts">
import { CalendarDays, Check, ChevronDown, X } from 'lucide-vue-next'
import { computed, nextTick, ref } from 'vue'
import {
  COMM_STYLES, IE_OPTIONS, MBTI_OPTIONS, WUXING, ZODIAC_SIGNS,
  deriveNayinWuxing, deriveZodiac, isDateInput, type MatchFormValue
} from '../utils/matchOptions'

type Field = keyof MatchFormValue
const props = withDefaults(defineProps<{
  modelValue: MatchFormValue
  targetLabel?: string
  idPrefix?: string
}>(), { targetLabel: '摄影师', idPrefix: 'match' })

const emit = defineEmits<{ 'update:modelValue': [value: MatchFormValue] }>()
const options = (items: readonly string[], empty: string) => [
  { value: '', label: empty }, ...items.map(value => ({ value, label: value }))
]
const fields = computed(() => [
  { key: 'mbti', label: '我的 MBTI', options: options(MBTI_OPTIONS, '不填'), columns: 4 },
  { key: 'birthday', label: '生日', options: [], columns: 1 },
  { key: 'zodiac', label: '我的星座', options: options(ZODIAC_SIGNS, '不填'), columns: 3 },
  { key: 'wuxing', label: '我的五行（年命纳音）', options: options(WUXING, '不填'), columns: 3 },
  { key: 'preferIE', label: `希望${props.targetLabel}是`, options: IE_OPTIONS, columns: 1 },
  { key: 'preferCommStyle', label: '期望的拍摄沟通风格', options: options(COMM_STYLES, '不限'), columns: 2 }
] satisfies { key: Field; label: string; options: readonly { value: string; label: string }[]; columns: number }[])

const dialog = ref<HTMLDialogElement>()
const activeKey = ref<Field>('mbti')
const active = computed(() => fields.value.find(field => field.key === activeKey.value)!)
const birthday = ref({ year: '', month: '', day: '' })
const dateError = ref(false)

function displayValue(field: typeof active.value) {
  const value = props.modelValue[field.key]
  if (field.key === 'birthday') return value ? value.replace(/-/g, '/') : '选择生日'
  return field.options.find(option => option.value === value)?.label || value
}

async function open(key: Field) {
  activeKey.value = key
  dateError.value = false
  const [year = '', month = '', day = ''] = props.modelValue.birthday.split('-')
  birthday.value = { year, month, day }
  await nextTick()
  dialog.value?.showModal()
  const target = dialog.value?.querySelector<HTMLElement>(key === 'birthday' ? 'input' : '[aria-pressed=true]')
  target?.focus()
}

function close() {
  dialog.value?.close()
}

function choose(value: string) {
  emit('update:modelValue', { ...props.modelValue, [activeKey.value]: value })
  close()
}

function saveDate() {
  const { year, month, day } = birthday.value
  const value = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  dateError.value = !/^\d{4}$/.test(year) || !/^\d{1,2}$/.test(month) || !/^\d{1,2}$/.test(day) || !isDateInput(value)
  if (dateError.value) return
  emit('update:modelValue', {
    ...props.modelValue, birthday: value, zodiac: deriveZodiac(value), wuxing: deriveNayinWuxing(value)
  })
  close()
}
</script>

<template>
  <div class="match-fields">
    <div v-for="field in fields" :key="field.key" class="match-field">
      <span :id="`${idPrefix}-${field.key}-label`">{{ field.label }}</span>
      <button type="button" class="match-trigger" :class="{ filled: modelValue[field.key] }"
        :aria-label="`${field.label}：${displayValue(field)}`" aria-haspopup="dialog"
        @click="open(field.key)">
        <span>{{ displayValue(field) }}</span>
        <CalendarDays v-if="field.key === 'birthday'" :size="17" aria-hidden="true" />
        <ChevronDown v-else :size="16" aria-hidden="true" />
      </button>
    </div>

    <dialog ref="dialog" class="match-picker" :aria-labelledby="`${idPrefix}-picker-title`"
      @click.self="close" @keydown.esc.stop @keydown.tab.stop>
      <div class="picker-content">
        <div class="picker-head">
          <h3 :id="`${idPrefix}-picker-title`">{{ active.label }}</h3>
          <button type="button" class="picker-close" aria-label="关闭" @click="close"><X :size="19" /></button>
        </div>

        <div v-if="active.key === 'birthday'" class="date-editor" @input="dateError = false">
          <p>选填，用于推算星座和五行。</p>
          <div class="date-parts">
            <label v-for="part in [{ key: 'year', label: '年', placeholder: '1995', length: 4 }, { key: 'month', label: '月', placeholder: '01', length: 2 }, { key: 'day', label: '日', placeholder: '01', length: 2 }] as const" :key="part.key">
              <span>{{ part.label }}</span>
              <input v-model.trim="birthday[part.key]" type="text" inputmode="numeric"
                :aria-invalid="dateError || undefined" :maxlength="part.length" :placeholder="part.placeholder"
                @keydown.enter.prevent="saveDate" />
            </label>
          </div>
          <p v-if="dateError" class="date-error" role="alert">请输入有效的公历日期，年份请填四位数字。</p>
          <div class="picker-actions">
            <button type="button" :disabled="!modelValue.birthday" @click="choose('')">清除生日</button>
            <button type="button" class="save-birthday" @click="saveDate">确定</button>
          </div>
        </div>

        <div v-else class="picker-options" :style="{ '--columns': active.columns }">
          <button v-for="option in active.options" :key="option.value" type="button"
            :class="{ 'empty-option': !option.value }" :aria-pressed="modelValue[active.key] === option.value"
            @click="choose(option.value)">
            {{ option.label }}
            <Check v-if="modelValue[active.key] === option.value" :size="14" aria-hidden="true" />
          </button>
        </div>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.match-fields {
  --match-accent: #ffb497;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, max(166px, 27%)), 1fr));
  gap: 13px 10px;
  color-scheme: dark;
}
.match-field { display: grid; align-content: end; gap: 6px; min-width: 0; }
.match-field > span { color: #c2c8cf; font-size: 12px; line-height: 1.45; }
.match-fields button { font: inherit; font-size: 13px; line-height: 1.4; }
.match-fields :is(button, input):focus-visible { outline: 2px solid var(--match-accent); outline-offset: 2px; }
.match-field .match-trigger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 7px 11px;
  text-align: left;
  background: #171d24;
  color: #c2c8cf;
  border: 1px solid #ffffff24;
  border-radius: 10px;
}
.match-trigger.filled { color: #f5eee9; border-color: #ee967960; background: #272125; }
.match-trigger svg { flex: none; color: var(--match-accent); }

.match-picker {
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(392px, calc(100% - 24px));
  max-height: calc(100dvh - 24px);
  padding: 0;
  overflow: auto;
  overscroll-behavior: contain;
  color: #edf1f4;
  background: linear-gradient(145deg, #262930, #171b21 72%);
  border: 1px solid #ffffff30;
  border-radius: 18px;
  box-shadow: 0 22px 60px #0009;
}
.match-picker::backdrop { background: #080b10b8; }
.picker-content { padding: 16px; }
.picker-head, .picker-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.picker-head { padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid #ffffff1c; }
.picker-head h3 { margin: 0; font-size: 17px; font-weight: 650; }
.match-picker button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 42px;
  padding: 6px 8px;
  color: inherit;
  background: #ffffff09;
  border: 1px solid #ffffff18;
  border-radius: 9px;
}
.match-picker .picker-close { width: 36px; min-height: 36px; padding: 0; }
.match-fields button:enabled:hover { border-color: #ee9679ab; }
.picker-options {
  display: grid;
  grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
  gap: 7px;
}
.picker-options .empty-option { grid-column: 1 / -1; }
.picker-options button[aria-pressed=true] { color: var(--match-accent); background: #ee967921; border-color: #ee96798c; }
.picker-options button svg { flex: none; }
.date-editor p { margin: 0 0 12px; font-size: 13px; color: #bcc4ce; }
.date-parts { display: grid; grid-template-columns: 1.3fr 1fr 1fr; gap: 8px; }
.date-parts label { display: grid; gap: 5px; min-width: 0; font-size: 12px; color: #c2c8cf; }
.date-parts input {
  width: 100%;
  min-height: 44px;
  padding: 0 8px;
  border: 1px solid #ffffff30;
  border-radius: 9px;
  background: #11161d;
  color: #edf1f4;
  font: inherit;
  font-size: 16px;
  text-align: center;
}
.date-editor .date-error { margin: 10px 0 0; color: var(--match-accent); }
.picker-actions { margin-top: 16px; }
.picker-actions button { padding-inline: 14px; }
.picker-actions button:disabled { opacity: .45; cursor: default; }
.picker-actions .save-birthday { min-width: 90px; color: #251712; background: #f5a486; font-weight: 650; }
</style>

