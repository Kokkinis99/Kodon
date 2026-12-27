# Changelog

## 0.6.1 - 2026-12-27

- A quick flick on a trackpad dismisses a toast. Many did nothing: a trackpad often reports the button as up with its last movement, a moment before the release, and Kōdon took that for a press that had been called off.
- A flick is judged by itself, by how far the toast went while the pointer was moving. The pause between pressing and moving no longer counts against it, so a short, hard flick is enough. It has to go 10px, because less is a click that slipped. The harder the flick, the further the toast flies.
- A toast leaves after a 45px swipe, however slow. It used to take 100px, and under a toast at the bottom of a phone there isn't that much room. Pass `swipeThreshold` to `provideKodonToast()` for another distance.
- A flick the wrong way no longer dismisses a toast. It used to fly off, even upwards from the bottom of the screen.
- Pulling a toast back cancels the swipe. If you'd been quick, it used to leave anyway.

To update, run `ng add kodon`, or copy `toast.component.ts` and `provide-toast.ts` again. The other files haven't changed.

## 0.6.0 - 2026-12-17

- `toast.undo()`, for deletes people can take back. The real delete waits until the toast has closed, and Undo or Ctrl+Z cancels it. The button runs out along with the time. Deletes with the same message share one toast, and if one fails, it's put back.
- Action buttons: pass `action: { label: 'Reload', onClick: … }` to any toast.
- Dark mode. Toasts follow the page's `color-scheme`, as Angular Material's themes do.
- A bell, for toasts that arrive while you're in another tab. It's off until you pass `bell: true` to `provideKodonToast()`.
- When more toasts arrive than fit, the ones at the back wait for their turn. They used to time out without ever being seen.
- A loading toast from `toast.resource()` closes when its component goes away, or when you call `stop()`. It used to stay until someone closed it.
- The stack opens while the keyboard's focus is in it, and nothing times out in the meantime.

Changed: if your page has a dark `color-scheme`, its toasts are dark now. Colors you've set yourself are used in both, unless you set them with `light-dark()`. Behind a hovered × there's a tint of the toast's own color, instead of grey.

To update, run `ng add kodon`, or copy all the files again. `bell.ts` and `_toast-colors.scss` are new, and the colors have moved there from `_toast-visuals.scss`. If you've edited any of the files, commit them, add `--overwrite` and put your edits back from the git diff.

## 0.5.1 - 2026-12-17

New README, npm description and promo video. The toasts are the same as in 0.5.0, so there's nothing to update.

## 0.5.0 - 2026-12-17

- No more dependencies. Kōdon does its own stacking, swiping and keyboard focus now, instead of through ng-primitives, and has its icons built in. `ng add kodon` installs nothing but the files, and in a new app they come to about 13 kB compressed instead of 45.
- Toasts at the top of the screen drop in from above. They used to rise from below.
- A toast shown from an `effect()` slides in like any other. It used to just appear, and so did every toast from `toast.resource()`.
- On a phone, tapping × closes that toast and does nothing else. The stack used to start opening at the same moment, so the next toast jumped. Tap a toast itself to open the stack, and anywhere else to fold it.
- On iPhones, the next toast no longer skips a little on its way into place. The closed one was taken off the page while the others were still moving. It now waits until they've settled.
- Toasts of different heights stack and open smoothly in Low Power Mode. Cards changed height as they moved, and Safari redraws heights only half as often there, so their edges shook. Now they only move.
- On touch screens, × no longer looks hovered on the toast that slides in under your finger.
- When a toast leaves, the next one's text comes in right away. It used to be an empty card until the first was gone.
- Toasts don't get stuck any more. If you pressed × and slid off it, or opened a context menu in the middle of a press, the toast never timed out. If you dismissed one from code while it was held, the rest of the stack stayed open.
- A loading toast you've closed stays closed, even if its promise settles at that very moment.
- A second finger doesn't make a toast jump while you swipe it.
- A `duration` of more than 24 days works. The toast used to close at once.
- Toasts work in unit tests. Angular's default setup can't run animations, and a toast that left threw an error there.

`provideKodonToast()` is optional now, unless you want to change the defaults.

To update, run `ng add kodon`, or copy all the files again. `toast-stack.ts` is new and the others have all changed, so if you've edited yours, commit them, add `--overwrite` and put your edits back from the git diff. Then you can uninstall `ng-primitives`, `@lucide/angular`, `@angular/cdk` and `@floating-ui/dom`, if nothing else in your project uses them.

## 0.4.3 - 2026-12-16

- A swiped toast carries on the way you sent it, at the speed of your finger, and fades. It used to vanish the moment you let go. The rest of the stack closes up at the same time.
- A swipe the phone interrupts, for a call or a gesture of its own, springs back. The toast used to stay where it was and never leave.
- Dismissing a toast that's already on its way out no longer starts its exit over.

To update, run `ng add kodon`, or copy `toast.component.ts` again. The other files haven't changed.

## 0.4.2 - 2026-12-16

