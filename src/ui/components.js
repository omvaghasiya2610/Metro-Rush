/**
 * Shared accessible DOM UI helpers for dialogs, keyboard tabs, and cards.
 */

export function closeDialogSmoothly(dialog) {
  if (!dialog?.open) return;
  if (typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    dialog.close();
    return;
  }
  dialog.dataset.closing = 'true';
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    delete dialog.dataset.closing;
    if (dialog.open) dialog.close();
  };
  dialog.addEventListener('transitionend', finish, { once: true });
  setTimeout(finish, 320);
}

/**
 * Attaches ARIA-compliant ArrowLeft/ArrowRight/Home/End keyboard switching to tab lists.
 * @param {HTMLElement[]} tabButtons
 * @param {(btn: HTMLElement) => void} onSelect
 */
export function attachTabKeyboard(tabButtons, onSelect) {
  tabButtons.forEach((btn, idx) => {
    btn.addEventListener('keydown', (e) => {
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabButtons.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabButtons.length) % tabButtons.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabButtons.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        const target = tabButtons[nextIdx];
        target.focus();
        onSelect(target);
      }
    });
  });
}

/**
 * Installs closedBy="any" click-outside backdrop dismissal fallback for older browsers.
 */
export function installDialogOutsideDismissFallback() {
  if (typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const d of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    d.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, d);
    });
    d.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, d)) closeDialogSmoothly(d);
    });
  }
}

/**
 * Binds the reusable confirmation dialog (#confirm-dialog) for shop purchases and destructive actions.
 * @param {{
 *   dialog: HTMLDialogElement | null,
 *   previewEl: HTMLElement | null,
 *   titleEl: HTMLElement | null,
 *   descEl: HTMLElement | null,
 *   costEl: HTMLElement | null,
 *   confirmBtn: HTMLButtonElement | null,
 *   cancelBtn: HTMLButtonElement | null,
 * }} els
 * @param {{ onConfirmClick?: () => void, onCancelClick?: () => void }} [hooks]
 */
export function createConfirmController(els, hooks = {}) {
  let pendingAction = null;

  const closeConfirm = () => {
    pendingAction = null;
    if (els.dialog?.open) {
      closeDialogSmoothly(els.dialog);
    }
  };

  els.confirmBtn?.addEventListener('click', () => {
    const fn = pendingAction;
    pendingAction = null;
    if (els.dialog?.open) {
      els.dialog.close();
    }
    hooks.onConfirmClick?.();
    fn?.();
  });

  els.cancelBtn?.addEventListener('click', () => {
    hooks.onCancelClick?.();
    closeConfirm();
  });

  els.dialog?.addEventListener('close', () => {
    pendingAction = null;
  });

  return {
    /**
     * Opens the confirmation modal with a preview, description, cost summary, and commit callback.
     */
    ask({ previewHtml = '', title = 'Confirm Action', desc = '', costText = '', confirmLabel = 'Confirm', danger = false, onConfirm }) {
      if (!els.dialog || typeof onConfirm !== 'function') {
        onConfirm?.();
        return;
      }
      pendingAction = onConfirm;
      if (els.previewEl) {
        els.previewEl.innerHTML = previewHtml;
        els.previewEl.hidden = !previewHtml;
      }
      if (els.titleEl) els.titleEl.textContent = title;
      if (els.descEl) els.descEl.textContent = desc;
      if (els.costEl) {
        els.costEl.textContent = costText;
        els.costEl.hidden = !costText;
      }
      if (els.confirmBtn) {
        els.confirmBtn.textContent = confirmLabel;
        els.confirmBtn.classList.toggle('btn-danger-solid', Boolean(danger));
      }
      if (!els.dialog.open) {
        els.dialog.showModal();
      }
    },
    close: closeConfirm,
    isOpen: () => Boolean(els.dialog?.open),
  };
}
