<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import PcPracticeView from '@/components/pc/PcPracticeView.vue';
import MobilePracticeView from '@/components/mobile/MobilePracticeView.vue';
import RelationPickerModal from '@/components/shared/RelationPickerModal.vue';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useSessionStore } from '@/stores/session';
import { useSettingsStore } from '@/stores/settings';
import { useToast } from '@/composables/useToast';

const props = defineProps<{
  shortcutModalOpen?: boolean;
}>();

const emit = defineEmits<{
  openShortcuts: [];
}>();

const { useMobileInterface } = useDeviceLayout();
const sessionStore = useSessionStore();
const settingsStore = useSettingsStore();
const toast = useToast();

const relationSourceQuestionId = ref<string | null>(null);

onMounted(async () => {
  if (!sessionStore.activeSession && settingsStore.settings.lastActiveSessionId) {
    await sessionStore.resumeSession(settingsStore.settings.lastActiveSessionId);
  } else if (sessionStore.activeSession) {
    sessionStore.startTimer();
  }
});

onUnmounted(() => {
  sessionStore.stopTimer();
  if (sessionStore.activeSession) {
    void sessionStore.persistSession(sessionStore.activeSession);
  }
});
</script>

<template>
  <MobilePracticeView
    v-if="useMobileInterface"
    @open-relation-picker="(qid) => (relationSourceQuestionId = qid)"
  />
  <PcPracticeView
    v-else
    :modal-blocked="Boolean(relationSourceQuestionId) || props.shortcutModalOpen"
    @open-shortcuts="emit('openShortcuts')"
    @open-relation-picker="(qid) => (relationSourceQuestionId = qid)"
  />

  <RelationPickerModal
    :open="Boolean(relationSourceQuestionId)"
    :source-question-id="relationSourceQuestionId || ''"
    @close="relationSourceQuestionId = null"
    @linked="toast.success('已建立双向关联')"
  />
</template>
