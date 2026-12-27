import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  InjectionToken,
  NgZone,
  OnDestroy,
  Signal,
  TemplateRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal
} from '@angular/core';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { KODON_TOAST_CONFIG, getSwipeDirections } from './provide-toast';
import { CONTROLS, KodonToastStack, KodonToastStacks } from './toast-stack';

export type KodonToastVariant = 'error' | 'success' | 'info' | 'warning' | 'loading';

/** How a toast leaves when it isn't swiped: slide down and away, or pop in place. */
export type KodonToastExit = 'slide' | 'pop';

/** A button in the toast, beside the ×. */
export interface KodonToastAction {
  label: string;
  /**
   * The toast closes after this, unless this gives it something new to show. A “Retry” can
   * turn its error into a loading toast with the same id.
   */
  onClick: () => void;
}

/** What a toast shows. KodonToast replaces it when a toast is updated by id. */
export interface KodonToastState {
  message: string;
  variant: KodonToastVariant;
  icon?: TemplateRef<unknown>;
  /** Milliseconds before it closes itself. Infinity keeps it until dismissed or updated. */
  duration: number;
  /** How many toasts this one stands for after grouping. 1 shows no count. */
  count: number;
  /** Progress from 0 to 1 for the bar along the bottom; undefined hides it. */
  progress?: Signal<number | undefined>;
  action?: KodonToastAction;
  /** Its action is an undo, which runs out along with the toast. */
  undoable?: boolean;
}

/** What KodonToast gives a toast when it makes one. */
export interface KodonToastContext {
  id: string;
  state: Signal<KodonToastState>;
  stack: KodonToastStack;
  /** @internal Called when it starts to leave. It can't be updated any more. */
  onLeave(): void;
  /** @internal Takes it off the page. */
  remove(): void;
}

/** @internal */
export const KODON_TOAST_CONTEXT = new InjectionToken<KodonToastContext>('KODON_TOAST_CONTEXT');

/** Where a swiped toast goes once it's let go, in pixels. */
interface KodonSwipe {
  axis: 'x' | 'y';
  distance: number;
}

/**
 * How long a toast takes to leave, in ms. It's out of sight sooner, but the others need 350 ms
 * to close up, and if it comes off the page before that, they skip on iPhones.
 */
const EXIT = 400;

/** The longest setTimeout can wait, about 24 days. Anything over that, like Infinity, fires at once. */
const LONGEST = 2 ** 31 - 1;

/**
 * A throw: this far at least, in px, because less is a click that slipped, and this fast
 * while the pointer was moving, in px per ms. It still counts if the toast is let go within
 * so many ms of the pointer coming to rest.
 */
const THROW = { distance: 10, speed: 0.11, patience: 300 };

/** How long a toast has to be in view before it counts as seen, in ms. */
const SEEN = 1000;

/**
 * Toast component following Sonner-style animations.
 * Uses CSS transitions instead of keyframes for smooth interruption/retargeting.
 * @see https://emilkowal.ski/ui/building-a-toast-component
 */
