"""Lightweight computer vision module for Jimmy AI.

Uses OpenCV Haar cascade face detection (and optional LBPH recognition)
with downscaled grayscale frames and capped CPU threads so it runs
smoothly on dual-core CPUs without a dedicated GPU.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Tuple

import cv2


@dataclass
class VisionConfig:
    """Configuration for lightweight OpenCV vision."""

    camera_index: int = 0
    frame_width: int = 320
    frame_height: int = 240
    scale_factor: float = 1.2
    min_neighbors: int = 5
    min_face_size: Tuple[int, int] = (30, 30)
    max_cpu_threads: int = 2
    frame_skip: int = 2


class VisionDetector:
    """Lightweight Haar cascade face detector tuned for CPU-only systems."""

    def __init__(self, config: Optional[VisionConfig] = None) -> None:
        self.config = config or VisionConfig()
        cv2.setNumThreads(self.config.max_cpu_threads)
        cascade_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        self._face_cascade = cv2.CascadeClassifier(cascade_path)
        if self._face_cascade.empty():
            raise RuntimeError(f"Failed to load Haar cascade from {cascade_path}")

    def detect_faces(self, frame) -> List[Tuple[int, int, int, int]]:
        """Detect faces in a BGR frame and return (x, y, w, h) boxes."""
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        faces = self._face_cascade.detectMultiScale(
            gray,
            scaleFactor=self.config.scale_factor,
            minNeighbors=self.config.min_neighbors,
            minSize=self.config.min_face_size,
        )
        return [tuple(map(int, box)) for box in faces]

    @staticmethod
    def create_lbph_recognizer():
        """Create an LBPH face recognizer if opencv-contrib-python is installed."""
        if not hasattr(cv2, "face"):
            raise RuntimeError(
                "LBPH recognizer requires opencv-contrib-python; "
                "Haar cascade detection works with opencv-python."
            )
        return cv2.face.LBPHFaceRecognizer_create()

    def run_preview(self, window_name: str = "Jimmy AI Vision (press Q to quit)") -> None:
        """Open a low-resolution webcam preview with Haar face bounding boxes."""
        cap = cv2.VideoCapture(self.config.camera_index)
        if not cap.isOpened():
            print("[Vision] No webcam detected or camera is in use.")
            return

        cap.set(cv2.CAP_PROP_FRAME_WIDTH, self.config.frame_width)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, self.config.frame_height)

        frame_count = 0
        cached_faces: List[Tuple[int, int, int, int]] = []

        try:
            while True:
                ok, frame = cap.read()
                if not ok:
                    break

                frame_count += 1
                if frame_count % max(1, self.config.frame_skip) == 0:
                    cached_faces = self.detect_faces(frame)

                for (x, y, w, h) in cached_faces:
                    cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 220, 120), 2)

                cv2.imshow(window_name, frame)
                if cv2.waitKey(1) & 0xFF in (ord("q"), ord("Q"), 27):
                    break
        finally:
            cap.release()
            cv2.destroyAllWindows()
