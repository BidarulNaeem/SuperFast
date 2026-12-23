import { AppNotification } from '../types';

const SOUND_PREF_KEY = 'superfast_notif_sound_enabled';
const PERM_PROMPT_DISMISSED_KEY = 'superfast_notif_perm_dismissed';

let audioCtx: AudioContext | null = null;
let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let audioUnlockInstalled = false;

export function isSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_PREF_KEY);
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function isNotificationPromptDismissed(): boolean {
  try {
    return localStorage.getItem(PERM_PROMPT_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function dismissNotificationPrompt(): void {
  try {
    localStorage.setItem(PERM_PROMPT_DISMISSED_KEY, 'true');
  } catch {
    // Ignore storage errors
  }
}

export function supportsSystemNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getSystemNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!supportsSystemNotifications()) return 'unsupported';
  return Notification.permission;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return audioCtx;
}

export function unlockNotificationAudio(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function installAudioUnlockListeners(): void {
  if (typeof window === 'undefined' || audioUnlockInstalled) return;
  audioUnlockInstalled = true;
  const unlock = () => {
    unlockNotificationAudio();
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchstart', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

interface ToneStep {
  freq: number;
  start: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
}

function playToneSequence(steps: ToneStep[]): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  const startPlayback = () => {
    const base = ctx.currentTime + 0.02;
    for (const step of steps) {
      try {
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        osc.type = step.type || 'sine';
        osc.frequency.setValueAtTime(step.freq, base + step.start);

        gainNode.gain.setValueAtTime(0.0001, base + step.start);
        gainNode.gain.exponentialRampToValueAtTime(step.gain, base + step.start + 0.02);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, base + step.start + step.duration);

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);
        osc.start(base + step.start);
        osc.stop(base + step.start + step.duration + 0.02);
      } catch {
        // Ignore individual tone errors
      }
    }
  };

  if (ctx.state === 'suspended') {
    ctx.resume().then(startPlayback).catch(() => {});
  } else {
    startPlayback();
  }
}

export function triggerNotificationVibration(type: AppNotification['type'] | 'test'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  try {
    if (type === 'order_request') {
      navigator.vibrate([260, 110, 260, 110, 340]);
    } else if (type === 'chat') {
      navigator.vibrate([120, 80, 140]);
    } else {
      navigator.vibrate([180, 90, 200]);
    }
  } catch {
    // Ignore unsupported vibration errors
  }
}

export function playNotificationSound(
  type: AppNotification['type'] | 'test' = 'order_update',
  force = false
): void {
  if (!force && !isSoundEnabled()) return;

  triggerNotificationVibration(type);

  if (type === 'order_request') {
    // Urgent, bright double-ring chime for incoming rider delivery orders
    playToneSequence([
      { freq: 880, start: 0.0, duration: 0.18, gain: 0.32, type: 'triangle' },
      { freq: 1174.66, start: 0.16, duration: 0.22, gain: 0.34, type: 'triangle' },
      { freq: 880, start: 0.45, duration: 0.18, gain: 0.32, type: 'triangle' },
      { freq: 1174.66, start: 0.61, duration: 0.32, gain: 0.36, type: 'triangle' },
      { freq: 1567.98, start: 0.78, duration: 0.35, gain: 0.3, type: 'sine' },
    ]);
    return;
  }

  if (type === 'chat') {
    // Clear 2-note messenger ding-dong chime
    playToneSequence([
      { freq: 783.99, start: 0.0, duration: 0.15, gain: 0.28, type: 'sine' },
      { freq: 1046.5, start: 0.13, duration: 0.28, gain: 0.3, type: 'sine' },
    ]);
    return;
  }

  // Ascending bell chime for order placed / accepted / status update / test
  playToneSequence([
    { freq: 659.25, start: 0.0, duration: 0.16, gain: 0.28, type: 'sine' },
    { freq: 880, start: 0.14, duration: 0.2, gain: 0.3, type: 'sine' },
    { freq: 1318.51, start: 0.28, duration: 0.32, gain: 0.28, type: 'sine' },
  ]);
}

export function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => reg)
      .catch((err) => {
        console.warn('Service worker registration skipped:', err instanceof Error ? err.message : err);
        return null;
      });
  }
  return swRegistrationPromise;
}

export function requestSystemNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  unlockNotificationAudio();
  if (!supportsSystemNotifications()) return Promise.resolve('unsupported');
  try {
    // Call synchronously inside the user gesture so mobile browsers show the native Allow prompt on 1 tap
    const rawResult = Notification.requestPermission();
    return Promise.resolve(rawResult)
      .then((permission) => {
        if (permission === 'granted') {
          void registerNotificationServiceWorker();
        }
        return permission;
      })
      .catch(() => Notification.permission);
  } catch {
    return Promise.resolve(Notification.permission);
  }
}

export async function showSystemNotification(params: {
  title: string;
  body: string;
  tag: string;
  orderId?: string;
  notifType: AppNotification['type'] | 'test';
}): Promise<boolean> {
  if (!supportsSystemNotifications() || Notification.permission !== 'granted') {
    return false;
  }

  const { title, body, tag, orderId, notifType } = params;
  const vibrate =
    notifType === 'order_request'
      ? [260, 110, 260, 110, 340]
      : notifType === 'chat'
        ? [120, 80, 140]
        : [180, 90, 200];

  const notifOptions: NotificationOptions & {
    vibrate?: number[];
    renotify?: boolean;
  } = {
    body,
    icon: '/icon.svg',
    badge: '/icon.svg',
    tag,
    renotify: true,
    vibrate,
    requireInteraction: notifType === 'order_request',
    silent: false,
    data: {
      url: '/',
      orderId: orderId || '',
      notifType,
    },
  };

  // Prefer Service Worker showNotification — required for Android Chrome phone header/shade tray
  if ('serviceWorker' in navigator) {
    try {
      const reg = (await registerNotificationServiceWorker()) || (await navigator.serviceWorker.ready);
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, notifOptions);
        return true;
      }
    } catch {
      // Fallback below
    }
  }

  // Fallback for desktop browsers without an active SW
  try {
    const n = new Notification(title, notifOptions);
    n.onclick = () => {
      try {
        window.focus();
      } catch {
        // Ignore
      }
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}
