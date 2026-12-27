import { InjectionToken, Provider } from '@angular/core';

export type KodonToastPlacement =
  | 'top-start'
  | 'top-center'
  | 'top-end'
  | 'bottom-start'
  | 'bottom-center'
  | 'bottom-end';

export type KodonSwipeDirection = 'top' | 'right' | 'bottom' | 'left';

/**
 * Get allowed swipe directions based on placement.
 * Toasts can only be swiped toward the screen edges they sit against;
 * centred toasts can also go left or right.
 */
export function getSwipeDirections(placement: KodonToastPlacement): KodonSwipeDirection[] {
  const map: Record<KodonToastPlacement, KodonSwipeDirection[]> = {
    'top-start': ['top', 'left'],
    'top-center': ['top', 'left', 'right'],
    'top-end': ['top', 'right'],
    'bottom-start': ['bottom', 'left'],
    'bottom-center': ['bottom', 'left', 'right'],
    'bottom-end': ['bottom', 'right']
  };
  return map[placement];
}

export interface KodonToastConfig {
  /**
   * Where toasts appear on screen.
   * Swipe directions are auto-calculated: toward the edges the toast sits against,
   * plus left and right for centred placements.
   * @default 'bottom-end'
   */
  placement?: KodonToastPlacement;

  /**
   * Auto-dismiss duration in milliseconds.
   * @default 5000
   */
  duration?: number;

  /**
   * Maximum number of visible toasts.
   * @default 3
   */
  maxToasts?: number;

  /**
   * Gap between expanded toasts in pixels.
   * @default 14
   */
  gap?: number;

  /**
   * How far a toast has to be dragged before letting go dismisses it, in pixels. A quick
   * flick can be shorter.
   * @default 45
   */
  swipeThreshold?: number;

  /**
   * Collapse identical toasts (same message and variant) into one with a count,
   * instead of stacking copies. Toasts with a `group` collapse either way.
   * @default true
   */
  groupDuplicates?: boolean;

  /**
   * Ring a soft bell when a toast arrives in a tab that's out of view.
   * @default false
   */
  bell?: boolean;
}

/** @internal The settings with every default filled in. */
export const KODON_TOAST_CONFIG = new InjectionToken<Required<KodonToastConfig>>('KODON_TOAST_CONFIG', {
  factory: () => withDefaults({})
});

function withDefaults(config: KodonToastConfig): Required<KodonToastConfig> {
  return {
    placement: config.placement ?? 'bottom-end',
    duration: config.duration ?? 5000,
    maxToasts: config.maxToasts ?? 3,
    gap: config.gap ?? 14,
    swipeThreshold: config.swipeThreshold ?? 45,
    groupDuplicates: config.groupDuplicates ?? true,
    bell: config.bell ?? false
  };
}

/**
 * Provide Kodon toast configuration for your application.
 *
 * @example
 * // app.config.ts
 * export const appConfig: ApplicationConfig = {
 *   providers: [
 *     provideKodonToast({
 *       placement: 'bottom-end',
 *       duration: 5000,
 *       maxToasts: 3
 *     })
 *   ]
 * };
 */
export function provideKodonToast(config: KodonToastConfig = {}): Provider[] {
  return [{ provide: KODON_TOAST_CONFIG, useValue: withDefaults(config) }];
}
