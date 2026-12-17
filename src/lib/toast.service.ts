import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import {
  ApplicationRef,
  ComponentRef,
  computed,
  createComponent,
  DestroyRef,
  effect,
  ErrorHandler,
  inject,
  Injectable,
  Injector,
  NgZone,
  PLATFORM_ID,
  Resource,
  ResourceStatus,
  Signal,
  signal,
  TemplateRef,
  untracked,
  WritableSignal
} from '@angular/core';
import { isObservable, lastValueFrom, Observable } from 'rxjs';
import {
  KODON_TOAST_CONTEXT,
  KodonToastAction,
  KodonToastComponent,
  KodonToastContext,
  KodonToastState,
  KodonToastVariant
} from './toast.component';
import { KodonToastStacks } from './toast-stack';
import { KodonBell } from './bell';
import { KODON_TOAST_CONFIG, KodonToastPlacement } from './provide-toast';

export interface KodonToastOptions {
  message: string;
  variant?: KodonToastVariant;
  /** Milliseconds before it closes itself. Infinity keeps it until dismissed. */
  duration?: number;
  icon?: TemplateRef<unknown>;
  /**
   * Show a toast with an id that's already on screen and that toast changes in place
   * instead of a new one stacking on top. Its countdown starts over.
   */
  id?: string;
  /** Overrides the placement from provideKodonToast for this toast. */
  placement?: KodonToastPlacement;
  /**
   * Toasts in the same group collapse into one: the newest message replaces the old one,
   * a count shows how many arrived, and the countdown starts over. Identical toasts
   * (same message and variant) group on their own unless provideKodonToast turns
   * groupDuplicates off. Pass false to always stack this one.
   */
  group?: string | false;
  /**
   * Progress from 0 to 1, drawn as a bar along the bottom of the toast. It follows the
   * signal as it changes; undefined hides the bar.
   */
  progress?: Signal<number | undefined>;
  /** A button in the toast, such as “View” or “Retry”. For an undo, use undo(). */
  action?: KodonToastAction;
}

/** Everything but the message and variant, for the shorthand methods. */
export type KodonToastExtras = Omit<KodonToastOptions, 'message' | 'variant'>;

export interface KodonToastHandle {
  id: string;
  dismiss(): void;
}

export interface KodonToastResourceMessages<T> {
  /** Shown while the resource loads. Leave it out to stay quiet until it settles. */
  loading?: string;
  /** Shown when it resolves. Leave it out to only hear about errors. */
  success?: string | ((value: T) => string);
  error?: string | ((error: unknown) => string);
}

export interface KodonToastPromiseMessages<T> {
  loading: string;
  success: string | ((data: T) => string);
  error: string | ((error: unknown) => string);
}

export interface KodonToastUndo {
  /**
   * Does it for real, once the toast has closed and it's too late to undo. Return a promise
   * or an Observable, such as an HttpClient call, and Kōdon follows it.
   */
  commit: () => unknown;
  /** Puts things back as they were. Called by the button, by Ctrl+Z or ⌘Z, and if commit fails. */
  undo: () => unknown;
  /** Shown if commit fails. Leave it out if your app already tells people about failed requests. */
  error?: string | ((error: unknown) => string);
  /** The button's text. */
  label?: string;
}

interface Entry {
  state: WritableSignal<KodonToastState>;
  toast: KodonToastComponent;
}

/** Something that isn't done yet, because the toast with this id still offers to undo it. */
interface Pending {
  id: string;
  /** What the toast said about it. */
  state: KodonToastState;
  actions: KodonToastUndo;
  placement?: KodonToastPlacement;
}

/** How long there is to undo something, in ms. It takes longer to decide than to read a toast. */
const TIME_TO_UNDO = 8000;

let nextId = 0;

@Injectable({ providedIn: 'root' })
export class KodonToast {
  private readonly _stacks = inject(KodonToastStacks);
  private readonly _config = inject(KODON_TOAST_CONFIG);
  private readonly _zone = inject(NgZone);
  private readonly _injector = inject(Injector);
  private readonly _document = inject(DOCUMENT);
  private readonly _isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  private readonly _bell = this._isBrowser && this._config.bell ? inject(KodonBell) : undefined;
  /** The toasts on screen, less the ones that are leaving. */
  private readonly _entries = new Map<string, Entry>();
  /** The toast on screen for each group. */
  private readonly _groups = new Map<string, string>();
  /** Everything that can still be undone, the latest last. */
  private _pending: Pending[] = [];
  private _isListening = false;

  show(options: KodonToastOptions): KodonToastHandle {
    // Untracked, so an effect() that shows a toast doesn't come to depend on it. Updating the
    // toast would run the effect again, which would update the toast, and so on for good.
    return untracked(() => this._show(options));
  }

