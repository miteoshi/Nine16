# Nine16

Records your screen, or turns a track into a visual that moves with the sound. Makes Instagram Reels (1080 x 1920) and YouTube videos (1920 x 1080). Works on Windows and Mac.

- **Record screen:** capture a screen or window with computer sound, your microphone and your camera. Show the camera as Split (you on top, screen below) or Corner (a box you can move and resize), and change it later while editing.
- **Audio to visual:** drop in a track and pick from 24 looks, as a Reel or in YouTube size.
- **Edit:** trim, fade in and out, and add GIFs.
- **Finish:** save to Downloads, post to Instagram, or upload to YouTube.

Saving to Downloads works straight away. Posting needs a one-time setup:

- [Connect Instagram](#connect-instagram-once)
- [Connect YouTube](#connect-youtube-once)
- [Search for GIFs](#gifs)

## Install

**Windows:** run `Nine16-Setup.exe`. Windows may show "Windows protected your PC" because the app isn't signed with a paid certificate. Choose **More info**, then **Run anyway**.

**Mac:** open the DMG for your Mac (`arm64` for M-series, `x64` for Intel) and drag Nine16 onto Applications. The first time you open it, macOS blocks it because the app isn't signed with a paid certificate. Go to **System Settings > Privacy & Security** and choose **Open Anyway**. When asked, allow the camera and microphone. Also allow Nine16 under **Screen & System Audio Recording** and reopen it. Needs macOS 13 or later, and 14.2 or later to record computer sound.

## Connect Instagram (once)

Instagram only lets apps post through a Meta app. You create your own, which is free, and Nine16 uses it to post to your account.

**1. Get your Instagram account ready**

1. In the Instagram app, go to **Settings > Account type and tools > Switch to professional account**, and choose **Creator** or **Business**.
2. Link it to a Facebook Page: on your profile, choose **Edit profile > Page**, then connect a Page or create a new one. A new, empty Page is fine.

**2. Create your Meta app**

1. Go to [Meta for Developers](https://developers.facebook.com/apps/creation/) and log in with the Facebook account that manages that Page. Register as a developer if it asks.
2. Enter any app name and your email.
3. For the use case, choose **Manage messaging & content on Instagram**.
4. For the business, you can choose **I don't want to connect a business portfolio yet**. Finish and go to the dashboard.
5. Open **Use cases**, customize the Instagram one, and choose **API setup with Facebook Login**. Don't choose Instagram Login, which can't be used here.
6. Click **Add all required permissions**.
7. Leave the app in **Development** mode. You don't need App Review to post to your own account.

**3. Connect it to Nine16**

1. In your Meta app, open **App settings > Basic** and copy the **App ID** and **App secret**.
2. In Nine16, choose **Connect Instagram**, paste both, and choose **Connect in browser**.
3. Log in, select your Page and your Instagram account, and allow every permission.

Your Instagram name then appears at the top of Nine16. Make a Reel and choose **Post to Instagram**. Reels must be 3 seconds to 15 minutes long.

| If you see | Do this |
|---|---|
| No professional Instagram account was found | Check that your account is Creator or Business and linked to a Page. Connect again and select both. |
| A redirect or URL error from Facebook | Check that the app is in Development mode. If there's a box for **Valid OAuth Redirect URIs**, add `http://localhost:8917/`. |
| Your Instagram login has expired | Choose **Connect Instagram** again. Your App ID and secret are remembered. |

## Connect YouTube (once)

YouTube only lets apps upload through a Google Cloud project. You create your own, which is free.

**1. Create your Google project**

1. Open [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) in Google Cloud and log in. Create a project with any name if it asks.
2. Choose **Enable**.

**2. Set up the login screen**

1. Open [Google Auth platform](https://console.cloud.google.com/auth/overview) and choose **Get started**.
2. Enter any app name and your email. For the audience, choose **External**. Finish and choose **Create**.
3. Open **Audience** and choose **Publish app**. If you leave it in Testing, you have to add yourself as a test user, and the login ends every 7 days.

**3. Connect it to Nine16**

1. In Google Auth platform, open **Clients**, choose **Create client**, and pick the type **Desktop app**.
2. Copy the **Client ID** and **Client secret**.
3. In Nine16, choose **Connect YouTube**, paste both, and choose **Connect in browser**.
4. Google may say it hasn't verified this app. That's expected, because it's your own project. Choose **Advanced**, then continue.
5. Tick every permission.

Your channel name then appears at the top of Nine16. In **Audio to visual**, choose the size **YouTube 16:9**, then **Upload to YouTube**. Videos start as Private unless you pick Unlisted or Public.

| If you see | Do this |
|---|---|
| Turn on "YouTube Data API v3" | Enable it in the same project as your Client ID, wait a few minutes, and try again. |
| Access blocked, or the app is being tested | Choose **Publish app** under **Audience**, or add your email under **Test users**. |
| Nine16 wasn't allowed to upload | Connect again and tick every box on Google's permission screen. |
| This Google account has no YouTube channel | Create a channel on youtube.com, or log in with the account that has one. |

## Your logins stay yours

Nine16 has no server. Your IDs, secrets and logins are stored encrypted on your computer and are only sent to Meta or Google. **Never share your App secret or Client secret, or post a screenshot of them.** To disconnect, click your account name at the top of Nine16.

## GIFs

Google closed the Tenor API on 30 June 2026, so search uses GIPHY. Get a free key at https://developers.giphy.com/dashboard/ and paste it in once. **Choose a GIF file** needs no key, and works with GIFs saved from tenor.com.

## Export settings

| | Saved Reel | Posted to Instagram | YouTube size |
|---|---|---|---|
| Video | H.264, 1080 x 1920, 30 fps | the same | H.264, 1920 x 1080, 30 fps |
| Audio | AAC 320 kbps, 48 kHz stereo | AAC 128 kbps, the limit in Meta's upload specification | AAC 384 kbps, 48 kHz stereo |

Recordings capture lossless audio and are brought to about -14 LUFS. Your own tracks keep their level, and are only turned down if their peaks would clip.

## Run from source

```
npm install
npm start
npm run dist:win     # on Windows
npm run dist:mac     # on a Mac
```

The app includes FFmpeg (GPL), and the DM Mono and Instrument Sans fonts (OFL).
