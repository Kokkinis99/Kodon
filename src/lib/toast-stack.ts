import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { DestroyRef, Injectable, NgZone, PLATFORM_ID, inject, signal } from '@angular/core';
import type { KodonToastPlacement } from './provide-toast';
import type { KodonToastComponent } from './toast.component';

const PLACEMENTS: KodonToastPlacement[] = [
  'top-start',
  'top-center',
  'top-end',
  'bottom-start',
  'bottom-center',
  'bottom-end'
];

/** Open modals, popovers and fullscreen elements: the browser draws these over any z-index. */
const TOP_LAYER = ':is(:modal, :popover-open, :fullscreen):not([data-kodon-toasts])';

/**
 * Modal dialogs and fullscreen elements, which make the rest of the page inert, less the ones
 * that can't take the toasts in.
 */
const MODAL = ':modal:not(html, video, iframe, canvas, img, object, embed)';

/** A press on one of these is for that, and not for the toast it's in. */
export const CONTROLS = 'a, button, input, select, textarea';

/** What a toast inherits from around it. A dialog can have its own font, or centre its text. */
const INHERITED = ['font-family', 'font-size', 'font-style', 'font-weight', 'letter-spacing', 'line-height', 'text-align', 'text-transform'];

/** The toasts in one corner of the screen. */
export class KodonToastStack {
  readonly placement: KodonToastPlacement;
  readonly element: HTMLElement;

  /** Newest first. One that's leaving stays in here until it's gone. */
  readonly toasts = signal<readonly KodonToastComponent[]>([]);

  /**
   * Opened out so every toast can be read: while a mouse is over it or the keyboard is in it,
   * or once a finger has tapped it.
   */
  readonly expanded = signal(false);

  private readonly _document: Document;
  private _isTapped = false;
  private _lingering = 0;
  private _covered = false;
  private _watching: AbortController | undefined;

  constructor(placement: KodonToastPlacement, document: Document) {
    this.placement = placement;
    this._document = document;
    const el = (this.element = document.createElement('section'));

    const attributes = {
      // Screen readers announce what's added to a live region.
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'false',
      // For F6, which brings the keyboard here.
      tabindex: '-1',
      'data-kodon-toasts': placement,
      // Keeps the toasts usable while a dialog from ng-primitives is open.
      'data-ngp-modal-exempt': ''
    };
    for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);

    const isTop = placement.startsWith('top');
    const isCentred = placement.endsWith('center');
    Object.assign(el.style, {
      position: 'fixed',
      zIndex: '9999999',
      [isTop ? 'top' : 'bottom']: '24px',
      [placement.endsWith('end') ? 'right' : 'left']: isCentred ? '50%' : '24px'
    });

