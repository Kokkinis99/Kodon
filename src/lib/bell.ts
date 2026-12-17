import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, NgZone, inject } from '@angular/core';

/** The sound: a note and the overtones that make it a bell, which die away sooner. */
const TONES = [
  { hertz: 880, volume: 0.1, seconds: 1.8 },
  { hertz: 1760, volume: 0.05, seconds: 1.1 },
  { hertz: 2429, volume: 0.03, seconds: 0.7 },
  { hertz: 4752, volume: 0.01, seconds: 0.3 }
];

/** A soft bell for toasts that arrive while you're in another tab. Kōdon is Greek for bell. */
@Injectable({ providedIn: 'root' })
export class KodonBell {
  private readonly _document = inject(DOCUMENT);
  private _audio: AudioContext | undefined;
  private _isRinging = false;

  constructor() {
    // Unit tests often run where there's no sound.
    if (!('AudioContext' in globalThis)) return;
    const listeners = new AbortController();
    const { signal } = listeners;

    // Browsers keep a page silent until someone has clicked or typed in it, and Safari wants
    // the sound set up during that very click. It's off again right after, until it rings.
    const unlock = async () => {
      const audio = (this._audio ??= new AudioContext());
      await audio.resume();
      listeners.abort();
      if (!this._isRinging) await audio.suspend();
    };
    inject(NgZone).runOutsideAngular(() => {
      for (const type of ['click', 'keydown']) this._document.addEventListener(type, unlock, { signal, capture: true });
    });
    inject(DestroyRef).onDestroy(() => {
      listeners.abort();
      void this._audio?.close();
    });
  }

  /** Rings if the tab is hidden, and not again until that has died away. */
  async ring(): Promise<void> {
    const audio = this._audio;
    if (!audio || !this._document.hidden || this._isRinging) return;
    this._isRinging = true;
    await audio.resume();
    // An iPhone makes that wait until you're back, and then there's nothing to call you for.
    if (this._document.hidden) await strike(audio);
    await audio.suspend();
    this._isRinging = false;
  }
}

/** Plays the sound once, and waits for the end of it. */
function strike(audio: AudioContext): Promise<unknown> {
  const start = audio.currentTime + 0.01;
  const tones = TONES.map(({ hertz, volume, seconds }) => {
    const tone = new OscillatorNode(audio, { frequency: hertz });
    const fade = new GainNode(audio, { gain: 0 });
    fade.gain.setValueAtTime(0, start);
    fade.gain.linearRampToValueAtTime(volume, start + 0.005);
    fade.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    tone.connect(fade).connect(audio.destination);
    tone.start(start);
    tone.stop(start + seconds);
    return new Promise(resolve => tone.addEventListener('ended', resolve));
  });
  return Promise.all(tones);
}
