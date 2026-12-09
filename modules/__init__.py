"""Jimmy AI modular package."""

from modules.vision import VisionConfig, VisionDetector
from modules.voice import VoiceAssistant, VoiceConfig

__all__ = [
    "VoiceAssistant",
    "VoiceConfig",
    "VisionDetector",
    "VisionConfig",
]
