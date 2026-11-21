// Request configuration (app/models/request.py).
import type { Language, Producer, TargetRelease } from "./enums";

export interface WaveConfig {
  wave_name: string;
  producer: Producer;
  target_release: TargetRelease; // metadata only in Phase 1
  policy_profile: string;
  language: Language;
}

export function defaultWaveConfig(): WaveConfig {
  return {
    wave_name: "wave",
    producer: "unknown",
    target_release: "pce_2023",
    policy_profile: "default",
    language: "en",
  };
}