@Component({
  selector: 'kodon-toast',
  standalone: true,
  imports: [NgTemplateOutlet],
  host: {
    // Only so it can be given the focus when the toast that had it leaves.
    tabindex: '-1',
    '[attr.data-variant]': 'context.state().variant',
    '[attr.data-updated]': 'updated() || null',
    '[attr.data-progress]': 'context.state().progress?.() !== undefined || null',
    '[attr.data-front]': 'ahead().length === 0',
    '[attr.data-visible]': 'ahead().length < config.maxToasts',
    '[attr.data-expanded]': 'stack.expanded()',
    '[attr.data-swiping]': 'swiping()',
    '[attr.data-paused]': '(context.state().undoable && !counting()) || null',
    '[style.z-index]': '-ahead().length',
    '[style.--kodon-gap.px]': 'config.gap',
    '[style.--kodon-behind]': 'ahead().length',
    '[style.--kodon-offset.px]': 'offset()',
    '[style.--kodon-front-height.px]': 'frontHeight()',
    '[style.--kodon-swipe-x]': 'swipe().x',
    '[style.--kodon-swipe-y]': 'swipe().y'
  },
  template: `
    @let s = context.state();
    <div class="kodon-toast-content">
      @if (s.icon) {
        <ng-container *ngTemplateOutlet="s.icon" />
      } @else {
        <span class="kodon-toast-icon">
          <!-- Keyed on the variant, so an update swaps in a fresh icon that pops in. They're from
               Lucide: https://lucide.dev, ISC License, © Lucide Icons and Contributors. -->
          @for (variant of [s.variant]; track variant) {
            <svg
              [class.kodon-toast-spinner]="variant === 'loading'"
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              @switch (variant) {
                @case ('error') {
                  <circle cx="12" cy="12" r="10" />
                  <path d="m15 9-6 6" />
                  <path d="m9 9 6 6" />
                }
                @case ('success') {
                  <circle cx="12" cy="12" r="10" />
                  <path d="m16 9-5.5 5.5L8 12" />
                }
                @case ('warning') {
                  <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
                  <path d="M12 9v4" />
                  <path d="M12 17h.01" />
                }
                @case ('info') {
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 16v-4" />
                  <path d="M12 8h.01" />
                }
                @case ('loading') {
                  <path d="M21 12a9 9 0 1 1-6.219-8.56" />
                }
              }
            </svg>
          }
        </span>
      }
      <!-- Keyed on the text, so an update swaps in a fresh span that fades in. -->
      @for (message of [s.message]; track message) {
        <span class="kodon-toast-message">{{ message }}</span>
      }
      @if (s.count > 1) {
        <!-- Keyed on the count, so each new one pops in. -->
        @for (count of [s.count]; track count) {
          <span class="kodon-toast-count" [attr.aria-label]="count + ' times'">×{{ count }}</span>
        }
      }
      @if (s.action; as action) {
        <button type="button" class="kodon-toast-action" (click)="act(action)">
          @if (s.undoable) {
            <!-- The time left to undo. Keyed on the state, so each update fills it up again. -->
            @for (state of [s]; track state) {
              <span class="kodon-toast-time" [style.--kodon-time.ms]="state.duration"></span>
            }
          }
          {{ action.label }}
        </button>
      }
      <button
        type="button"
        class="kodon-toast-close"
        (click)="dismiss('pop')"
        aria-label="Dismiss toast"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
      @let progress = s.progress?.();
      @if (progress !== undefined) {
        <span
          class="kodon-toast-progress"
          role="progressbar"
          aria-valuemin="0"
          aria-valuemax="100"
          [attr.aria-valuenow]="percent(progress)"
          [style.--kodon-progress]="clamp(progress)"
        ></span>
      }
    </div>
  `,
  // Three files, because Angular limits the size of each. New apps warn at 4 kB, and the build
  // fails at 8 kB, or at 4 kB in projects that began with an older Angular.
  styleUrls: ['./_toast-colors.scss', './_toast-visuals.scss', './toast.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class KodonToastComponent implements OnDestroy {
  public readonly context = inject(KODON_TOAST_CONTEXT);
  public readonly stack = this.context.stack;
  public readonly element: HTMLElement = inject(ElementRef).nativeElement;
  protected readonly config = inject(KODON_TOAST_CONFIG);
  private readonly _stacks = inject(KodonToastStacks);
  private readonly _document = inject(DOCUMENT);
  private readonly _zone = inject(NgZone);
  private readonly _listeners = new AbortController();

  /** @internal Its full height, though a folded stack draws it at the front toast's. */
  public readonly height = signal(0);

  /** @internal True while it's pressed, which stops its countdown and keeps its stack open. */
  public readonly held = signal(false);

  /** @internal True once it has started to leave, by timing out, × or a swipe. */
  public readonly leaving = signal(false);

  /** @internal Out of sight, and waiting for the stack to take it off the page. */
  public hasLeft = false;

  /**
   * The toasts in front of it, newest first. Its whole place in the stack follows from these.
   * One that's leaving no longer counts, so the rest close up right away. It stays put itself.
   */
  protected readonly ahead = linkedSignal<readonly KodonToastComponent[], readonly KodonToastComponent[]>({
    source: () => {
      const toasts = this.stack.toasts();
      return toasts.slice(0, toasts.indexOf(this)).filter(toast => !toast.leaving());
    },
    computation: (ahead, previous) => (previous && this.leaving() ? previous.value : ahead)
  });

  /** How far it moves when the stack opens. */
  protected readonly offset = computed(() =>
    this.ahead().reduce((sum, toast) => sum + toast.height() + this.config.gap, 0)
  );

  protected readonly frontHeight: Signal<number> = computed(() => (this.ahead()[0] ?? this).height());

  protected readonly swiping = signal(false);

  /** How far it has been dragged, in pixels. */
  protected readonly swipe = signal({ x: 0, y: 0 });

  /** Set once the toast has been updated in place, so only swaps animate, not the first render. */
  protected readonly updated = signal(false);

  /** Whether its time is running down, for the button of an undo to run out with it. */
  protected readonly counting = signal(false);

  /** Milliseconds left on screen, and the moment they started to run down. */
  private _left = this.context.state().duration;
  private _since = 0;
  private _timeout: ReturnType<typeof setTimeout> | undefined;

  private _press: AbortController | undefined;

  constructor() {
    const el = this.element;
    const { signal } = this._listeners;

    // Before the first render, so a toast at the top of the screen drops in from above.
    const [y, x] = this.stack.placement.split('-') as [string, string];
    el.setAttribute('data-position-x', x);
    el.setAttribute('data-position-y', y);

    el.addEventListener('pointerdown', event => this._onPress(event));

    // Unit tests often run where there's no layout, and so no ResizeObserver.
    if ('ResizeObserver' in globalThis) {
      const observer = new ResizeObserver(([entry]) => {
        const size = entry?.borderBoxSize[0];
        if (size) this.height.set(size.blockSize);
      });
      observer.observe(el);
      signal.addEventListener('abort', () => observer.disconnect());
    }

    effect(() => this._countDown());
    this._document.addEventListener('visibilitychange', () => this._countDown(), { signal });
  }

  ngOnDestroy(): void {
    this._listeners.abort();
    this._press?.abort();
    clearTimeout(this._timeout);
    this.stack.remove(this);
  }

  protected clamp(progress: number): number {
    return Math.min(1, Math.max(0, progress));
  }

  protected percent(progress: number): number {
    return Math.round(this.clamp(progress) * 100);
  }

  /**
   * Dismisses the toast. Timing out slides it away; the × button pops it, like a bubble.
   * Pass 'pop' to get the same exit from your own close control.
   */
  public dismiss(exit: KodonToastExit = 'slide'): void {
    this._leave(exit);
  }

  protected act(action: KodonToastAction): void {
    if (this.leaving()) return;
    const state = this.context.state();
    this._zone.run(() => action.onClick());
    if (this.context.state() === state) this.dismiss('pop');
  }

  /**
   * @internal Called by KodonToast after it replaces the state. The countdown starts over, and
   * a grouped toast gives a small bump so a repeat doesn't go unnoticed.
   */
  public onUpdated(grouped: boolean): void {
    clearTimeout(this._timeout);
    this._timeout = undefined;
    this._left = this.context.state().duration;
    this._countDown();

    if (!this._isSeen()) return;
    this.updated.set(true);
    if (grouped) this._bump();
  }

  /** Rendered, and not hidden at the back of the stack. Animations can be missing in unit tests. */
  private _isSeen(): boolean {
    return this.element.dataset['visible'] === 'true' && 'animate' in this.element;
  }

  /**
   * Starts the countdown or stops it, whichever is right. It stops while the stack is open or
   * the toast is held, and in a hidden tab, where a toast would be gone before anyone sees it.
   */
  private _countDown(): void {
    const now = performance.now();
    if (this._timeout !== undefined) {
      clearTimeout(this._timeout);
      this._timeout = undefined;
      this._left -= now - this._since;
    }

    // More came at once than fit, so nobody has seen this one yet. It waits for its turn.
    const { duration, undoable } = this.context.state();
    const isUnseen = this.ahead().length >= this.config.maxToasts && this._left > duration - SEEN;
    const isWaiting = isUnseen || this.stack.expanded() || this.held();
    // What you can undo is something you did yourself, and it isn't done until the toast
    // closes. That can't wait for you to come back to the tab.
    const isPaused = this._document.hidden ? !undoable : isWaiting;

    const isCounting = !isPaused && !this.leaving() && this._left <= LONGEST;
    this.counting.set(isCounting);
    if (!isCounting) return;
    this._since = now;
    this._timeout = setTimeout(() => this.dismiss(), this._left);
  }

  /**
   * A press holds the toast, and dragging it swipes it toward the edges it sits against. Let
   * go far or fast enough, it carries on the way it was going. Otherwise it springs back.
   */
  private _onPress(press: PointerEvent): void {
    if (press.button === 2 || this.held() || this.leaving()) return;
    this.held.set(true);

    // Pressing × isn't the start of a swipe, nor is a link or a button in your own icon, or the
    // edge of a toast that's folded away behind another.
    const target = press.target as Element;
    const isFolded = this.ahead().length > 0 && !this.stack.expanded();
    const canSwipe = !isFolded && !target.closest(CONTROLS);
    this.swiping.set(canSwipe);

    const directions = getSwipeDirections(this.stack.placement);
    let axis: 'x' | 'y' | undefined; // set by the first movement
    let began = 0; // when that was
    let furthest = 0; // the most it has been out of its place
    let heard = press.timeStamp; // when the pointer last said anything
    let last = press;
    let speed = 0; // pixels per ms

    /** Whether going this far along the axis is toward an edge the toast can leave by. */
    const isWayOut = (moved: number) =>
      directions.includes(axis === 'x' ? (moved > 0 ? 'right' : 'left') : moved > 0 ? 'bottom' : 'top');

    const letGo = () => {
      this._press?.abort();
      this.held.set(false);
      this.stack.linger(400);
    };
    const springBack = () => {
      letGo();
      this.swiping.set(false);
      this.swipe.set({ x: 0, y: 0 });
    };

    /** Moves the toast with the pointer, and keeps up with how fast that goes. */
    const follow = (event: PointerEvent) => {
      const x = event.clientX - press.clientX;
      const y = event.clientY - press.clientY;
      if (!axis && Math.max(Math.abs(x), Math.abs(y)) > 1) {
        axis = Math.abs(x) > Math.abs(y) ? 'x' : 'y';
        began = event.timeStamp;
      }
      if (!axis) return;

      // Mostly the latest movement, evened out with a little of what came before. A pointer
      // that says nothing for a while was at rest until just now.
      const step = axis === 'x' ? event.clientX - last.clientX : event.clientY - last.clientY;
      const ms = Math.min(event.timeStamp - last.timeStamp, 32);
      if (ms > 0) {
        speed = (0.7 * step) / ms + 0.3 * speed;
        last = event;
      }

      // It resists being dragged any other way than off the screen.
      const moved = axis === 'x' ? x : y;
      const distance = isWayOut(moved) ? moved : moved / (1.5 + Math.abs(moved) / 20);
      furthest = Math.max(furthest, Math.abs(distance));
      this.swipe.set(axis === 'x' ? { x: distance, y: 0 } : { x: 0, y: distance });
    };

    const onUp = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      const moved = this.swipe().x + this.swipe().y; // one of them is always 0
      const sign = Math.sign(moved);
      const went = Math.abs(moved);

      // A throw is judged by the stroke alone: how far it went in the time the pointer was
      // moving. Counted from the press, no throw on a trackpad would be quick enough: there
      // you press, flick, and let go a moment after your hand has stopped.
      const stroke = last.timeStamp - began;
      const rest = event.timeStamp - last.timeStamp;
      const isThrown =
        went >= THROW.distance &&
        went > THROW.speed * stroke &&
        rest <= THROW.patience &&
        furthest - went <= 10; // pulled back, it stays
      const isFar = went >= this.config.swipeThreshold;
      if (!axis || !isWayOut(moved) || !(isFar || isThrown)) return springBack();

      letGo();
      // Let go while it moves, it carries on at that speed. Let go at rest, it has none, unless
      // it was thrown a moment before: then it leaves as fast as that was.
      const pace = rest <= 80 ? sign * speed : isThrown ? went / Math.max(stroke, 16) : 0;
      // The easing starts out at 1.84 times its average speed, so going this far in the 250 ms
      // it takes means it starts at the speed it already had.
      const reach = (pace * 250) / 1.84;
      this._leave({ axis, distance: sign * Math.min(400, Math.max(40, reach)) });
    };

    const onMove = (event: PointerEvent) => {
      if (event.pointerId !== press.pointerId) return;
      // The button is up already. A trackpad says so with its last movement, a moment before
      // the release itself, and that movement is still part of the swipe. After a silence, the
      // button was let go where nothing could tell: behind a context menu, for example.
      const isUp = event.pointerType === 'mouse' && !event.buttons;
      if (isUp && event.timeStamp - heard > 250) return springBack();
      heard = event.timeStamp;
      if (canSwipe) follow(event);
      if (isUp) onUp(event);
    };

    // The phone took the gesture over, for a call or a swipe of its own.
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === press.pointerId) springBack();
    };

    // On the document, because a press on × can end anywhere.
    const { signal } = (this._press = new AbortController());
    this._document.addEventListener('pointermove', onMove, { signal, capture: true });
    this._document.addEventListener('pointerup', onUp, { signal, capture: true });
    this._document.addEventListener('pointercancel', onCancel, { signal, capture: true });

    // Nothing else on the page reacts while the toast is dragged over it.
    if (canSwipe) target.setPointerCapture(press.pointerId);
  }

  /** Sends the toast off, and takes it off the page once it's out of sight. */
  private _leave(exit: KodonToastExit | KodonSwipe): void {
    if (this.leaving()) return;
    this.leaving.set(true);
    this._press?.abort();
    this._countDown();
    this.context.onLeave();
    this._stacks.passFocus(this, typeof exit === 'object');
    this.element.setAttribute('data-exit', '');
    this.stack.linger(600);

    // A hidden tab saves its animations for when you're back, and then it should already be gone.
    if (!this._isSeen() || this._document.hidden) {
      queueMicrotask(() => this.context.remove());
      return;
    }
    const onFinish = () => {
      this.hasLeft = true;
      this.stack.sweep();
    };
    this._animateExit(exit).finished.then(onFinish, onFinish);
  }

  private _animateExit(exit: KodonToastExit | KodonSwipe): Animation {
    const play = (frames: Keyframe[]) => this.element.animate(frames, { duration: EXIT, fill: 'forwards' });
    /** When a frame comes, in ms. The last one is held until the end. */
    const at = (ms: number) => ms / EXIT;

    // With reduced motion, every exit is a plain fade.
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return play([{ opacity: 1 }, { opacity: 0, offset: at(150) }, { opacity: 0 }]);
    }

    if (typeof exit === 'object') {
      const move = `translate${exit.axis.toUpperCase()}`;
      const gone = { transform: `${move}(${exit.distance}px)`, opacity: 0 };
      return play([
        { transform: `${move}(0)`, opacity: 1, easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)' },
        { ...gone, offset: at(250) },
        gone
      ]);
    }

    if (exit === 'pop') {
      // Swells a little, then shrinks into its centre as it fades, sharp until it starts to shrink.
      const gone = { transform: 'scale(0.5)', opacity: 0, filter: 'blur(1px)' };
      return play([
        { transform: 'scale(1)', opacity: 1, filter: 'blur(0px)', easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        {
          transform: 'scale(1.02)',
          opacity: 1,
          filter: 'blur(0px)',
          offset: at(54),
          easing: 'cubic-bezier(0.55, 0, 1, 0.45)'
        },
        { ...gone, offset: at(180) },
        gone
      ]);
    }

    // Out the way it came in: down for bottom placements, up for top ones.
    const away = this.stack.placement.startsWith('top') ? '-110%' : '110%';
    const gone = { transform: `translateY(${away})`, opacity: 0, filter: 'blur(2px)' };
    return play([
      { transform: 'translateY(0)', opacity: 1, filter: 'blur(0px)', easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)' },
      { ...gone, offset: at(350) },
      gone
    ]);
  }

  private _bump(): void {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // The scale property, so it composes with the stack's transforms instead of replacing them.
    this.element.animate([{ scale: 1 }, { scale: 1.03, offset: 0.35 }, { scale: 1 }], {
      duration: 260,
      easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)'
    });
  }
}