- `ng add kodon` copies the files into your project, installs what they need and adds the provider. Run it again to update. If a new version touches a file you've edited, it stops and tells you which.
- Fixed production builds. The stylesheet was 10 kB, and new Angular apps stop `ng build` when one is over 8 kB, so the build failed unless you'd raised that limit. It had been too big since 0.1.0. It's now two files under 4 kB each, which also fits the lower limit of older projects. Toasts look and move as they did.
- Swiping a toast away works on touch screens. The browser used to take the gesture for scrolling, so the toast stayed where it was.
- The install steps work on Angular 21. npm picked `@angular/cdk` 22 there and stopped with a conflict.

To update, run `ng add kodon`, or copy `toast.component.ts`, `toast.component.scss` and `_toast-visuals.scss` again. If you keep your own `toast.component.scss`, delete its `@use './toast-visuals'` line, because the component loads that file itself now.

## 0.4.1 - 2026-12-16

- Fixed a freeze: showing the same toast twice from an `effect()` looped forever. It came with grouping in 0.4.0. An effect that shows or dismisses a toast no longer depends on it, so hovering the toast doesn't run the effect again either.
- Toasts show above dialogs. Native modals, CDK overlays (Angular Material's dialogs, menus and selects) and fullscreen elements used to cover them. You can click and swipe toasts there, and they stay on screen when the dialog closes.
- Showing a toast while rendering on the server does nothing, instead of failing with "document is not defined".
- Colours set on `:root` work, as the README said they did. The toast used to set the same variables on itself, and its own always won. A theme class or a `prefers-color-scheme` query works too, and toasts already on screen change with it.
- Works with ng-primitives 0.132.

To update, copy `toast.component.ts`, `toast.service.ts` and `_toast-visuals.scss` again. If you've edited colours in `_toast-visuals.scss`, you can keep your copy. The new one only matters for setting them on `:root`.

Changed: if you already had these colours on `:root`, they did nothing before and will show now.

## 0.4.0 - 2026-11-07

- Identical toasts collapse into one with a count (`×3`) instead of stacking copies. Each repeat starts the countdown over and bumps the toast. Give toasts the same `group` to collapse ones with different text, pass `group: false` to opt one out, or turn it off with `groupDuplicates: false`.
- `toast.promise()` takes an Observable, such as an `HttpClient` call, as well as a promise.
- `toast.resource()` follows a `resource()` or `httpResource()` through loading, success and error, on every reload. Each message is optional.
- A `progress` option takes a signal from 0 to 1 and draws a bar along the bottom of the toast. `httpResource` progress shows up on its own with `reportProgress: true`.
- Updating a toast while it's leaving shows a new one instead of changing the one on its way out.

Changed: identical toasts now group by default. Pass `groupDuplicates: false` to `provideKodonToast` to keep them stacking.

## 0.3.0 - 2026-11-06

- Toasts pause while the tab is hidden, so one that would have timed out in the background is still there when you come back, with the time it had left. A toast shown while the tab is hidden waits for you before it starts counting down.

## 0.2.0 - 2026-11-06

- Needs Angular 21 or 22 and ng-primitives 0.131 or later, the same versions paraskinio runs.
- Icons come from `@lucide/angular`, Lucide's maintained Angular package. `lucide-angular` doesn't support Angular 22.
- Works zoneless. The demo and promo now run without zone.js.
- Loading toasts and `duration: Infinity` use ng-primitives' persistent timer instead of patching its `start()`.

Breaking: install `@lucide/angular` in place of `lucide-angular`. Kōdon's icons are now `<svg lucideX>` directives, so a selector like `.kodon-toast-icon lucide-icon` needs to target `svg` instead.

## 0.1.0 - 2026-11-06

- `toast.promise()`: a loading toast that turns into success or error in place when the promise settles.
- `toast.loading()`, and a `loading` variant with a spinner. It stays until updated or dismissed.
- Toasts have ids. Showing a toast with an id that's on screen updates it in place, with the new icon and text animating in.
- `toast.dismiss(id)` closes one toast; `toast.dismiss()` closes them all.
- Per-toast `placement`, `duration`, `icon` and `id` on every method.
- Toasts of different heights stack cleanly: collapsed, the ones behind take the front toast's height.
- Top placements drop in from above and stack downward, instead of moving as if they were at the bottom.
- The demo has a placement picker, promise and update examples, and code that follows what you click.

Breaking: methods return `{ id, dismiss }` instead of ng-primitives' `NgpToastRef`, and `KodonToastContext` now holds a `state` signal. Variant colours are drawn on `.kodon-toast-content::before`, so restyle that if you override backgrounds or borders.

## 0.0.3 - 2026-11-06

- Closing a toast with × pops it in place instead of sliding it away. `dismiss('pop')` gives the same exit from your own controls.
- With reduced motion, toasts fade out instead of sliding or popping.
- `top-center` and `bottom-center` toasts sit centred. They used to sit entirely left of centre.
- `top-start` and `bottom-start` toasts sit inside the screen. They used to hang off its left edge.
- On phones, toasts keep a 16px gutter on each side instead of overflowing, and bottom toasts sit above the home indicator.
- The × takes presses across 44px, not just its 24px.

## 0.0.2 - 2026-10-25

- New toasts slide in again on recent ng-primitives, which sets `data-front` after the toast is already in the DOM.
- Clicking × closes the toast even if the pointer moves a little during the click.
- `top-center` and `bottom-center` toasts can be swiped left and right as well as toward their edge.
