import type { Ref } from 'vue';
import { onUnmounted, watch } from 'vue';

export interface SwipeNavigationOptions {
  targetRef: Ref<HTMLElement | null>;
  onSwipeLeft: () => void;
  onSwipeRight: () => void;
  enabled?: () => boolean;
}

function isInsideScrollableOrInteractive(el: EventTarget | null): boolean {
  let cur = el instanceof HTMLElement ? el : null;
  while (cur) {
    const tag = cur.tagName.toLowerCase();
    if (
      tag === 'pre' ||
      tag === 'code' ||
      tag === 'table' ||
      tag === 'input' ||
      tag === 'textarea' ||
      tag === 'select' ||
      cur.classList.contains('katex-display') ||
      cur.hasAttribute('data-no-swipe')
    ) {
      return true;
    }
    if (cur.scrollWidth > cur.clientWidth + 4) {
      const style = window.getComputedStyle(cur);
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        return true;
      }
    }
    cur = cur.parentElement;
  }
  return false;
}

export function useSwipeNavigation(options: SwipeNavigationOptions) {
  let startX = 0;
  let startY = 0;
  let tracking = false;
  let attachedEl: HTMLElement | null = null;

  function onTouchStart(e: TouchEvent) {
    if (options.enabled && !options.enabled()) return;
    if (e.touches.length !== 1) return;
    if (isInsideScrollableOrInteractive(e.target)) {
      tracking = false;
      return;
    }
    tracking = true;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
  }

  function onTouchEnd(e: TouchEvent) {
    if (!tracking || e.changedTouches.length === 0) return;
    tracking = false;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;

    if (Math.abs(dx) < 58) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.6) return;

    if (dx < 0) {
      options.onSwipeLeft();
    } else {
      options.onSwipeRight();
    }
  }

  function detach(el: HTMLElement | null) {
    if (!el) return;
    el.removeEventListener('touchstart', onTouchStart);
    el.removeEventListener('touchend', onTouchEnd);
    if (attachedEl === el) attachedEl = null;
  }

  function attach(el: HTMLElement | null) {
    if (!el) return;
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    attachedEl = el;
  }

  const stopWatch = watch(
    options.targetRef,
    (nextEl, prevEl) => {
      detach(prevEl ?? attachedEl);
      attach(nextEl);
    },
    { immediate: true },
  );

  onUnmounted(() => {
    stopWatch();
    detach(attachedEl);
  });
}
