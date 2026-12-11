import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useSettingsStore } from '@/stores/settings';

const windowWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1280);
let listenerCount = 0;

function onResize() {
  windowWidth.value = window.innerWidth;
}

export function useDeviceLayout() {
  const settingsStore = useSettingsStore();

  onMounted(() => {
    if (listenerCount === 0 && typeof window !== 'undefined') {
      windowWidth.value = window.innerWidth;
      window.addEventListener('resize', onResize, { passive: true });
    }
    listenerCount += 1;
  });

  onUnmounted(() => {
    listenerCount = Math.max(0, listenerCount - 1);
    if (listenerCount === 0 && typeof window !== 'undefined') {
      window.removeEventListener('resize', onResize);
    }
  });

  const effectiveLayout = computed<'pc' | 'tablet' | 'mobile'>(() => {
    const pref = settingsStore.settings.layoutPreference;
    if (pref === 'pc') return 'pc';
    if (pref === 'tablet') return 'tablet';
    if (pref === 'mobile') return 'mobile';
    if (windowWidth.value >= 1024) return 'pc';
    if (windowWidth.value < 768) return 'mobile';
    return 'tablet';
  });

  const isPc = computed(() => effectiveLayout.value === 'pc');
  const isTablet = computed(() => effectiveLayout.value === 'tablet');
  const isMobile = computed(() => effectiveLayout.value === 'mobile');
  const isCompactDesktop = computed(
    () => effectiveLayout.value === 'pc' && windowWidth.value < 1280,
  );
  const useMobileInterface = computed(() => effectiveLayout.value !== 'pc');

  return {
    windowWidth,
    effectiveLayout,
    isPc,
    isTablet,
    isMobile,
    isCompactDesktop,
    useMobileInterface,
  };
}
