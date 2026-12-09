# Jimmy AI

Lightweight, modular Python 3.13 starter assistant tuned for low-overhead execution on dual-core CPUs (e.g., Intel Core i3-5005U, 8 GB RAM, integrated graphics).

## Structure

```text
jimmy-ai/
├── main.py             # Entry point & command loop
├── modules/
│   ├── __init__.py
│   ├── voice.py        # Offline TTS (pyttsx3) + lightweight STT (SpeechRecognition + sounddevice)
│   └── vision.py       # CPU-friendly Haar cascade face detection (OpenCV)
├── requirements.txt
└── README.md
```

## Setup (Global Python 3.13)

```powershell
python -m pip install -r requirements.txt
```

## Usage

Text mode (with spoken TTS):
```powershell
python main.py
```

Text-only mode (muted TTS):
```powershell
python main.py --mute
```

Microphone speech-to-text mode:
```powershell
python main.py --voice-in
```

Inside the prompt, type `vision` to launch the 320x240 Haar cascade face-detection preview (press `Q` to close), `status`, `help`, or `quit`.

## Jimmy Web App (`web/`)

A pure, responsive, Gemini-inspired AI Chatbot Web Application built with React 19, TypeScript, and Tailwind CSS v4, tuned for Desktop Web, Android, and iPhone (iOS Safari).

```powershell
cd web
npm install
npm run dev      # Local dev server
npm run build    # Production build
npm run preview  # Preview production build
```
