# Releasing Codexus PDF

This guide is for the Codexus Technologies team. It explains how new versions are published and how to switch on code signing and app store distribution.

## 1. Publish a new version

```bash
npm version 1.1.0 --no-git-tag-version   # updates package.json
git commit -am "Codexus PDF 1.1.0"
git push origin main
git push origin main:release              # starts the release build
```

Pushing a tag such as `v1.1.0` starts the same build. The **Release** workflow then builds every platform and creates a GitHub release with all installers. You can also start it by hand from **Actions, Release, Run workflow**.

## 2. Turn on the web app

Open **Settings, Pages** in the repository and set **Source** to **GitHub Actions**. The web app is then published at
`https://codexustechnologies.github.io/Codexus-PDF/` on every push to `main`.

## 3. Code signing (recommended before selling)

Unsigned builds work, but operating systems show warnings for them. Add these **repository secrets** in **Settings, Secrets and variables, Actions**. The workflow uses them automatically as soon as they exist.

### Windows

| Secret | Value |
|:--|:--|
| `WIN_CSC_LINK` | Your code signing certificate (.pfx) encoded as base64 |
| `WIN_CSC_KEY_PASSWORD` | The certificate password |

### macOS (Developer ID and notarization)

| Secret | Value |
|:--|:--|
| `MAC_CSC_LINK` | Developer ID Application certificate (.p12) encoded as base64 |
| `MAC_CSC_KEY_PASSWORD` | The certificate password |
| `APPLE_ID` | Apple ID email of the developer account |
| `APPLE_APP_SPECIFIC_PASSWORD` | App specific password from appleid.apple.com |
| `APPLE_TEAM_ID` | Your 10 character team ID |

### Android (Google Play)

Create a key once and keep it safe forever. Every future update must be signed with the same key.

```bash
keytool -genkeypair -v -keystore codexus.jks -alias codexus -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 codexus.jks > codexus.jks.txt
```

| Secret | Value |
|:--|:--|
| `ANDROID_KEYSTORE_BASE64` | Contents of `codexus.jks.txt` |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | `codexus` |
| `ANDROID_KEY_PASSWORD` | Key password |

With these secrets the release contains a signed APK and `Codexus_PDF_Android_PlayStore.aab` for the Google Play Console. Without them it contains an APK signed with a development key, which installs fine but cannot be uploaded to Google Play.

### iOS (App Store and TestFlight)

1. Join the Apple Developer Program with the Codexus Technologies account.
2. On a Mac: `npm install`, then `npm run ios`.
3. In Xcode select the **App** target, open **Signing and Capabilities** and choose the Codexus Technologies team.
4. Choose **Product, Archive**, then **Distribute App, App Store Connect**.
5. Invite testers in TestFlight or submit the app for review.

### HarmonyOS (AppGallery)

1. Install **DevEco Studio** 5 or newer and sign in with the Codexus Technologies Huawei developer account.
2. Run `npm install` and `npm run harmony:sync` (or download `Codexus_PDF_HarmonyOS_Project.zip` from a release).
3. Open the `harmonyos` folder in DevEco Studio.
4. Open **File, Project Structure, Signing Configs** and choose **Automatically generate signature** for testing, or add the AppGallery release certificate and profile.
5. Choose **Build, Build Hap(s)/APP(s), Build APP(s)** and upload the `.app` package in AppGallery Connect.

The HarmonyOS app loads the shared Codexus PDF interface inside ArkWeb and uses the system document picker for opening and saving files.

## 4. App icon

Replace `assets/brand/codexus-pdf-icon-256.png` (or add a sharper `codexus-pdf-icon-1024.png`) and run:

```bash
npm run icons
npx @capacitor/assets generate --android --ios --assetPath resources \
  --iconBackgroundColor '#d93a52' --splashBackgroundColor '#f6f6f9' --splashBackgroundColorDark '#0f1017'
```
