import { Audio } from 'expo-av';

const COOLDOWN_MS = 4000;
let sound: Audio.Sound | null = null;
let lastPlayedAt = 0;
let loading: Promise<Audio.Sound | null> | null = null;

export async function playTypingChime(enabled: boolean): Promise<void> {
  if (!enabled || Date.now() - lastPlayedAt < COOLDOWN_MS) return;

  // Set immediately so simultaneous typing events cannot overlap.
  lastPlayedAt = Date.now();

  try {
    if (!sound) {
      if (!loading) {
        loading = Audio.Sound.createAsync(
          require('../../assets/sounds/typing.wav'),
          { shouldPlay: false, volume: 1.0 }
        )
          .then(({ sound: created }) => {
            sound = created;
            return created;
          })
          .catch(() => null)
          .finally(() => {
            loading = null;
          });
      }

      sound = await loading;
    }

    if (!sound) return;
    await sound.setPositionAsync(0);
    await sound.setVolumeAsync(1.0);
    await sound.playAsync();
  } catch {
    // Sound is optional; unavailable audio must not interrupt chat.
  }
}

export async function unloadTypingChime(): Promise<void> {
  const current = sound;
  sound = null;
  if (!current) return;

  try {
    await current.unloadAsync();
  } catch {
    // Ignore cleanup failures.
  }
}