  private _show(options: KodonToastOptions, undoable = false): KodonToastHandle {
    // On the server there's no page to show it on, and nobody looking.
    if (!this._isBrowser) return this._handle(options.id ?? `kodon-${++nextId}`);

    const variant = options.variant ?? 'info';
    const group = this._groupOf(options, variant);
    const id = options.id ?? (group !== undefined ? this._groups.get(group) : undefined) ?? `kodon-${++nextId}`;
    const state: KodonToastState = {
      message: options.message,
      variant,
      icon: options.icon,
      duration: options.duration ?? (variant === 'loading' ? Infinity : this._config.duration),
      count: 1,
      progress: options.progress,
      action: options.action,
      undoable
    };

    const existing = this._entries.get(id);
    const grouped = !!existing && options.id === undefined && group !== undefined;
    // The bell is for news: a new toast, one more of the same, or the end of a wait.
    const isNews = !existing || grouped || existing.state().variant !== variant;
    if (isNews && variant !== 'loading') this._zone.runOutsideAngular(() => this._bell?.ring());

    if (existing) {
      // It's about something else now, and no longer offers to undo what it said before.
      if (!grouped) this._commit(id);
      existing.state.set({ ...state, count: grouped ? existing.state().count + 1 : 1 });
      existing.toast.onUpdated(grouped);
      return this._handle(id);
    }

    const current = signal(state);
    const toast = this._create({
      id,
      state: current.asReadonly(),
      stack: this._stacks.at(options.placement ?? this._config.placement),
      // It can't be updated once it's leaving; a new one takes its place.
      onLeave: () => {
        this._entries.delete(id);
        if (group !== undefined && this._groups.get(group) === id) this._groups.delete(group);
        this._commit(id);
      }
    });
    this._entries.set(id, { state: current, toast });
    if (group !== undefined) this._groups.set(group, id);
    return this._handle(id);
  }

  private _create(context: Omit<KodonToastContext, 'remove'>): KodonToastComponent {
    // Asked for only now, so an ErrorHandler can inject KodonToast: ApplicationRef needs it too.
    const app = this._injector.get(ApplicationRef);
    // Outside Angular's zone: a swipe would run change detection on every movement.
    return this._zone.runOutsideAngular(() => {
      const ref: ComponentRef<KodonToastComponent> = createComponent(KodonToastComponent, {
        environmentInjector: app.injector,
        elementInjector: Injector.create({
          providers: [{ provide: KODON_TOAST_CONTEXT, useValue: { ...context, remove: () => ref.destroy() } }]
        })
      });
      context.stack.add(ref.instance);
      app.attachView(ref.hostView);
      return ref.instance;
    });
  }

  error(message: string, extras?: number | KodonToastExtras): KodonToastHandle {
    return this.show({ ...this._extras(extras), message, variant: 'error' });
  }

  success(message: string, extras?: number | KodonToastExtras): KodonToastHandle {
    return this.show({ ...this._extras(extras), message, variant: 'success' });
  }

  warning(message: string, extras?: number | KodonToastExtras): KodonToastHandle {
    return this.show({ ...this._extras(extras), message, variant: 'warning' });
  }

  info(message: string, extras?: number | KodonToastExtras): KodonToastHandle {
    return this.show({ ...this._extras(extras), message, variant: 'info' });
  }

  /** A toast with a spinner that stays until you update it by id or dismiss it. */
  loading(message: string, extras?: KodonToastExtras): KodonToastHandle {
    return this.show({ ...extras, message, variant: 'loading' });
  }

  /**
   * Shows a loading toast, then turns that same toast into a success or an error when the
   * promise settles. If someone closes it while it's loading, it stays closed.
   *
   * @example
   * this.toast.promise(this.api.save(draft), {
   *   loading: 'Saving…',
   *   success: post => `Published “${post.title}”`,
   *   error: 'Could not save'
   * });
   *
   * An Observable works too, such as an HttpClient call. Kōdon subscribes to it and
   * settles on its last value, so don't subscribe again yourself: use unwrap() for the
   * result.
   */
  promise<T>(
    promise: Promise<T> | (() => Promise<T>) | Observable<T>,
    messages: KodonToastPromiseMessages<T>,
    extras?: KodonToastExtras
  ): KodonToastHandle & { unwrap(): Promise<T> } {
    const handle = this.loading(messages.loading, { ...extras, duration: Infinity });
    const settle = (variant: 'success' | 'error', message: string) => {
      if (!this._entries.has(handle.id)) return;
      this.show({ ...extras, id: handle.id, message, variant });
    };

    const source = isObservable(promise)
      ? lastValueFrom(promise, { defaultValue: undefined as T })
      : typeof promise === 'function'
        ? promise()
        : promise;
    const result = source.then(
      data => {
        settle('success', typeof messages.success === 'function' ? messages.success(data) : messages.success);
        return data;
      },
      error => {
        settle('error', typeof messages.error === 'function' ? messages.error(error) : messages.error);
        throw error;
      }
    );
    // The toast already reports the failure; callers who care use unwrap().
    result.catch(() => {});

    return { ...handle, unwrap: () => result };
  }

