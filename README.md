# Kōdon

**Sonner-style toast notifications for Angular.** The files go into your project, with no dependencies, and they're yours to change.

```bash
ng add kodon
```

Toasts stack, expand on hover, swipe away, and animate with CSS transitions you can interrupt. Repeats collapse into one toast with a count, and a toast can follow a promise, an Observable, a `resource()` or a progress signal.

Live demo: [kodon.kokkin.is](https://kodon.kokkin.is)

[![Kōdon promo: stacking, toasts of any height, grouped repeats, resource and progress toasts, placements, swipe and pop](promo/kodon-promo.gif)](promo/kodon-promo.mp4)

<sub>Click for the full 1080p video.</sub>

---

## Install

`ng add kodon` copies six files into `src/app/kodon` and adds `provideKodonToast()` to your app config. It installs nothing else, and Kōdon itself doesn't stay in your `package.json`. It works with Angular 21 and 22.

For another folder, add `--path src/app/shared/kodon`.

To update, run `ng add kodon` again. Your changes are safe: if a new version touches a file you've edited, it stops and tells you which. To take the new version anyway, commit your work and add `--overwrite`. Your edits will be in the git diff, ready to put back.

<details>
<summary>Or do it by hand</summary>

Copy these into one folder: [`toast.component.ts`](src/lib/toast.component.ts), [`toast-stack.ts`](src/lib/toast-stack.ts), [`toast.service.ts`](src/lib/toast.service.ts), [`provide-toast.ts`](src/lib/provide-toast.ts), [`toast.component.scss`](src/lib/toast.component.scss) and [`_toast-visuals.scss`](src/lib/_toast-visuals.scss).

That's all. Add `provideKodonToast()` to your app config when you want to change the [defaults](#configuration).

</details>

## Usage

```typescript
toast = inject(KodonToast)

this.toast.success('Changes saved')
this.toast.error('Something went wrong')
this.toast.warning('Session expiring soon')
this.toast.info('New version available')
```

### Promises

One toast follows the promise: a spinner while it runs, then success or error in the same spot.

```typescript
this.toast.promise(this.api.upload(photos), {
  loading: 'Uploading 3 photos…',
  success: n => `${n} photos uploaded`,
  error: 'Upload failed'
})
```

It returns `{ id, dismiss, unwrap }`; `unwrap()` gives you the original promise's result. If someone closes the toast while it's loading, it stays closed.

An Observable works the same way, so you can pass an `HttpClient` call straight in. Kōdon subscribes and settles on the last value. Don't subscribe again yourself, or the request goes out twice; use `unwrap()` for the result.

```typescript
this.toast.promise(this.http.post<Post>('/api/posts', draft), {
  loading: 'Publishing…',
  success: post => `Published “${post.title}”`,
  error: 'Could not publish'
})
```

### Resources

`toast.resource()` follows a `resource()` or `httpResource()`: a loading toast while it loads, then success or error, and again on every reload. Every message is optional, so you can ask to hear only about failures:

```typescript
readonly profile = httpResource<Profile>(() => `/api/users/${this.id()}`)

constructor() {
  inject(KodonToast).resource(this.profile, { error: 'Could not load the profile' })
}
```

Call it in a constructor or field initializer and it stops along with the component. Anywhere else, pass `{ injector }` or call the `stop()` it returns. An `httpResource` made with `reportProgress: true` shows a progress bar while it loads.

### Progress

Pass a signal from 0 to 1 and the toast draws a bar along its bottom edge that follows it.

```typescript
const progress = signal(0)
this.toast.loading('Uploading report.pdf…', { id: 'upload', progress })
// progress.set(0.4) … then:
this.toast.success('report.pdf uploaded', { id: 'upload' })
```

### Repeats

Identical toasts (same message, same variant) collapse into one with a count, so a retry loop shows `×5` instead of five copies. Each repeat starts the countdown over and gives the toast a small bump.

To group toasts whose text differs, give them the same `group`. The newest message replaces the old one and the count goes up:

```typescript
this.toast.error(`Could not save ${file.name}`, { group: 'save-errors' })
```

Pass `group: false` to always stack a toast, or `groupDuplicates: false` to `provideKodonToast` to turn the automatic grouping off.

### Updating a toast

Show a toast with an id that's already on screen and that toast changes in place instead of stacking a new one. Its countdown starts over.

```typescript
this.toast.loading('Syncing 12 files…', { id: 'sync' })
this.toast.info('6 of 12 files synced', { id: 'sync' })
this.toast.success('All 12 files synced', { id: 'sync' })
```

`loading()` toasts stay until you update or dismiss them. So does any toast with `duration: Infinity`.

Toasts pause while the tab is hidden, as well as while the stack is hovered, so none time out unseen.

### Dismissing

```typescript
const { id } = this.toast.success('Saved')
this.toast.dismiss(id) // that one
this.toast.dismiss()   // all of them
```

### Over dialogs

Toasts show above native modals, Angular Material and CDK dialogs, menus, and fullscreen elements. You can click and swipe them there, and a toast fired from a dialog stays on screen when the dialog closes. There's nothing to set up.

The one exception is a fullscreen `<video>`: the toast shows, but the browser blocks clicks on everything outside the video.

### In effects and on the server

You can show or dismiss a toast inside an `effect()`. The effect won't depend on the toast, so it only runs again when your own signals change.

While Angular renders a page on the server, toasts do nothing. Promises and resources you pass in still run.

### Keyboard and screen readers

Toasts appear in a live region, so screen readers announce them. F6 moves the focus to them, and F6 or Escape takes it back to where it was. Close a toast from the keyboard and the next one gets the focus, or the page if it was the last.

### Per-toast options

Every method takes a second argument with `id`, `duration`, `icon` (a template), `placement`, `group` and `progress`. A number on its own is read as the duration.

---

## Configuration

```typescript
provideKodonToast({
  placement: 'bottom-end', // 'top-start' | 'top-center' | 'top-end' | 'bottom-start' | 'bottom-center' | 'bottom-end'
  duration: 5000,          // auto-dismiss time in ms
  maxToasts: 3,            // max visible at once
  gap: 14,                 // gap between expanded toasts (px)
  swipeThreshold: 100,     // swipe distance before dismiss (px)
  groupDuplicates: true    // collapse identical toasts into one with a count
})
```

Top placements mirror bottom ones: toasts drop in from above and the stack peeks downward.

Swipe directions are auto-calculated from placement: toasts swipe toward the edges they sit against (`bottom-end` swipes down or right). Centred toasts swipe vertically toward their edge, or left and right.

On phones, bottom toasts sit above the home indicator. For that, your viewport meta needs `viewport-fit=cover`:

```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
```

---

## Customisation

The files are split on purpose. `_toast-visuals.scss` owns colors, typography, and variant styles. `toast.component.scss` owns animations, stacking, and layout. You can rework the visuals without touching the animation logic, or replace both entirely.

### Colors

Override them in your global styles, or edit the file itself:

```scss
:root {
  --kodon-toast-success-bg: hsl(142 76% 96%);
  --kodon-toast-success-border: hsl(142 76% 82%);
  --kodon-toast-success-text: hsl(142 76% 18%);
  --kodon-toast-success-icon: hsl(142 76% 36%);

  /* same for error, warning, info and loading */

  /* behind the × on hover */
  --kodon-toast-close-hover-bg: rgba(0, 0, 0, 0.08);
}
```

Those are the defaults, so set only the ones you want to change. For a dark theme, set them again under your dark class or media query. The class needs to be on `<html>` or `<body>`, because toasts are added to `<body>`, outside your app's root element.

### Stacking, layout, and motion

Adjust them in `toast.component.scss`:

```scss
:host {
  --kodon-toast-peek: 11px;          /* how much stacked toasts peek above each other */
  --kodon-toast-width: min(355px, calc(100vw - 32px));
  --kodon-toast-border-radius: 10px;
  --kodon-toast-duration: 350ms;
  --kodon-toast-easing: cubic-bezier(0.165, 0.84, 0.44, 1);
}
```

---

## How it works

Toasts of different heights stack cleanly. Folded, a taller toast hangs lower behind the front one, and the end that would stick out is cut off, so every edge peeks out by the same amount. Toasts only ever move, scale and fade, which a phone can draw at full speed even in Low Power Mode.

The animations use CSS transitions, not keyframes, so they can be interrupted mid-flight. If a new toast arrives while another is still entering, that one carries on from where it is instead of restarting.

A toast that times out slides down and away. One closed with × pops: it swells a little, then shrinks into its centre. A swiped one carries on the way you sent it, at the speed of your finger, and fades. With reduced motion, they all just fade.

Exits run through the Web Animations API, so a toast is only removed once its animation is over. An open stack stays open while a toast is swiped or leaves, even if the pointer ends up outside it. On a touch screen, tapping a toast opens the stack and tapping anywhere else folds it.

Dialogs open in the browser's top layer, where no `z-index` can reach them. While one is open, the toasts join it there as a popover. A modal `<dialog>` also makes the rest of the page inert, so the toasts move inside it and come back out when it closes.

Inspired by [Sonner](https://sonner.emilkowal.ski/) by Emil Kowalski. Until 0.5.0 Kōdon was built on [ng-primitives](https://ng-primitives.mintlify.app/), and it still swipes and handles the keyboard the way ng-primitives does.

---

## License

MIT © [George Kokkinis](https://kokkin.is). The icons are from [Lucide](https://lucide.dev), under the ISC License.