    // Not mouseenter: a phone sends that too when × is tapped, just before the click. The stack
    // would start to open as the toast leaves, and the next one would jump.
    el.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse') this.expanded.set(true);
    });
    el.addEventListener('pointerleave', event => {
      if (event.pointerType === 'mouse') this._fold();
    });

    let pointerType = 'mouse';
    el.addEventListener('pointerdown', event => (pointerType = event.pointerType));
    el.addEventListener('click', event => {
      if (pointerType === 'mouse' || (event.target as Element).closest(CONTROLS)) return;
      this._isTapped = true;
      this.expanded.set(true);
    });

    // A click on × puts the focus there too, but only the keyboard's shows, and opens the stack.
    el.addEventListener('focusin', () => {
      if (this._hasKeyboard()) this.expanded.set(true);
    });
    el.addEventListener('focusout', event => {
      if (!el.contains(event.relatedTarget as Node | null)) this._fold();
    });

    // Inside a dialog (see _raise), a press on a toast isn't a press on the dialog. Some
    // dialogs close when they're pressed outside their box, which is where the toasts are.
    for (const type of ['pointerdown', 'mousedown', 'click']) {
      el.addEventListener(type, event => {
        if (el.parentNode !== document.body) event.stopPropagation();
      });
    }
  }

  /** Puts a new toast on the page, in front of the others. */
  add(toast: KodonToastComponent): void {
    if (!this.toasts().length) this._watch();
    this._raise();
    this.element.append(toast.element);
    // Measuring it also settles its styles as they are now, just outside its place. That's
    // where it slides in from once Angular has rendered it.
    toast.height.set(toast.element.offsetHeight);
    this.toasts.update(toasts => [toast, ...toasts]);
  }

  remove(toast: KodonToastComponent): void {
    toast.element.remove();
    this.toasts.update(toasts => toasts.filter(other => other !== toast));
    if (this.toasts().length) return;
    this._close();
    this._watching?.abort();
  }

  /**
   * Takes the toasts that have left off the page, together, once the last of them is out of
   * sight. Someone closing them quickly would see the rest skip each time one is taken away.
   */
  sweep(): void {
    const leaving = this.toasts().filter(toast => toast.leaving());
    if (!leaving.every(toast => toast.hasLeft)) return;
    for (const toast of leaving) toast.context.remove();
  }

  /**
   * Keeps an open stack open for a moment, though the pointer may be outside it. A toast that
   * leaves or springs back moves out from under the pointer, and folding the stack right then
   * would pull the rest away from someone closing them one by one.
   */
  linger(ms: number): void {
    this._lingering++;
    setTimeout(() => {
      this._lingering--;
      if (!this.element.matches(':hover')) this._fold();
    }, ms);
  }

  /** Folds the stack once nothing keeps it open. */
  private _fold(): void {
    const isInUse = this._isTapped || this._lingering || this._hasKeyboard();
    if (!isInUse && !this.toasts().some(toast => toast.held())) this._close();
  }

  private _hasKeyboard(): boolean {
    const el = this.element;
    return el.matches(':focus-visible') || !!el.querySelector(':focus-visible');
  }

  private _close(): void {
    this._isTapped = false;
    this.expanded.set(false);
  }

  /**
   * For as long as there are toasts, keeps them above dialogs and usable there, and folds the
   * stack when a finger taps somewhere else.
   *
   * Modals, CDK overlays (Angular Material's dialogs, menus and selects) and fullscreen
   * elements open in the browser's top layer, where no z-index can reach them. When one is
   * open, the stack joins it there as a popover; the last one in is on top.
   */
  private _watch(): void {
    const el = this.element;
    const doc = this._document;
    const { signal } = (this._watching = new AbortController());

    // There's no telling what has opened since the last toast left.
    this._covered = true;

    // Something is opening over the toasts. Opened from code, it's there once that code has
    // run; opened by the browser, by the next frame. Either way they're back on top in time.
    const follow = (event: Event) => {
      if ((event as ToggleEvent).newState === 'closed') return;
      const opening = event.target as Element;
      // The toasts themselves, or a popover opened from inside one.
      if (opening.closest?.('[data-kodon-toasts]')) return;
      this._covered = true;
      // Until then the pointer is on what opened, which isn't a reason to fold the stack.
      this.linger(100);
      queueMicrotask(() => {
        if (opening.matches?.(TOP_LAYER)) this._raise();
      });
      requestAnimationFrame(() => this._raise());
    };
    const onPress = (event: Event) => {
      if (this._isTapped && !el.contains(event.target as Node)) this._close();
    };
    doc.addEventListener('pointerdown', onPress, { capture: true, signal });
    doc.addEventListener('beforetoggle', follow, { capture: true, signal });
    doc.addEventListener('fullscreenchange', follow, { signal });

    // A dialog opened, or the one holding the toasts closed or was taken off the page.
    const observer = new MutationObserver(changes => {
      if (!el.isConnected || changes.some(change => change.type === 'attributes')) this._raise();
    });
    observer.observe(doc, { subtree: true, childList: true, attributeFilter: ['open'] });
    signal.addEventListener('abort', () => observer.disconnect());
  }

  /** Puts the stack where its toasts can be seen and used, if it isn't there already. */
  private _raise(): void {
    const el = this.element;
    const doc = this._document;
    // Older browsers have no way up there.
    if (!('showPopover' in el)) return;

    // Outside an open modal nothing can be clicked or is read out, so the stack lives in the
    // top one, the one with the focus, until it closes. It goes in before the last child
    // because that one often has styles of its own, like no margin below it.
    const modals = doc.querySelectorAll(MODAL);
    const home = doc.activeElement?.closest(MODAL) ?? modals[modals.length - 1] ?? doc.body;
    if (el.parentNode !== home) {
      const onPage = home === doc.body;
      home.insertBefore(el, onPage ? null : home.lastElementChild);
      // A toast looks the same in there as it does on the page.
      const page = getComputedStyle(doc.body);
      for (const name of INHERITED) el.style.setProperty(name, onPage ? '' : page.getPropertyValue(name));
      this._covered = true;
    }

    if (!this._covered) return;
    this._covered = false;

    // With nothing else up there it's on top already, or its z-index will do.
    const isOpen = el.matches(':popover-open');
    if ((isOpen || !el.popover) && !doc.querySelector(TOP_LAYER)) return;

    if (!el.popover) {
      el.popover = 'manual';
      // Drop the browser's own popover look, a bordered box in the middle of the page.
      Object.assign(el.style, {
        margin: '0',
        border: '0',
        padding: '0',
        overflow: 'visible',
        background: 'none',
        color: 'inherit',
        pointerEvents: 'auto' // some dialogs turn presses off outside their box
      });
      for (const side of ['top', 'right', 'bottom', 'left'] as const) el.style[side] ||= 'auto';
    }
    if (isOpen) el.hidePopover();
    el.showPopover();

    // Back in view, the toasts that were already there would all play their entrance again.
    for (const animation of el.getAnimations({ subtree: true })) {
      if (animation instanceof CSSTransition) animation.finish();
    }
  }
}