  /**
   * Follows a resource() or httpResource(): a loading toast while it loads, turning into a
   * success or an error when it settles, and again on every reload. Each message is
   * optional, so `{ error: 'Could not load' }` only speaks up when something fails. An
   * httpResource made with reportProgress shows its upload or download progress.
   *
   * Call it in an injection context (a field initializer or constructor) and it stops with
   * that component; elsewhere pass an injector, or call stop(). If it was still loading, its
   * toast closes.
   *
   * @example
   * readonly profile = httpResource<Profile>(() => `/api/users/${this.id()}`);
   * constructor() {
   *   inject(KodonToast).resource(this.profile, { error: 'Could not load the profile' });
   * }
   */
  resource<T>(
    resource: Resource<T>,
    messages: KodonToastResourceMessages<T>,
    extras?: KodonToastExtras & { injector?: Injector }
  ): KodonToastHandle & { stop(): void } {
    const { injector = this._callerInjector(), ...options } = extras ?? {};
    const handle = this._handle(options.id ?? `kodon-${++nextId}`);
    const progress = this._progressOf(resource);
    let last: ResourceStatus | undefined;
    let loadingShown = false;

    const ref = effect(
      () => {
        const status = resource.status();
        if (status === last) return;
        last = status;
        untracked(() => {
          if (status === 'loading' || status === 'reloading') {
            loadingShown = messages.loading !== undefined;
            if (loadingShown) {
              this.show({ ...options, id: handle.id, message: messages.loading!, variant: 'loading', progress });
            }
            return;
          }
          // Closed while it loaded: it stays closed.
          const closed = loadingShown && !this._entries.has(handle.id);
          const wasLoading = loadingShown;
          loadingShown = false;
          if (closed) return;

          const message =
            status === 'resolved'
              ? this._message(messages.success, resource.value())
              : status === 'error'
                ? this._message(messages.error, resource.error())
                : undefined;
          if (message !== undefined) {
            const variant = status === 'resolved' ? 'success' : 'error';
            this.show({ ...options, id: handle.id, message, variant, group: false });
          } else if (wasLoading) {
            this.dismiss(handle.id);
          }
        });
      },
      { injector }
    );

    const stop = () => {
      ref.destroy();
      if (loadingShown) this.dismiss(handle.id);
      loadingShown = false;
    };
    injector.get(DestroyRef).onDestroy(stop);
    return { ...handle, stop };
  }

  /**
   * For something people may want to take back, like a delete. Take it off the screen right
   * away and leave the rest to the toast: once it closes, commit does it for real. Until then,
   * the toast's button or Ctrl+Z (⌘Z on a Mac) calls undo, and commit never runs.
   *
   * The same message again joins the toast that's there, and each undo takes back the latest.
   * If commit fails, undo puts things back.
   *
   * @example
   * this.messages.update(all => all.filter(m => m !== message));
   * this.toast.undo('Message deleted', {
   *   commit: () => this.http.delete(`/api/messages/${message.id}`, { keepalive: true }),
   *   undo: () => this.messages.update(all => [...all, message]),
   *   error: 'Could not delete the message'
   * });
   *
   * commit also runs if the page closes first. A request needs `keepalive: true` to get
   * through then.
   */
  undo(message: string, actions: KodonToastUndo, extras?: Omit<KodonToastExtras, 'action'>): KodonToastHandle {
    if (!this._isBrowser) {
      // Nobody is there to change their mind.
      this._settle(actions);
      return this._handle(extras?.id ?? `kodon-${++nextId}`);
    }
    this._listenForUndo();
    return untracked(() => {
      const handle: KodonToastHandle = this._show(
        {
          ...extras,
          message,
          variant: 'success',
          duration: extras?.duration ?? Math.max(TIME_TO_UNDO, this._config.duration),
          group: extras?.group ?? (this._config.groupDuplicates && `undo:${message}`),
          action: { label: actions.label ?? 'Undo', onClick: () => this._takeBack(handle.id) }
        },
        true
      );
      const state = this._entries.get(handle.id)!.state();
      this._pending.push({ id: handle.id, state, actions, placement: extras?.placement });
      return handle;
    });
  }

  /** Dismisses the toast with this id, or every toast when called without one. */
  dismiss(id?: string): void {
    const ids = id === undefined ? [...this._entries.keys()] : [id];
    untracked(() => {
      for (const key of ids) this._entries.get(key)?.toast.dismiss();
    });
  }

