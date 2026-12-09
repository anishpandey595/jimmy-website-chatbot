"""Entry point for Jimmy AI."""

from __future__ import annotations

import argparse
import platform
import sys

from modules.vision import VisionDetector
from modules.voice import VoiceAssistant


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Jimmy AI lightweight assistant")
    parser.add_argument(
        "--voice-in",
        action="store_true",
        help="Use microphone speech-to-text instead of keyboard input.",
    )
    parser.add_argument(
        "--mute",
        action="store_true",
        help="Disable spoken TTS output (print responses only).",
    )
    return parser


def respond(assistant: VoiceAssistant, message: str, mute: bool) -> None:
    print(f"Jimmy: {message}")
    if not mute:
        assistant.speak(message)


def handle_command(
    command: str,
    assistant: VoiceAssistant,
    detector: VisionDetector,
    mute: bool,
) -> bool:
    """Process one user command. Returns False when the loop should exit."""
    text = command.strip()
    lower = text.lower()

    if not text:
        return True
    if lower in {"exit", "quit", "bye"}:
        respond(assistant, "Goodbye.", mute)
        return False
    if lower == "help":
        respond(
            assistant,
            "Commands: status, vision, help, quit. Or type/say anything to test.",
            mute,
        )
        return True
    if lower == "status":
        info = f"Running on Python {platform.python_version()} ({platform.system()})."
        respond(assistant, info, mute)
        return True
    if lower == "vision":
        respond(assistant, "Starting lightweight Haar face detection. Press Q to close.", mute)
        detector.run_preview()
        return True

    respond(assistant, f"You said: {text}", mute)
    return True


def main() -> int:
    args = build_parser().parse_args()
    assistant = VoiceAssistant()
    detector = VisionDetector()

    respond(assistant, "Jimmy AI ready. Type 'help' for commands or 'quit' to exit.", args.mute)

    try:
        while True:
            if args.voice_in:
                print("Listening...")
                user_input = assistant.listen()
                if user_input is None:
                    print("(No speech recognized)")
                    continue
                print(f"You: {user_input}")
            else:
                user_input = input("You: ")

            if not handle_command(user_input, assistant, detector, args.mute):
                break
    except (KeyboardInterrupt, EOFError):
        print("\nExiting Jimmy AI.")

    return 0


if __name__ == "__main__":
    sys.exit(main())
