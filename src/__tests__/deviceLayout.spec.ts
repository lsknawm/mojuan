// @vitest-environment happy-dom
import { createApp, defineComponent, h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useDeviceLayout } from '@/composables/useDeviceLayout';
import { useSettingsStore } from '@/stores/settings';

function setWindowWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
}

describe('useDeviceLayout responsive tablet and desktop breakpoints', () => {
  let originalWidth = 1280;
  let pinia = createPinia();

  beforeEach(() => {
    originalWidth = window.innerWidth;
    pinia = createPinia();
    setActivePinia(pinia);
  });

  afterEach(() => {
    setWindowWidth(originalWidth);
  });

  function mountLayoutHarness() {
    let api!: ReturnType<typeof useDeviceLayout>;
    const Comp = defineComponent({
      setup() {
        api = useDeviceLayout();
        return () => h('div');
      },
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const app = createApp(Comp);
    app.use(pinia);
    app.mount(host);
    return {
      api,
      wrapper: {
        unmount() {
          app.unmount();
          host.remove();
        },
      },
    };
  }

  it('classifies mobile (<768), tablet portrait (768-1023), compact tablet landscape (1024-1279), and desktop (>=1280)', () => {
    setWindowWidth(390);
    const { wrapper, api } = mountLayoutHarness();
    const settingsStore = useSettingsStore();
    settingsStore.settings.layoutPreference = 'auto';

    expect(api.effectiveLayout.value).toBe('mobile');
    expect(api.isMobile.value).toBe(true);
    expect(api.isTablet.value).toBe(false);
    expect(api.isPc.value).toBe(false);
    expect(api.isCompactDesktop.value).toBe(false);
    expect(api.useMobileInterface.value).toBe(true);

    for (const width of [768, 820, 1023]) {
      setWindowWidth(width);
      expect(api.effectiveLayout.value).toBe('tablet');
      expect(api.isTablet.value).toBe(true);
      expect(api.isMobile.value).toBe(false);
      expect(api.isPc.value).toBe(false);
      expect(api.isCompactDesktop.value).toBe(false);
      expect(api.useMobileInterface.value).toBe(true);
    }

    for (const width of [1024, 1180, 1279]) {
      setWindowWidth(width);
      expect(api.effectiveLayout.value).toBe('pc');
      expect(api.isPc.value).toBe(true);
      expect(api.isCompactDesktop.value).toBe(true);
      expect(api.useMobileInterface.value).toBe(false);
    }

    setWindowWidth(1440);
    expect(api.effectiveLayout.value).toBe('pc');
    expect(api.isPc.value).toBe(true);
    expect(api.isCompactDesktop.value).toBe(false);
    expect(api.useMobileInterface.value).toBe(false);

    wrapper.unmount();
  });

  it('honors explicit layoutPreference overrides including tablet', () => {
    setWindowWidth(1440);
    const { wrapper, api } = mountLayoutHarness();
    const settingsStore = useSettingsStore();

    settingsStore.settings.layoutPreference = 'tablet';
    expect(api.effectiveLayout.value).toBe('tablet');
    expect(api.isTablet.value).toBe(true);
    expect(api.isCompactDesktop.value).toBe(false);
    expect(api.useMobileInterface.value).toBe(true);

    settingsStore.settings.layoutPreference = 'mobile';
    expect(api.effectiveLayout.value).toBe('mobile');
    expect(api.isMobile.value).toBe(true);
    expect(api.useMobileInterface.value).toBe(true);

    setWindowWidth(390);
    settingsStore.settings.layoutPreference = 'pc';
    expect(api.effectiveLayout.value).toBe('pc');
    expect(api.isPc.value).toBe(true);
    expect(api.isCompactDesktop.value).toBe(true);
    expect(api.useMobileInterface.value).toBe(false);

    settingsStore.settings.layoutPreference = 'auto';
    expect(api.effectiveLayout.value).toBe('mobile');

    wrapper.unmount();
  });
});
