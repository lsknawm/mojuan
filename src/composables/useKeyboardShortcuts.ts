import { onMounted, onUnmounted } from 'vue';

export interface KeyboardShortcutHandlers {
  isDisabled?: () => boolean;
  onSelectChoice: (label: string) => void;
  onEnter: () => void;
  onPrev: () => void;
  onNext: () => void;
  onToggleAnalysis: () => void;
  onToggleStar: () => void;
  onToggleDoubt: () => void;
  onShowHelp: () => void;
  onEscape: () => void;
}

function isInputFocused(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers) {
  function onKeyDown(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === 'Escape') {
      handlers.onEscape();
      return;
    }

    if (isInputFocused(e.target)) return;
    if (handlers.isDisabled?.()) return;

    const key = e.key;
    const upper = key.toUpperCase();

    if (key >= '1' && key <= '4') {
      e.preventDefault();
      const labels = ['A', 'B', 'C', 'D'];
      handlers.onSelectChoice(labels[Number(key) - 1]);
      return;
    }

    if (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D') {
      e.preventDefault();
      handlers.onSelectChoice(upper);
      return;
    }

    if (key === 'Enter') {
      e.preventDefault();
      handlers.onEnter();
      return;
    }

    if (key === 'ArrowLeft') {
      e.preventDefault();
      handlers.onPrev();
      return;
    }

    if (key === 'ArrowRight') {
      e.preventDefault();
      handlers.onNext();
      return;
    }

    if (key === ' ') {
      e.preventDefault();
      handlers.onToggleAnalysis();
      return;
    }

    if (upper === 'S') {
      e.preventDefault();
      handlers.onToggleStar();
      return;
    }

    if (upper === 'M') {
      e.preventDefault();
      handlers.onToggleDoubt();
      return;
    }

    if (key === '?' || (key === '/' && e.shiftKey)) {
      e.preventDefault();
      handlers.onShowHelp();
    }
  }

  onMounted(() => {
    window.addEventListener('keydown', onKeyDown);
  });

  onUnmounted(() => {
    window.removeEventListener('keydown', onKeyDown);
  });
}