  /** Undoes the latest thing a toast stands for. The toast stays for the ones before it. */
  private _takeBack(id: string): void {
    const pending = this._pending.filter(item => item.id === id);
    const latest = pending.pop();
    const entry = this._entries.get(id);
    if (!latest || !entry) return;
    this._pending = this._pending.filter(item => item !== latest);

    const before = pending.at(-1);
    if (before) {
      entry.state.set({ ...before.state, count: pending.length });
      entry.toast.onUpdated(true);
    } else {
      entry.toast.dismiss('pop');
    }
    this._run(() => latest.actions.undo()).catch(error => this._report(error));
  }

  /** Does everything a toast held back, now that it's too late to undo. */
  private _commit(id: string): void {
    const pending = this._pending.filter(item => item.id === id);
    this._pending = this._pending.filter(item => item.id !== id);
    for (const { actions, placement } of pending) this._settle(actions, placement);
  }

  private async _settle(actions: KodonToastUndo, placement?: KodonToastPlacement): Promise<void> {
    try {
      await this._run(() => actions.commit());
    } catch (failure) {
      const message = this._message(actions.error, failure);
      if (message === undefined) this._report(failure);
      else this.error(message, { placement });
      // It didn't happen after all.
      this._run(() => actions.undo()).catch(error => this._report(error));
    }
  }

  /** Runs one of the app's functions, and waits for what it returns. */
  private _run(task: () => unknown): Promise<unknown> {
    return this._zone.run(async () => {
      const result = task();
      return isObservable(result) ? lastValueFrom(result, { defaultValue: undefined }) : result;
    });
  }

  /** Asked for only now, because the app's own ErrorHandler may show toasts too. */
  private _report(error: unknown): void {
    this._injector.get(ErrorHandler).handleError(error);
  }

  /** From the first undo on, Ctrl+Z works, and nothing is lost when the page closes. */
  private _listenForUndo(): void {
    if (this._isListening) return;
    this._isListening = true;
    const listeners = new AbortController();
    const { signal } = listeners;
    const view = this._document.defaultView!;
    const ids = () => new Set(this._pending.map(item => item.id));

    this._zone.runOutsideAngular(() => {
      view.addEventListener(
        'keydown',
        event => {
          const latest = this._pending.at(-1);
          if (!latest || event.defaultPrevented || !isUndo(event)) return;
          event.preventDefault();
          this._takeBack(latest.id);
        },
        { signal }
      );
      view.addEventListener('pagehide', () => ids().forEach(id => this.dismiss(id)), { signal });
    });
    this._injector.get(DestroyRef).onDestroy(() => {
      listeners.abort();
      ids().forEach(id => this._commit(id));
    });
  }

  /** The group a toast joins, if any. Loading toasts never group on their own. */
  private _groupOf(options: KodonToastOptions, variant: KodonToastVariant): string | undefined {
    if (options.group === false) return undefined;
    if (options.group !== undefined) return `group:${options.group}`;
    if (!this._config.groupDuplicates || variant === 'loading' || options.progress) return undefined;
    return `same:${variant}:${options.message}`;
  }

  /** An httpResource made with reportProgress carries a progress signal. */
  private _progressOf(resource: Resource<unknown>): Signal<number | undefined> | undefined {
    const events = (resource as { progress?: Signal<{ loaded: number; total?: number } | undefined> }).progress;
    if (typeof events !== 'function') return undefined;
    return computed(() => {
      const event = events();
      return event?.total ? event.loaded / event.total : undefined;
    });
  }

  private _message<V>(message: string | ((value: V) => string) | undefined, value: V): string | undefined {
    return typeof message === 'function' ? message(value) : message;
  }

  /** The caller's injector when called in an injection context, so effects stop with it. */
  private _callerInjector(): Injector {
    try {
      return inject(Injector);
    } catch {
      return this._injector;
    }
  }

  private _handle(id: string): KodonToastHandle {
    return { id, dismiss: () => this.dismiss(id) };
  }

  private _extras(extras?: number | KodonToastExtras): KodonToastExtras {
    return typeof extras === 'number' ? { duration: extras } : (extras ?? {});
  }
}

/** Ctrl+Z, or ⌘Z on a Mac. In a text field it belongs to the text. */
function isUndo(event: KeyboardEvent): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return false;
  // A keyboard that isn't in Latin letters, like a Greek one, goes by where the key is.
  const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code;
  if (key !== 'z' && key !== 'KeyZ') return false;

  const target = event.composedPath()[0] as Partial<HTMLElement>;
  return !target.isContentEditable && !target.matches?.('textarea, input:not([type=checkbox], [type=radio])');
}
