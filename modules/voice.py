"""Lightweight voice I/O module for Jimmy AI.

Uses pyttsx3 (Windows SAPI5) for offline text-to-speech and
SpeechRecognition + sounddevice for low-overhead speech-to-text,
tuned for dual-core CPUs (e.g., Intel Core i3-5005U).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import numpy as np
import pyttsx3
import sounddevice as sd
import speech_recognition as sr


@dataclass
class VoiceConfig:
    """Configuration for Jimmy AI voice input and output."""

    speech_rate: int = 175
    volume: float = 1.0
    sample_rate: int = 16000
    listen_seconds: float = 4.0
    language: str = "en-US"


class VoiceAssistant:
    """Handles offline TTS and lightweight microphone STT."""

    def __init__(self, config: Optional[VoiceConfig] = None) -> None:
        self.config = config or VoiceConfig()
        self._recognizer = sr.Recognizer()
        self._engine: Optional[pyttsx3.Engine] = None

    def _get_tts_engine(self) -> pyttsx3.Engine:
        if self._engine is None:
            engine = pyttsx3.init()
            engine.setProperty("rate", self.config.speech_rate)
            engine.setProperty("volume", self.config.volume)
            self._engine = engine
        return self._engine

    def speak(self, text: str) -> None:
        """Speak text offline using pyttsx3, falling back to stdout."""
        if not text:
            return
        try:
            engine = self._get_tts_engine()
            engine.say(text)
            engine.runAndWait()
        except Exception as exc:
            print(f"[Voice TTS fallback] {text} (error: {exc})")

    def listen(self, duration: Optional[float] = None) -> Optional[str]:
        """Record a short audio clip via sounddevice and transcribe it.

        Returns the recognized string, or None if audio capture/recognition fails.
        """
        seconds = duration if duration is not None else self.config.listen_seconds
        num_frames = int(self.config.sample_rate * seconds)

        try:
            recording = sd.rec(
                num_frames,
                samplerate=self.config.sample_rate,
                channels=1,
                dtype="int16",
            )
            sd.wait()
        except Exception as exc:
            print(f"[Voice Mic error] Could not capture audio: {exc}")
            return None

        pcm_bytes = np.asarray(recording, dtype=np.int16).tobytes()
        audio = sr.AudioData(pcm_bytes, self.config.sample_rate, sample_width=2)

        try:
            return self._recognizer.recognize_google(
                audio, language=self.config.language
            )
        except sr.UnknownValueError:
            return None
        except sr.RequestError as exc:
            print(f"[Voice STT error] Speech service unavailable: {exc}")
            return None
