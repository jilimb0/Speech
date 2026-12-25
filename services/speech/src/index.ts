export { FasterWhisperProvider } from './providers/faster-whisper.js';
export { ManagedWhisperProvider } from './providers/managed-whisper.js';
export {
  InMemoryTranscriptionCache,
  type SpeechRecognitionProvider,
  SpeechService,
  type TranscriptionCache,
  type TranscriptionResult,
} from './speech-service.js';
export {
  isAbandonedTempAudio,
  TEMP_AUDIO_KINDS,
  type TempAudioKind,
  withTempAudioFile,
} from './temp-audio.js';
