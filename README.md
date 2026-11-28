# OxCode

OxCode is an Android-first local LLM chat application.

## Current status

Phase 1 creates the native Android project and a dark Jetpack Compose chat UI.

## Planned architecture

- Kotlin + Jetpack Compose
- On-device GGUF model support
- llama.cpp Android/JNI inference runtime
- Model import using Android Storage Access Framework
- Streaming token generation
- Local conversation history

## Build

Open this repository in Android Studio (Ladybug or newer), allow Gradle sync, then run the `:app` configuration on an Android device or emulator.

Requirements:
- JDK 17
- Android SDK 35
- Android Gradle Plugin 8.7.3

## Local model status

The current UI is a starter. Actual GGUF loading and inference are not implemented yet. The next phase will integrate the native llama.cpp runtime and model-file picker. No cloud API is used by this starter.

## Package

`in.crossberry.oxcode`
