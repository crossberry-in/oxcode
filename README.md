<a name="readme-top"></a>

<p align="center">
  <img src="src/assets/logo/oxcode-icon.png" alt="OxCode logo" width="128" height="128">
</p>

<h1 align="center">OxCode</h1>

<p align="center">
  A private AI assistant that lives in your pocket, not in the cloud.<br />
  Chat, search, read documents and run agent tools with models running right on your phone.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/static/v1?label=license&message=GPLv3&color=white" alt="License"></a>
</p>

---

## Overview

OxCode is a **local-first** mobile AI app. It can run a small language model (GGUF, via llama.cpp / `llama.rn`)
entirely on-device, or connect to the model provider you already use (LM Studio, llama.cpp server, OpenAI-compatible
APIs, cloud providers, or an AnythingLLM Desktop/Server instance on your network). Whichever model answers, your
chats, documents and tools stay on your device.

Highlights:

- **On-device models**: download GGUF models from Hugging Face and chat fully offline
- **Chat with your documents**: on-device RAG (embedding, vector DB and reranking all run locally)
- **Agent tools**: web search, web scraping, calendar, reminders, location and more
- **Document generation**: turn a conversation into a Word, PDF, PowerPoint or text file
- **Default assistant (Android)**: open OxCode over any app with the assistant gesture
- **Ask with OxCode (Android)**: polish, shorten, summarize or explain selected text from any app
- **Background jobs**: recurring tasks that run on a schedule and notify you when done

## App identity

| | |
|---|---|
| App name | `OxCode` |
| Android `applicationId` / namespace | `in.crossberry.oxcode` |
| iOS bundle identifier | `in.crossberry.oxcode` |
| Deep link scheme | `oxcode://` (eg. `oxcode://pull-hf?repo=<org/name>&file=<quant.gguf>`) |

## Getting started

See [DEVELOPMENT.md](DEVELOPMENT.md) for the full setup. In short:

```bash
yarn install
yarn start          # Metro bundler
yarn android        # build and run on a device/emulator
```

Requirements: Node (see `.nvmrc`), JDK 17, Android SDK + NDK (versions in `android/build.gradle`).

### Before your first release build

- **Firebase**: `android/app/google-services.json` is a placeholder so the project builds. Create a Firebase project
  with the Android package `in.crossberry.oxcode` and replace the file (and add `ios/AnythingLLM/GoogleService-Info.plist`
  for iOS) to enable Analytics/Crashlytics.
- **Signing**: put your upload keystore at `android/app/oxcode-upload-key.keystore` (alias `oxcode-keystore`) and set
  `APP_RELEASE_STORE_PASSWORD` / `APP_RELEASE_KEY_PASSWORD`.
- **iOS**: set your own `DEVELOPMENT_TEAM` in Xcode (the Xcode project/target folder is still named `AnythingLLM`
  internally; the product display name and bundle id are OxCode).
- **Brand font**: the UI uses Clash Display (not redistributable). Drop `ClashDisplay-Medium.ttf` into `src/assets/fonts/`.

## Release APK (GitHub Actions)

`.github/workflows/android-release.yml` builds a release APK (arm64-v8a) on GitHub Actions:

- **Every push to a branch** - the APK is attached to the workflow run as an artifact (Actions tab > run > Artifacts).
- **Push a tag** like `v1.3.2` - the APK is also published to a GitHub Release.
- **Manual run** (Actions > Android APK > Run workflow) - optionally publishes a pre-release.

Optional repository secrets:

| Secret | Purpose |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 oxcode-upload-key.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | keystore password |
| `ANDROID_KEY_ALIAS` | key alias (default `oxcode-keystore`) |
| `ANDROID_KEY_PASSWORD` | key password (defaults to the keystore password) |
| `GOOGLE_SERVICES_JSON` | your real `google-services.json` contents |

Without the keystore secrets the APK is signed with the debug key - fine for side-loading, but use your own key
before publishing (Android only lets an app update over an install signed with the same key).

## Credits & license

OxCode is based on [AnythingLLM Mobile](https://github.com/Mintplex-Labs/anythingllm-mobile) by Mintplex Labs, and
is distributed under the same **GNU General Public License v3.0**. See [LICENSE](LICENSE).
"AnythingLLM" is a trademark of its respective owner; OxCode is an independent project and is not affiliated
with or endorsed by Mintplex Labs.