/** Every stack, and the keyboard's way in and out of them: F6 goes to the toasts and back. */
@Injectable({ providedIn: 'root' })
export class KodonToastStacks {
  private readonly _document = inject(DOCUMENT);
  private readonly _stacks = new Map<KodonToastPlacement, KodonToastStack>();

  /** Where the newest toast went. */
  private _latest: KodonToastStack | undefined;

  /** What had the focus before it moved to the toasts, and gets it back once they're gone. */
  private _cameFrom: HTMLElement | null = null;

  /** Whether F6 moved it there, so that F6 again or Escape takes it back. */
  private _cameByF6 = false;

  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;
    const listeners = new AbortController();
    const { signal } = listeners;

    inject(NgZone).runOutsideAngular(() => {
      // All of them up front. A screen reader can miss the first thing added to a live region
      // that has only just appeared itself.
      for (const placement of PLACEMENTS) {
        const stack = new KodonToastStack(placement, this._document);
        this._stacks.set(placement, stack);
        this._document.body.append(stack.element);
      }

      const view = this._document.defaultView!;
      view.addEventListener('keydown', event => this._onF6(event), { signal });
      // Ahead of everything else, so an open dialog doesn't close on the same Escape.
      view.addEventListener('keydown', event => this._onEscape(event), { signal, capture: true });
      view.addEventListener('focusin', event => this._onFocusIn(event), { signal });
      view.addEventListener('focusout', event => this._onFocusOut(event), { signal });
    });

    inject(DestroyRef).onDestroy(() => {
      listeners.abort();
      for (const stack of this._stacks.values()) stack.element.remove();
    });
  }

  /** The stack for a new toast, which F6 goes to from then on. */
  at(placement: KodonToastPlacement): KodonToastStack {
    return (this._latest = this._stacks.get(placement)!);
  }

  /**
   * Called when a toast starts to leave, so the focus isn't lost with it. For someone on the
   * keyboard it goes to the next toast, and otherwise back to where it was on the page.
   */
  passFocus(toast: KodonToastComponent, isSwipe: boolean): void {
    const active = this._document.activeElement;
    const toasts = toast.stack.toasts();
    const index = toasts.indexOf(toast);
    const next = [...toasts.slice(index + 1), ...toasts.slice(0, index).reverse()].find(other => !other.leaving());

    // F6 puts the focus on the stack itself, which keeps it as long as it has toasts.
    if (active === toast.stack.element) {
      if (!next) this._returnFocus();
    } else if (toast.element.contains(active)) {
      if (next && !isSwipe && active!.matches(':focus-visible')) next.element.focus({ preventScroll: true });
      else this._returnFocus();
    }
  }

  private _returnFocus(): void {
    const target = this._cameFrom;
    this._forget();
    // Nothing had it before, and body.focus() would leave it where it is.
    if (target === this._document.body) (this._document.activeElement as HTMLElement | null)?.blur();
    else if (target?.isConnected) target.focus({ preventScroll: true });
  }

  private _forget(): void {
    this._cameFrom = null;
    this._cameByF6 = false;
  }

  private _stackOf(target: EventTarget | null): KodonToastStack | undefined {
    return [...this._stacks.values()].find(stack => stack.element.contains(target as Node | null));
  }

  private _onF6(event: KeyboardEvent): void {
    if (event.key !== 'F6' || event.defaultPrevented) return;

    const current = this._stackOf(this._document.activeElement);
    if (current?.toasts().length) {
      // Someone who came with Tab gets the browser's own F6.
      if (!this._cameByF6) return;
      event.preventDefault();
      this._returnFocus();
      return;
    }

    const stack = [this._latest, ...this._stacks.values()].find(stack => stack?.toasts().length);
    if (!stack) return;
    event.preventDefault();
    stack.element.focus({ preventScroll: true });
    // With nothing focused before, there was nothing for _onFocusIn to note down.
    if (!current) this._cameFrom ??= this._document.body;
    this._cameByF6 = !!this._cameFrom;
  }

  private _onEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.isComposing || !this._cameByF6) return;
    if (!this._stackOf(this._document.activeElement)) return;
    event.preventDefault();
    event.stopPropagation();
    this._returnFocus();
  }

  private _onFocusIn({ target, relatedTarget }: FocusEvent): void {
    const isInside = !!this._stackOf(target);
    // From one toast to another, or back from another window.
    if (isInside && (!relatedTarget || this._stackOf(relatedTarget))) return;
    this._forget();
    if (isInside) this._cameFrom = relatedTarget as HTMLElement;
  }

  private _onFocusOut({ target, relatedTarget }: FocusEvent): void {
    // Not when the whole window loses it: it comes back to the same toast.
    if (this._document.hasFocus() && this._stackOf(target) && !this._stackOf(relatedTarget)) this._forget();
  }
}
